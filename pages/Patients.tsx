import React, { useState, useMemo, useEffect } from 'react';
import { formatFullName } from '../utils/format';
import { confirmAction } from '../services/confirm';
import { Search, Plus, Pencil, Trash2, Download, ChevronDown, X } from 'lucide-react';
import { Patient, Doctor, Appointment, Transaction, Clinic, UserRole } from '../types';
import { api, getFileUrl } from '../services/api';
import type { Snapshot } from '../services/api';
import { usePatientSearch } from '../hooks/usePatientSearch';
import { useMedia, PHONE_MEDIA } from '../hooks/useMedia';
import { PatientFormModal } from '../components/PatientFormModal';
import { OverflowMenu, OverflowItem } from '../components/OverflowMenu';
import { useLanguage, fill } from '../context/LanguageContext';
import { calcAge, formatDay, formatDateToISO, todayISO } from '../utils/dateUtils';
import { formatNumber } from '../utils/format';
import { csvRow } from '../utils/csv';
import { draftFromSearch } from '../components/payment/QuickPatient';
import { maskPhone, canSeeFinance, parseAccessControl, permsFor } from '../utils/accessControl';

interface PatientsProps {
  userRole: string;
  patients: Patient[];
  doctors: Doctor[];
  appointments: Appointment[];
  transactions: Transaction[];
  onPatientClick: (id: string) => void;
  onAddPatient: (patient: Omit<Patient, 'id' | 'clinicId'>) => Promise<any>;
  onDeletePatient: (id: string) => void;
  onUpdatePatient: (id: string, data: Partial<Patient>) => Promise<void>;
  currentClinic?: Clinic;
  showPatientPhone?: boolean; // Ruxsatlar: bemor telefon raqamini ko'rsatish
}

/* ─────────────────────────────────────────────────────────────────────────────
   BEMORLAR RO'YXATI — premium dizayn (2026-11-28, olti maslahatchi).

   Ilgari: katta «Bemorlar Boshqaruvi» sarlavhasi, to'rtta baland kartochka
   (ekranning uchdan biri), alohida qidiruv qutisi, besh maydonli filtr
   paneli va 8 ustunli jadval — 1366 kenglikda amallar ustuni kesilib,
   jadval yon tomonga surilardi. Birinchi ekranda 20 ta boshqaruv elementi.

   Endi kalendar, xabarlar, hisobot va kassadagidek:
     · sarlavha faqat ekran o'quvchi uchun (nom chap menyuda bor);
     · bitta qator: qidiruv · shifokor · eksport · «Bemor qo'shish»;
     · ostida uchta tugma-filtr soni bilan: Hammasi · Yangi · Qarzdorlar;
     · jadval: Bemor · Telefon · Yoshi · Shifokor · Oxirgi tashrif · Qarz.
       Qator bosilsa karta ochiladi, tahrirlash va o'chirish — «⋯» da.

   Olib tashlanganlar va sababi:
     · «Kutilmoqda» kartasi — «Qarzdorlar» bilan AYNAN bir xil ro'yxatni
       ochardi, lekin boshqa son ko'rsatardi (demoda 6 va 10);
     · tug'ilgan sana oralig'i — «Tugash sanasi» tashrif sanasi deb
       o'qilardi; tug'ilgan sanasi yo'q bemor jimgina yo'qolardi;
     · jins va holat filtrlari, «Faol» ustuni (har qatorda bir xil),
       DMED ustuni (deyarli hammasi «—»), xom «ID: …»;
     · «Biriktirish» belgisi va oynasi — shifokor tahrirlash formasida bor;
     · «Ko'rish» belgisi — qatorni bosish bilan bir xil edi.
   ───────────────────────────────────────────────────────────────────────────── */

type ListFilter = 'all' | 'new' | 'debtor';

const ctl = 'h-10 rounded-xl border border-line bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500';
/** Sensorli ekran (telefon, planshet) — qidiruvga avtomatik fokus berilmaydi */
const IS_TOUCH = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
const th = 'px-4 py-3 text-left text-[13px] font-medium text-muted whitespace-nowrap';

export const Patients: React.FC<PatientsProps> = ({
  userRole,
  patients,
  doctors,
  onPatientClick,
  onAddPatient,
  onDeletePatient,
  onUpdatePatient,
  currentClinic,
  showPatientPhone = true,
}) => {
  const { t } = useLanguage();
  /* Telefonda kartalar, kattaroq ekranda jadval — faqat bittasi chiziladi */
  const isPhone = useMedia(PHONE_MEDIA);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  /* Bemor formasi — YAGONA (`PatientFormModal`): yaratish va tahrirlash.
     Takror bemor (409) shu formaning o'zida ko'rsatiladi. */
  const [editing, setEditing] = useState<Patient | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [filterDoctor, setFilterDoctor] = useState('all');
  const [listFilter, setListFilter] = useState<ListFilter>('all');

  /* Qidiruv SERVERDA: ism, telefon, karta raqami va JSHSHIR bo'yicha.
     Brauzerdagi filtr faqat ism va telefonni bilardi. */
  const { results: searchResults, active: searchActive, notFound, error: searchError } = usePatientSearch(searchTerm);
  /* Server javob berguncha (va xatoda) — yuklangan ro'yxatdan ism/telefon bo'yicha.
     Ilgari shu oraliqda «topilmadi» + «Bemor qo'shish» chiqib turardi: bazada bor
     bemor ikkinchi marta yozilib qolishi mumkin edi. */
  const serverAnswered = searchActive && (notFound || searchResults.length > 0);

  /* «Hammasi» va «Yangi» — bosh sahifa bilan bir manba (`/reports/snapshot`). */
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  /* Pul — faqat pulni ko'radigan rolga (server boshqalarga 403). */
  const seesMoney = canSeeFinance(parseAccessControl(currentClinic), userRole as UserRole);
  /* Tugmalar «Xodimlar → Ruxsatlar → Bemorlar» bo'yicha (server ham shunday) */
  const perms = permsFor(userRole, currentClinic);

  /* QARZ — kassa bilan BITTA manba: to'lanmagan hisob qatorlari
     (`GET /api/reports/debtors`). «Qarzdorlar» soni ham, filtri ham,
     ustundagi summa ham shu ro'yxatdan — shuning uchun ular kelishmay
     qolmaydi (ilgari son snapshotdan, ro'yxat esa bundan edi). */
  const [debts, setDebts] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    let alive = true;
    api.reports.snapshot().then(s => { if (alive) setSnapshot(s); }).catch(() => {});
    if (!seesMoney) return () => { alive = false; };
    api.reports.debtors()
      .then((d: any) => {
        if (!alive) return;
        const map = new Map<string, number>();
        for (const x of d?.patients || []) {
          const due = Number(x?.due) || 0;
          if (x?.patientId && due > 0) map.set(x.patientId, (map.get(x.patientId) || 0) + due);
        }
        setDebts(map);
      })
      .catch(() => { });
    return () => { alive = false; };
  }, [seesMoney]);

  /* «Yangi» chegarasi — server bilan bir xil: 7 kun oldingi sananing
     00:00 (UTC) dan keyin yaratilganlar (`backend/snapshot.ts`). */
  const newSince = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return new Date(`${formatDateToISO(d)}T00:00:00.000Z`).getTime();
  }, []);

  const filteredPatients = useMemo(() => {
    const base = serverAnswered ? searchResults : patients;
    const q = searchTerm.trim().toLowerCase();
    return base.filter((p) => {
      /* Qidiruv serverda bajarilgan bo'lsa, bu yerda qayta filtrlash shart emas */
      const matchesSearch = serverAnswered || !q ||
        p.firstName.toLowerCase().includes(q) ||
        p.lastName.toLowerCase().includes(q) ||
        p.phone.includes(q);
      const matchesDoctor =
        filterDoctor === 'all' ||
        (filterDoctor === 'none' && !p.doctorId) ||
        p.doctorId === filterDoctor;
      const matchesList =
        listFilter === 'all' ||
        (listFilter === 'new' && !!p.createdAt && new Date(p.createdAt).getTime() >= newSince) ||
        (listFilter === 'debtor' && debts.has(p.id));
      return matchesSearch && matchesDoctor && matchesList;
    });
  }, [patients, searchResults, serverAnswered, searchTerm, filterDoctor, listFilter, debts, newSince]);

  const total = snapshot?.patients.total ?? patients.length;
  const counts: Record<ListFilter, number> = {
    all: total,
    new: snapshot?.patients.newLast7Days ?? 0,
    /* Yuklangan ro'yxatdagi qarzdorlar — bosilganda xuddi shuncha qator chiqadi */
    debtor: patients.reduce((n, p) => n + (debts.has(p.id) ? 1 : 0), 0),
  };
  const listTabs: [ListFilter, string][] = [
    ['all', t('plist.all')],
    ['new', t('plist.new7')],
    ...(seesMoney ? [['debtor', t('plist.debtors')] as [ListFilter, string]] : []),
  ];

  /* Shifokor ismi: API'dan kelgan doctorName yoki doctors ro'yxatidan */
  const doctorNameOf = (p: Patient): string | null => {
    if (p.doctorName) return p.doctorName;
    if (!p.doctorId) return null;
    const doc = doctors.find(d => d.id === p.doctorId);
    return doc ? formatFullName(doc) : null;
  };

  /** « · E» / « · A»; jins hali yozilmagan bo'lsa — hech narsa */
  const genderMark = (g?: string | null) =>
    g === 'Male' ? ` · ${t('plist.male')}` : g === 'Female' ? ` · ${t('plist.female')}` : '';

  const handleExport = () => {
    const headers = ['ID', t('patients.familiya'), t('patients.ism'), t('ui.telefon'), t('patients.tugilgan_sana'), t('patients.modal.gender'), 'Status', t('ui.shifokor_2'), t('patients.oxirgi_tashrif')];
    const rows = filteredPatients.map((p) => [
      p.id,
      p.lastName,
      p.firstName,
      showPatientPhone ? p.phone : maskPhone(p.phone),
      p.dob,
      p.gender === 'Male' ? t('ui.erkak') : p.gender === 'Female' ? t('ui.ayol') : '',
      p.status === 'Active' ? t('ui.faol') : t('patients.filter.archived'),
      doctorNameOf(p) || t('patients.filter.unassigned'),
      p.lastVisit,
    ]);
    /* Har katak qo'shtirnoqda va formula in'ektsiyasidan tozalangan (`utils/csv.ts`) */
    const csvContent = [headers, ...rows].map((r) => csvRow(r)).join('\r\n');
    const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bemorlar_${todayISO()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const canEdit = perms.can('patients', 'card', 'edit');
  const canDelete = perms.can('patients', 'card', 'delete');
  const canCreate = perms.can('patients', 'card', 'create');
  const rowMenu = (p: Patient): OverflowItem[] => [
    ...(canEdit ? [{ key: 'edit', label: t('ui.tahrirlash'), icon: Pencil, onSelect: () => setEditing(p) }] : []),
    ...(canDelete ? [{
      key: 'delete', label: t('patients.actions.delete'), icon: Trash2, danger: true,
      onSelect: async () => { if (await confirmAction({ title: t('patients.deleteConfirm') })) onDeletePatient(p.id); },
    }] : []),
  ];
  const hasRowMenu = canEdit || canDelete;

  const filtersOn = filterDoctor !== 'all' || listFilter !== 'all';
  const clearFilters = () => { setFilterDoctor('all'); setListFilter('all'); };
  /* Ro'yxatga oxirgi 500 bemor yuklanadi (App.tsx). Bazada ko'proq bo'lsa —
     shuni ochiq aytamiz: aks holda «Hammasi 1200» yonida 500 qator turadi. */
  const partial = !searchActive && !filtersOn && total > patients.length;
  const colCount = 5 + (seesMoney ? 1 : 0) + (hasRowMenu ? 1 : 0);

  /* Bo'sh ro'yxat — jadvalda ham, telefon kartalarida ham bir xil */
  const emptyState = searchActive && !serverAnswered ? (
    <p role="status" className="text-sm text-muted">{searchError || t('reception.searching')}</p>
  ) : (
    <>
      <Search className="w-8 h-8 mx-auto mb-3 text-faint" aria-hidden="true" />
      <p className="text-sm text-muted">
        {searchTerm.trim()
          ? fill(t('plist.notFound'), searchTerm.trim())
          : t('plist.emptyList')}
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {filtersOn && (
          <button type="button" onClick={clearFilters}
            className="h-10 px-4 rounded-xl border border-line text-sm font-medium text-ink hover:bg-elevated">
            {t('plist.clearFilters')}
          </button>
        )}
        {searchTerm.trim() && canCreate && (
          <button type="button" onClick={() => setIsAddModalOpen(true)}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold">
            <Plus className="w-4 h-4" aria-hidden="true" /> {t('patients.buttons.add')}
          </button>
        )}
      </div>
    </>
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <h1 className="sr-only">{t('patients.title')}</h1>

      {/* ── Asboblar qatori ─────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative grow basis-full sm:basis-64 min-w-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-faint pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            /* Telefonda klaviatura o'zi ochilib ro'yxatni yopmasin */
            autoFocus={!IS_TOUCH}
            aria-label={t('plist.search')}
            placeholder={t('plist.search')}
            className={`${ctl} w-full pl-10 pr-9 [&::-webkit-search-cancel-button]:hidden`}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
          {searchTerm && (
            <button type="button" onClick={() => setSearchTerm('')} aria-label={t('plist.clearSearch')}
              className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 grid place-items-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="relative flex-1 sm:flex-none min-w-0">
          <select
            value={filterDoctor}
            onChange={(e) => setFilterDoctor(e.target.value)}
            aria-label={t('common.doctor')}
            className={`${ctl} w-full sm:w-auto appearance-none pl-3.5 pr-9 sm:max-w-[16rem] ${filterDoctor !== 'all' ? 'border-primary-500 text-primary-700 dark:text-primary-300 font-medium' : ''}`}
          >
            <option value="all">{t('plist.allDoctors')}</option>
            <option value="none">{t('patients.filter.unassigned')}</option>
            {doctors.map((d) => (
              <option key={d.id} value={d.id}>{formatFullName(d)}</option>
            ))}
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-faint pointer-events-none" aria-hidden="true" />
        </div>

        {perms.can('patients', 'card', 'export') && (
          <button type="button" onClick={handleExport}
            className="hidden sm:inline-flex shrink-0 items-center gap-2 h-10 px-3.5 rounded-xl border border-line bg-surface text-sm font-medium text-ink hover:bg-elevated">
            <Download className="w-4 h-4 text-muted" aria-hidden="true" /> {t('patients.buttons.export')}
          </button>
        )}

        {canCreate && (
          <button type="button" onClick={() => setIsAddModalOpen(true)}
            className="shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold shadow-sm">
            <Plus className="w-4 h-4" aria-hidden="true" /> {t('patients.buttons.add')}
          </button>
        )}
      </div>

      {/* ── Ro'yxat tanlovi: soni bilan, bosilsa jadval toraadi ─────── */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label={t('plist.listGroup')} className="inline-flex max-w-full overflow-x-auto items-center bg-elevated/70 rounded-xl p-1 gap-0.5">
          {listTabs.map(([key, label]) => {
            const on = listFilter === key;
            return (
              <button key={key} type="button" aria-pressed={on} onClick={() => setListFilter(key)}
                className={`h-9 sm:h-8 shrink-0 px-3 inline-flex items-center gap-2 rounded-lg text-[13px] transition-colors ${on
                  ? 'bg-surface shadow-sm text-ink font-semibold'
                  : 'text-muted hover:text-ink font-medium'}`}>
                {label}
                <span className={`tabular-nums ${key === 'debtor' && counts.debtor > 0
                  ? 'text-red-600 dark:text-red-400'
                  : on ? 'text-primary-700 dark:text-primary-300' : 'text-faint'}`}>
                  {formatNumber(counts[key])}
                </span>
              </button>
            );
          })}
        </div>
        {filtersOn && (
          <button type="button" onClick={clearFilters}
            className="text-[13px] font-medium text-muted hover:text-ink underline underline-offset-2">
            {t('plist.clearFilters')}
          </button>
        )}
      </div>

      {/* ── TELEFON: kartalar ro'yxati (2026-12-16) ─────────────────────
          Jadval telefonda 958px kenglikda edi: qarz va oxirgi tashrifni
          ko'rish uchun yonga surish kerak bo'lardi. Endi har bemor — bitta
          karta: ism va qarz bir qatorda, ostida telefon (bosilsa qo'ng'iroq),
          shifokor va oxirgi tashrif. */}
      {isPhone ? (
      <ul className="card divide-y divide-line-soft overflow-hidden" aria-label={t('patients.title')}>
        {filteredPatients.map((patient) => {
          const docName = doctorNameOf(patient);
          const age = calcAge(patient.dob);
          const due = debts.get(patient.id) || 0;
          const visited = patient.lastVisit && patient.lastVisit !== 'Never';
          return (
            <li key={patient.id} className="flex items-center gap-3 pl-4 pr-1.5 py-3 active:bg-elevated/70"
              onClick={() => onPatientClick(patient.id)}>
              <div aria-hidden="true" className="h-11 w-11 shrink-0 rounded-full bg-primary-50 dark:bg-primary-900/40 grid place-items-center text-primary-700 dark:text-primary-300 font-semibold text-sm overflow-hidden">
                {patient.avatarUrl
                  ? <img src={getFileUrl('patient-avatar', patient.id)} alt="" className="w-full h-full object-cover" />
                  : `${patient.lastName?.[0] || ''}${patient.firstName?.[0] || ''}`.toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <button type="button"
                    onClick={(e) => { e.stopPropagation(); onPatientClick(patient.id); }}
                    className="min-w-0 flex-1 text-left text-[15px] font-semibold text-ink truncate">
                    {formatFullName(patient)}
                  </button>
                  {seesMoney && due > 0 && (
                    <span className="shrink-0 text-sm font-bold text-red-600 dark:text-red-400 tabular-nums">
                      −{formatNumber(due)}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-muted tabular-nums">
                  {showPatientPhone && patient.phone
                    ? <a href={`tel:${patient.phone.replace(/[^\d+]/g, '')}`} onClick={(e) => e.stopPropagation()}
                        className="text-primary-700 dark:text-primary-300 font-medium">{patient.phone}</a>
                    : <span>{maskPhone(patient.phone)}</span>}
                  <span className="text-faint">· {age ?? '—'}{genderMark(patient.gender)}</span>
                </div>
                <div className="mt-0.5 text-[13px] truncate">
                  {docName
                    ? <span className="text-muted">{docName}</span>
                    : <span className="text-amber-700 dark:text-amber-400">{t('patients.filter.unassigned')}</span>}
                  <span className="text-faint"> · {visited ? formatDay(patient.lastVisit!) : t('patients.hali_kelmagan')}</span>
                </div>
              </div>
              {hasRowMenu && (
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  <OverflowMenu label={t('patients.table.actions')} items={rowMenu(patient)} />
                </div>
              )}
            </li>
          );
        })}
        {filteredPatients.length === 0 && <li className="px-6 py-12 text-center">{emptyState}</li>}
        {partial && (
          <li className="px-4 py-3 text-[13px] text-muted">
            {fill(t('plist.partial'), formatNumber(patients.length), formatNumber(total))}
          </li>
        )}
      </ul>
      ) : (
      /* ── Jadval (planshet va kompyuter) ── */
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="bg-elevated/60 border-b border-line">
              <tr>
                <th scope="col" className={`${th} pl-5`}>{t('plist.colPatient')}</th>
                <th scope="col" className={th}>{t('patients.table.phone')}</th>
                <th scope="col" className={th}>{t('plist.colAge')}</th>
                <th scope="col" className={th}>{t('patients.table.doctor')}</th>
                <th scope="col" className={th}>{t('plist.colLastVisit')}</th>
                {seesMoney && <th scope="col" className={`${th} text-right`}>{t('plist.colDebt')}</th>}
                {hasRowMenu && <th scope="col" className="w-12"><span className="sr-only">{t('patients.table.actions')}</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {filteredPatients.map((patient) => {
                const docName = doctorNameOf(patient);
                const age = calcAge(patient.dob);
                const due = debts.get(patient.id) || 0;
                const visited = patient.lastVisit && patient.lastVisit !== 'Never';
                return (
                  <tr key={patient.id}
                    className="hover:bg-elevated/70 transition-colors cursor-pointer group"
                    onClick={() => onPatientClick(patient.id)}>
                    <td className="pl-5 pr-4 py-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div aria-hidden="true" className="h-9 w-9 shrink-0 rounded-full bg-primary-50 dark:bg-primary-900/40 grid place-items-center text-primary-700 dark:text-primary-300 font-semibold text-[13px] overflow-hidden">
                          {patient.avatarUrl
                            ? <img src={getFileUrl('patient-avatar', patient.id)} alt="" className="w-full h-full object-cover" />
                            : `${patient.lastName?.[0] || ''}${patient.firstName?.[0] || ''}`.toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          {/* Tugma — klaviatura bilan ham ochiladi (qator bosilishi sichqoncha uchun) */}
                          <button type="button"
                            onClick={(e) => { e.stopPropagation(); onPatientClick(patient.id); }}
                            className="block max-w-full text-left text-sm font-semibold text-ink group-hover:text-primary-700 dark:group-hover:text-primary-300 truncate rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50">
                            {formatFullName(patient)}
                          </button>
                          {(patient.cardNumber || patient.status === 'Archived') && (
                            <div className="text-xs text-muted truncate">
                              {patient.cardNumber ? fill(t('card.cardNo'), patient.cardNumber) : ''}
                              {patient.status === 'Archived' && (
                                <span className="ml-1.5 px-1.5 py-px rounded bg-elevated text-[11px] font-medium text-muted">
                                  {t('patients.filter.archived')}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-ink tabular-nums">
                      {showPatientPhone ? patient.phone : maskPhone(patient.phone)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-muted tabular-nums">
                      {age ?? '—'}
                      <span className="text-faint">{genderMark(patient.gender)}</span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm">
                      {docName
                        ? <span className="text-ink">{docName}</span>
                        : <span className="text-amber-700 dark:text-amber-400">{t('patients.filter.unassigned')}</span>}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-sm text-muted tabular-nums">
                      {visited ? formatDay(patient.lastVisit!) : t('patients.hali_kelmagan')}
                    </td>
                    {seesMoney && (
                      <td className="px-4 py-3 whitespace-nowrap text-sm text-right tabular-nums">
                        {due > 0
                          ? <span className="font-semibold text-red-600 dark:text-red-400">{formatNumber(due)}</span>
                          : <span className="text-faint">—</span>}
                      </td>
                    )}
                    {hasRowMenu && (
                      <td className="pr-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <OverflowMenu label={t('patients.table.actions')} items={rowMenu(patient)} />
                      </td>
                    )}
                  </tr>
                );
              })}
              {filteredPatients.length === 0 && (
                <tr>
                  <td colSpan={colCount} className="px-6 py-14 text-center">{emptyState}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {partial && (
          <p className="px-5 py-3 border-t border-line-soft text-[13px] text-muted">
            {fill(t('plist.partial'), formatNumber(patients.length), formatNumber(total))}
          </p>
        )}
      </div>
      )}

      {/* Bemor formasi — YAGONA. Yaratish va tahrirlash bitta oynada. */}
      <PatientFormModal
        isOpen={isAddModalOpen || !!editing}
        onClose={() => { setIsAddModalOpen(false); setEditing(null); }}
        patient={editing}
        onCreate={onAddPatient}
        onUpdate={onUpdatePatient}
        doctors={doctors}
        userRole={userRole as any}
        allowPhoto
        /* Qidiruv hech kimni topmagan bo'lsa — yozilgan ism yoki raqam formaga
           o'zi tushadi (qaysi «Bemor qo'shish» bosilganidan qat'i nazar). */
        initial={notFound ? draftFromSearch(searchTerm) : undefined}
        onSaved={(p, kind) => {
          setIsAddModalOpen(false);
          setEditing(null);
          /* Takror ro'yxatidan MAVJUD karta tanlansa — uni ochamiz: odam
             aynan shuni qidirayotgan edi. Yangi bemor yaratilganda ro'yxatda
             qolamiz — ketma-ket bir necha bemor kiritish odatiy ish. */
          if (kind === 'existing') onPatientClick(p.id);
        }}
      />
    </div>
  );
};
