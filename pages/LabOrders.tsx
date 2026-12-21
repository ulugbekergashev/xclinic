import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { formatDate, formatNumber } from '../utils/format';
import { confirmAction } from '../services/confirm';
import { FlaskConical, Plus, Search, AlertCircle, Settings2, X } from 'lucide-react';
import { LabOrder, LabTest, Patient, Department, Clinic, UserRole } from '../types';
import { api } from '../services/api';
import { EmptyState } from '../components/Common';
import { useLanguage } from '../context/LanguageContext';
import { printLabResult } from '../utils/printForms';
import { printLabels, LabelSize } from '../utils/printLabel';
import { useNavigate } from 'react-router-dom';
import { LabLine } from '../components/LabLine';
import { LabResultsModal, LabResultsView } from '../components/lab/LabResultsModal';
import { LabNewOrderModal } from '../components/lab/LabNewOrderModal';
import { useMedia, PHONE_MEDIA } from '../hooks/useMedia';
import { permsFor, canSeeFinance, parseAccessControl } from '../utils/accessControl';

/* ─────────────────────────────────────────────────────────────────────────────
   Laboratoriya — tahlillar.

   denta7 da bu sahifa stomatologik protez buyurtmalari edi (koronka, veneer,
   metallkeramika). Endi klinik laboratoriya: yo'llanma → namuna → natija.

   Sahifa ikki qismdan iborat: tepada LINIYA (`components/LabLine.tsx`) —
   bugungi ish: kimdan proba olinadi, qaysi probirka ishlanmoqda, nima tayyor;
   ostida JURNAL — barcha yo'llanmalar, qidiruv va holat filtri bilan (eski
   natijani topish). «Proba olindi» faqat liniyada: jurnal — ro'yxat.

   Norma bemorning jinsi va yoshiga bog'liq. Normani server tanlaydi va bahoni
   (norma/yuqori/past) o'sha yerda hisoblab saqlaydi — shunda norma keyin
   o'zgarsa ham eski natija o'z bahosini yo'qotmaydi.

   2026-11-29 — premium o'tish (besh maslahatchi):
     · katta sarlavha va «Laboratoriya liniyasi» kartasi olib tashlandi;
       qidiruv, holat va «Bemor qo'shish» — bitta 40px qatorda;
     · jurnal: 100px li kartalar va har birida to'ldirilgan ko'k «Natijalar»
       (sakkiz qatorda sakkizta asosiy tugma) o'rniga zich jadval — qator
       bosiladi, tugma esa yozuv shaklida;
     · tugmalar SERVER QOIDASI bilan bir xil (`backend/permissions.ts`):
       yo'llanma yaratish/o'chirish — registrator, shifokor, ega; natija —
       laborant (va ega). Ilgari hammaga ko'rinib, bosilganda 403 qaytardi;
     · narx faqat moliyani ko'radiganlarga (laborantga sukut bo'yicha yopiq).
   ───────────────────────────────────────────────────────────────────────────── */

/** Holat → tarjima kaliti va rang. Kalit — chizish paytida `t()` bilan
 *  (ilgari modul yuklanganda bir marta tarjima qilinardi: til almashsa
 *  nishonlar eski tilda qolardi, ikkitasi esa umuman tarjima qilinmasdi). */
const STATUS: Record<string, { key: string; cls: string }> = {
    Ordered: { key: 'lab.st.ordered', cls: 'bg-elevated text-muted border-line' },
    Collected: { key: 'lab.st.collected', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-900/30 dark:text-sky-300 dark:border-sky-800' },
    InProgress: { key: 'lab.st.inProgress', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-900/30 dark:text-sky-300 dark:border-sky-800' },
    Completed: { key: 'ui.tayyor', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800' },
    Cancelled: { key: 'ui.bekor_qilindi', cls: 'bg-elevated text-faint border-line line-through' },
};
/** Filtrda — server haqiqatda qo'yadigan holatlar (InProgress ni server
 *  laboratoriyada ishlatmaydi: proba olinganda Collected, natija bilan Completed) */
const FILTER_STATUSES = ['Ordered', 'Collected', 'Completed', 'Cancelled'];

/** Jurnal birdaniga chizadigan qator soni — yo'llanmalar minglab bo'ladi */
const PAGE = 100;

interface Props {
    clinicId: string;
    labOrders: LabOrder[];
    setLabOrders: (orders: LabOrder[]) => void;
    doctors: any[];
    patients?: Patient[];
    departments?: Department[];
    onExpensesChanged?: () => void;
    defaultDoctorName?: string;
    /** Shifokor o'zi yo'llasa — identifikatori ham (ilgari faqat nom ketardi
     *  va hisob qatori `doctorId: null` bilan yozilib, ulush yo'qolardi) */
    defaultDoctorId?: string;
    currentUserName?: string;
    /** Bosma blank shapkasi uchun: nom, litsenziya, manzil */
    currentClinic?: Clinic | null;
    userRole?: UserRole | string;
}

const fmtDate = (iso?: string | null) => iso ? formatDate(iso) : '—';

export const LabOrders: React.FC<Props> = ({
    clinicId, labOrders, setLabOrders, doctors, patients = [],
    onExpensesChanged, defaultDoctorName, defaultDoctorId, currentUserName, currentClinic, userRole,
}) => {
    const { t } = useLanguage();
    const navigate = useNavigate();
    const [tests, setTests] = useState<LabTest[]>([]);
    /* Telefonda jurnal — kartalar, kattaroq ekranda — jadval */
    const isPhone = useMedia(PHONE_MEDIA);
    const [search, setSearch] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [shownCount, setShownCount] = useState(PAGE);
    const [showNew, setShowNew] = useState(false);
    const [resultsOrder, setResultsOrder] = useState<LabResultsView | null>(null);
    const [draft, setDraft] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);
    const [verifying, setVerifying] = useState(false);
    const [error, setError] = useState('');
    /* Ogohlantirish (xato emas): proba to'lovsiz olindi — sariq, qizil emas */
    const [notice, setNotice] = useState('');

    /* ── Kim nima qila oladi — server bilan bir xil ─────────────────────── */
    const isOwner = userRole === 'CLINIC_ADMIN' || userRole === 'SUPER_ADMIN';
    const perms = permsFor(userRole, currentClinic);
    const canCreate = isOwner || perms.can('lab', 'orders', 'create') || perms.can('patients', 'card', 'edit');
    const canDelete = isOwner || perms.can('lab', 'orders', 'delete') || perms.can('patients', 'card', 'edit');
    const canEnter = isOwner || perms.flag('lab', 'results');
    const canVerify = isOwner || perms.flag('lab', 'verify');
    const showMoney = isOwner || canSeeFinance(parseAccessControl(currentClinic || undefined), userRole as UserRole);

    useEffect(() => { api.labTests.getAll().then(setTests).catch(console.error); }, []);

    const reload = useCallback(async () => {
        try { setLabOrders(await api.labOrders.getAll(clinicId)); } catch (e) { console.error(e); }
    }, [clinicId, setLabOrders]);

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const digits = q.replace(/\D/g, '');
        /* Eng yangisi tepada — server ham shunday beradi; demo va jonli
           yangilanish esa oxiriga qo'shardi */
        return [...labOrders].sort((a, b) => String(b.orderedAt || '').localeCompare(String(a.orderedAt || ''))).filter(o =>
            (filterStatus === 'all' || o.status === filterStatus) &&
            (!q || o.patientName?.toLowerCase().includes(q) || o.doctorName?.toLowerCase().includes(q)
                || (digits.length >= 4 && !!o.sampleCode && o.sampleCode.includes(digits)))
        );
    }, [labOrders, search, filterStatus]);
    useEffect(() => { setShownCount(PAGE); }, [search, filterStatus]);

    const activeTests = useMemo(() => tests.filter(x => x.isActive), [tests]);

    // ── Natijalar ───────────────────────────────────────────────────────────
    const openResults = async (order: LabOrder) => {
        setError('');
        try {
            const full = await api.labResults.get(order.id);
            setResultsOrder(full);
            const d: Record<string, string> = {};
            full.items.forEach((item: any) => (item.parameters || []).forEach((p: any) => {
                d[`${item.id}:${p.parameterId}`] = p.value || '';
            }));
            setDraft(d);
        } catch (e: any) { setError(e.message || t('laborders.natijalarni_ochib_bolmadi')); }
    };

    const saveResults = async () => {
        if (!resultsOrder) return;
        setSaving(true); setError('');
        try {
            /* Faqat O'ZGARGAN maydonlar — bo'sh qilingan ham (server uni
               o'chiradi). Ilgari bo'sh maydon tashlab yuborilardi: xato
               kiritilgan raqamni o'chirib bo'lmasdi. */
            const saved = new Map<string, string>();
            resultsOrder.items.forEach(item => (item.parameters || []).forEach(p => {
                saved.set(`${item.id}:${p.parameterId}`, String(p.value ?? '').trim());
            }));
            const payload = Object.entries(draft)
                .filter(([key, v]) => String(v ?? '').trim() !== (saved.get(key) ?? ''))
                .map(([key, value]) => {
                    const [orderItemId, parameterId] = key.split(':');
                    return { orderItemId, parameterId, value: String(value ?? '').trim() };
                });
            if (payload.length > 0) await api.labResults.save(resultsOrder.id, payload, currentUserName);
            await openResults(resultsOrder);   // bahoni server hisoblagan holda qaytadan olamiz
            await reload();
            onExpensesChanged?.();
        } catch (e: any) {
            setError(e?.data?.error || e.message || t('ui.saqlanmadi'));
        } finally { setSaving(false); }
    };

    const removeOrder = async (id: string) => {
        if (!await confirmAction({ title: t('laborders.yollanma_va_uning_natijalari'), danger: true, confirmLabel: t('ui.ochirish_2') })) return;
        try { await api.labOrders.delete(id); setResultsOrder(null); await reload(); onExpensesChanged?.(); }
        catch (e: any) { setError(e?.data?.error || e.message || t('ui.ochirilmadi')); }
    };

    /** Proba olindi. To'lov yo'q bo'lsa ham bajariladi — faktni yozmaslik yomonroq. */
    const collectSample = async (order: LabOrder) => {
        setSaving(true); setError(''); setNotice('');
        try {
            const res = await api.labOrders.collect(order.id);
            await reload();
            if (res?.unpaidWarning) setNotice(res.unpaidWarning);
            /* «Olindi» bilan yorliq — faqat klinika yoqqan bo'lsa. Yorliq
               chiqmasa ham proba OLINGAN: xato faqat aytiladi. */
            if (currentClinic?.labLabelAuto) await printLabel(order);
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('lab.markFailed'));
        } finally { setSaving(false); }
    };

    /** Qon olishga chaqirish (0049, ixtiyoriy) — tablo talon bilan e'lon qiladi */
    const callSample = async (order: LabOrder) => {
        setSaving(true); setError('');
        try { await api.labOrders.call(order.id); await reload(); }
        catch (e: any) { setError(e?.data?.error || e?.message || t('ui.xatolik_yuz_berdi')); }
        finally { setSaving(false); }
    };

    /** Probirka yorlig'i: kod serverda beriladi (bor bo'lsa — o'sha), har
     *  namuna turiga bittadan. Hech narsani to'smaydi. */
    const printLabel = async (order: LabOrder) => {
        try {
            const data = await api.labOrders.label(order.id);
            if (!printLabels(data, (data.size || '40x30') as LabelSize)) setError(t('laborders.bosma_oyna_bloklandi_brauzer'));
            if (!order.sampleCode) await reload();
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('lab.label.failed'));
        }
    };

    /** Skaner kodni yozib Enter bosadi — aniq mos kelgan BITTA buyurtma ochiladi.
     *  Taxminiy moslik yo'q: noto'g'ri bemorning natijasi ochilmasin. */
    const openByCode = (raw: string) => {
        const code = raw.replace(/\D/g, '');
        if (code.length !== 10) return;
        const hits = labOrders.filter(o => o.sampleCode === code);
        if (hits.length === 1) { setSearch(''); openResults(hits[0]); }
        else if (hits.length === 0) setError(t('lab.label.notFound'));
    };

    /* Tasdiqlash (klinika yoqqan bo'lsa). O'zi kiritgan natijani laborant
       tasdiqlay olmaydi — server aytadi. */
    const verifyResults = async () => {
        if (!resultsOrder) return;
        setVerifying(true); setError('');
        try {
            await api.labOrders.verify(resultsOrder.id, currentUserName);
            await openResults(resultsOrder);
            await reload();
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('lab.verify.failed'));
        } finally { setVerifying(false); }
    };

    /* Ilgari bu `window.print()` edi — ya'ni DASTUR OYNASI bosilardi. Bemorga
       beriladigan hujjat esa alohida blank: klinika shapkasi, litsenziya,
       normalar va imzo joyi (GAP-ANALYSIS B26). */
    const printResults = async () => {
        if (!resultsOrder) return;
        /* Xotiradagi ro'yxat faqat 500 bemor — eski bemor serverdan olinadi,
           aks holda tug'ilgan sana va jinsi «—» chiqadi */
        let patient: Partial<Patient> | undefined = patients.find(p => p.id === resultsOrder.patientId);
        if (!patient && resultsOrder.patientId) {
            try { patient = await api.patients.getById(resultsOrder.patientId); } catch { /* quyidagi zaxira */ }
        }
        if (!patient) patient = { lastName: resultsOrder.patientName, gender: resultsOrder.patientSex as any };
        const opened = printLabResult({ ...resultsOrder, patient }, currentClinic || undefined);
        if (!opened) setError(t('laborders.bosma_oyna_bloklandi_brauzer'));
    };

    const ctl = 'h-10 px-3 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500';
    const modalOpen = !!resultsOrder || showNew;
    const rows = filtered.slice(0, shownCount);

    /* Holat, shoshilinch, to'lanmagan, tasdiq kutmoqda — jadvalda ham,
       telefon kartasida ham bir xil */
    const statusBits = (order: LabOrder) => {
        const st = STATUS[order.status] || STATUS.Ordered;
        const pay = order as LabOrder & { paid?: boolean | null; due?: number | null };
        return (
            <div className="flex flex-wrap items-center gap-1.5">
                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${st.cls}`}>
                    {t(st.key as any)}
                </span>
                {order.priority === 'Urgent' && order.status !== 'Completed' && order.status !== 'Cancelled' && (
                    <span className="text-xs font-semibold text-red-600 dark:text-red-400">{t('lab.urgent')}</span>
                )}
                {/* TO'LANDIMI — laborantning asosiy savoli: to'lovsiz natija
                    berilmaydi. Faqat istisno (to'lanmagan) ko'rinadi. */}
                {pay.paid === false && (
                    <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {t('ui.tolanmagan')}{showMoney && pay.due ? ` · ${formatNumber(pay.due)}` : ''}
                    </span>
                )}
                {currentClinic?.labVerifyRequired && order.status === 'Completed' && !order.verifiedAt && (
                    <span className="text-xs font-medium text-amber-700 dark:text-amber-400">{t('lab.verify.waiting')}</span>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-4">
            <h1 className="sr-only">{t('lab.title')}</h1>

            {/* Asboblar: qidiruv (skaner ham shu yerga yozadi) · holat · bemor qo'shish */}
            <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 basis-full sm:basis-auto min-w-0 sm:min-w-[240px]">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                    <input value={search} onChange={e => setSearch(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') openByCode(search); }}
                        aria-label={t('lab.searchPh')}
                        placeholder={t('lab.searchPh')} className={`${ctl} w-full pl-9`} />
                </div>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
                    aria-label={t('lab.allStatuses')} className={`${ctl} w-48`}>
                    <option value="all">{t('lab.allStatuses')}</option>
                    {FILTER_STATUSES.map(k => <option key={k} value={k}>{t(STATUS[k].key as any)}</option>)}
                </select>
                {/* Yo'llanmalar odatda shifokordan keladi (Qabul → Tahlilga yuborish).
                    Bu tugma to'g'ridan-to'g'ri kelgan bemor uchun: qidirish ham, yangi
                    bemor yozish ham shu oynaning o'zida — «Bemorlar» ga o'tish shart emas.
                    «Tashqi yo'llanma» degan nomni klinika tushunmadi (2026-12-21). */}
                {canCreate && (
                    <button type="button" onClick={() => setShowNew(true)}
                        className="inline-flex items-center justify-center gap-2 h-10 px-4 bg-primary-600 hover:bg-primary-700 text-white rounded-lg text-sm font-semibold">
                        <Plus className="w-4 h-4" /> {t('lab.addPatient')}
                    </button>
                )}
            </div>

            {/* Sahifa xatosi — oyna ochiq bo'lsa u oynaning o'zida chiqadi */}
            {error && !modalOpen && (
                <div role="alert" className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                    <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
                    <button type="button" onClick={() => setError('')} aria-label={t('common.close')} className="ml-auto text-red-400 hover:text-red-600"><X className="w-4 h-4" /></button>
                </div>
            )}
            {notice && (
                <div role="status" className="flex items-start gap-2 p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                    <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-amber-800 dark:text-amber-200">{notice}</p>
                    <button type="button" onClick={() => setNotice('')} aria-label={t('common.close')} className="ml-auto text-amber-500 hover:text-amber-700"><X className="w-4 h-4" /></button>
                </div>
            )}

            {activeTests.length === 0 && (
                <div className="flex items-start gap-3 p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg">
                    <Settings2 className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-sm text-amber-800 dark:text-amber-200">
                        <p className="font-medium">{t('lab.catalogEmpty')}</p>
                        <p className="mt-0.5 opacity-90">
                            {t('laborders.yollanma_yaratishdan_oldin_tahlillarni')}{' '}
                            <button type="button" onClick={() => navigate('/settings')}
                                className="underline font-medium hover:opacity-80">
                                {t('laborders.sozlamalar')} {t('lab.tab')}
                            </button>
                        </p>
                    </div>
                </div>
            )}

            <LabLine orders={labOrders} tests={tests} busy={saving}
                onCollect={collectSample} onOpen={openResults} onLabel={printLabel} onCall={callSample}
                canEnter={canEnter} verifyRequired={!!currentClinic?.labVerifyRequired} />

            {/* ── Jurnal: barcha yo'llanmalar ─────────────────────────────── */}
            <section aria-labelledby="lab-journal-title" className="card overflow-hidden">
                <div className="px-4 py-3 flex items-baseline gap-2 border-b border-line">
                    <h2 id="lab-journal-title" className="text-sm font-semibold text-ink">{t('labline.journal')}</h2>
                    <span className="text-sm text-muted tabular-nums">{filtered.length}</span>
                </div>
                {filtered.length === 0 ? (
                    <EmptyState
                        icon={<FlaskConical className="w-12 h-12" />}
                        title={t('lab.noOrders')}
                        hint={t('lab.noOrdersHint')}
                    />
                ) : (
                    <div className="overflow-x-auto">
                        {/* TELEFONDA — KARTALAR (2026-12-16). Jadval 820px edi va
                            holat/summa ko'rinishi uchun yonga surish kerak bo'lardi. */}
                        {isPhone ? (
                        <ul className="divide-y divide-line">
                            {rows.map(order => (
                                <li key={order.id} onClick={() => openResults(order)}
                                    className="px-4 py-3 active:bg-elevated/60">
                                    <div className="flex items-baseline gap-2">
                                        <p className="min-w-0 flex-1 font-semibold text-ink truncate">{order.patientName}</p>
                                        {showMoney && <span className="shrink-0 text-sm tabular-nums text-ink">{formatNumber(order.totalPrice || 0)}</span>}
                                    </div>
                                    <p className="mt-0.5 text-[13px] text-muted line-clamp-2">
                                        {(order.items || []).map(i => i.testName).join(', ') || '—'}
                                    </p>
                                    <p className="mt-0.5 text-xs text-faint tabular-nums truncate">
                                        {[order.sampleCode ? `№ ${order.sampleCode}` : '', order.doctorName || '', fmtDate(order.orderedAt)].filter(Boolean).join(' · ')}
                                    </p>
                                    <div className="mt-1.5">{statusBits(order)}</div>
                                </li>
                            ))}
                        </ul>
                        ) : (
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="text-left text-xs text-muted border-b border-line">
                                    <th className="px-4 py-2 font-medium">{t('common.patient')}</th>
                                    <th className="px-3 py-2 font-medium">{t('lab.tests')}</th>
                                    <th className="px-3 py-2 font-medium">{t('common.doctor')}</th>
                                    <th className="px-3 py-2 font-medium whitespace-nowrap">{t('ui.sana')}</th>
                                    <th className="px-3 py-2 font-medium">{t('lab.status')}</th>
                                    {showMoney && <th className="px-3 py-2 font-medium text-right whitespace-nowrap">{t('ui.summa')}</th>}
                                    <th className="px-4 py-2"><span className="sr-only">{t('laborders.natijalar')}</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {rows.map(order => {
                                    const testsText = (order.items || []).map(i => i.testName).join(', ') || '—';
                                    return (
                                        <tr key={order.id} onClick={() => openResults(order)}
                                            className="cursor-pointer hover:bg-elevated/60 transition-colors">
                                            <td className="px-4 py-2.5 align-top">
                                                <p className="font-medium text-ink truncate max-w-[220px]">{order.patientName}</p>
                                                {order.sampleCode && <p className="text-xs text-faint tabular-nums">№ {order.sampleCode}</p>}
                                            </td>
                                            <td className="px-3 py-2.5 align-top text-muted">
                                                <p className="line-clamp-2 max-w-[320px]">{testsText}</p>
                                            </td>
                                            <td className="px-3 py-2.5 align-top text-muted whitespace-nowrap">
                                                {order.doctorName || '—'}
                                            </td>
                                            <td className="px-3 py-2.5 align-top text-muted tabular-nums whitespace-nowrap">{fmtDate(order.orderedAt)}</td>
                                            <td className="px-3 py-2.5 align-top">{statusBits(order)}</td>
                                            {showMoney && (
                                                <td className="px-3 py-2.5 align-top text-right tabular-nums text-ink whitespace-nowrap">{formatNumber(order.totalPrice || 0)}</td>
                                            )}
                                            <td className="px-4 py-2 align-top text-right">
                                                <button type="button" onClick={e => { e.stopPropagation(); openResults(order); }}
                                                    className="h-8 px-3 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface hover:border-primary-400">
                                                    {t('laborders.natijalar')}
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        )}
                        {filtered.length > rows.length && (
                            <div className="px-4 py-3 border-t border-line">
                                <button type="button" onClick={() => setShownCount(n => n + PAGE)}
                                    className="text-sm font-medium text-primary-700 dark:text-primary-300 hover:underline">
                                    {t('lab.showMore')} ({filtered.length - rows.length})
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </section>

            {showNew && (
                <LabNewOrderModal
                    tests={activeTests}
                    doctors={doctors}
                    defaultDoctorName={defaultDoctorName}
                    defaultDoctorId={defaultDoctorId}
                    onClose={() => setShowNew(false)}
                    onCreated={async () => { await reload(); setShowNew(false); }}
                />
            )}

            {resultsOrder && (
                <LabResultsModal
                    order={resultsOrder}
                    draft={draft}
                    setDraft={setDraft}
                    saving={saving}
                    verifying={verifying}
                    error={error}
                    canEnter={canEnter}
                    canDelete={canDelete}
                    canVerify={canVerify}
                    onClose={() => { setResultsOrder(null); setError(''); }}
                    onSave={saveResults}
                    onVerify={verifyResults}
                    onDelete={() => removeOrder(resultsOrder.id)}
                    onLabel={() => printLabel(resultsOrder)}
                    onPrint={printResults}
                />
            )}
        </div>
    );
};
