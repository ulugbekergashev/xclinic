import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { formatDate, formatFullName, formatNumber } from '../utils/format';
import {
    BedDouble, Plus, X, AlertCircle, LogOut, Stethoscope,
    Pill, CalendarDays, Search, Check, Printer, ArrowRightLeft,
    Activity, Wallet, Loader2, ClipboardList, Ban, Trash2,
} from 'lucide-react';
import { confirmAction } from '../services/confirm';
import { Ward, Bed, Admission, Patient, Department, InventoryItem } from '../types';
import { api } from '../services/api';
import { EmptyState } from '../components/Common';
import { permsFor } from '../utils/accessControl';
import { useLanguage, tr, fill, TranslationKey } from '../context/LanguageContext';
/* PALATA TURI. Bazada o'zbekcha qiymat turadi («Umumiy», «Lyuks» …) —
   eski yozuvlar buzilmasin. Ekranda esa tildagi yorliq. */
const WARD_KIND_KEYS: Record<string, TranslationKey> = {
    'Umumiy': 'ui.ward_kind_umumiy', 'Yarim lyuks': 'ui.ward_kind_yarim_lyuks',
    'Lyuks': 'ui.ward_kind_lyuks', 'Reanimatsiya': 'ui.ward_kind_reanimatsiya',
};
const wardKindLabel = (k: string) => (WARD_KIND_KEYS[k] ? tr(WARD_KIND_KEYS[k]) : k);

import { useLiveUpdates, LiveEventType } from '../hooks/useLiveUpdates';

const LIVE_EVENTS: LiveEventType[] = ['admission.changed', 'charge.paid'];
import { Clinic } from '../types';
import { printDischarge } from '../utils/printForms';
import { AdmissionBill } from '../components/AdmissionBill';
import { DischargeBill } from '../components/DischargeBill';
import { VitalsChart } from '../components/VitalsChart';
import { todayISO } from '../utils/dateUtils';
import { DoctorPicker } from '../components/DoctorPicker';
import { WardMap } from '../components/WardMap';
import { useResourceSync } from '../hooks/useDataSync';

/* Boshqa kompyuterda dori tayinlansa yoki berilsa — post o'zi yangilanadi */
const POST_RESOURCES = ['medication-orders', 'admissions', 'inpatient'] as const;

/* ─────────────────────────────────────────────────────────────────────────────
   Statsionar — palata, koyka, yotqizish, obxod.

   Ambulator qabuldan asosiy farqi: bemor bir necha kun "ochiq" turadi va har
   kuni koyka haqi hisoblanadi. Koyka bandligi serverda tekshiriladi — ikki
   bemor bitta koykaga tushib qolmaydi.
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    clinicId: string;
    patients?: Patient[];
    departments?: Department[];
    doctors?: any[];
    inventoryItems?: InventoryItem[];
    currentUserName?: string;
    /** Bosma epikriz shapkasi uchun */
    currentClinic?: Clinic | null;
    userRole?: string;
}

/* Raqam formati BITTA joydan — `utils/format.ts`. Ilgari bu yerda
   `Intl.NumberFormat('uz-UZ')` turardi: Chrome da `uz` lokali to'liq
   emas va u vergul qo'yadi («160,000»), Moliya bo'limi esa bo'shliq
   qo'yardi («160 000») — bitta ilovada ikki xil ko'rinish. */
const fmt = (n: number) => formatNumber(n);

/** Yotish hisobiga qo'lda qator yoza oladiganlar — serverdagi qoida bilan bir xil
 *  (`backend/permissions.ts`, `POST /api/admissions/:id/charges`). */
const BILL_WRITERS = ['NURSE', 'DOCTOR', 'RECEPTIONIST', 'CLINIC_ADMIN'];
/** Qatorni bekor qila oladiganlar (`DELETE /api/charges/:id`) — hamshira va laborant yo'q */
const BILL_REMOVERS = ['DOCTOR', 'RECEPTIONIST', 'CLINIC_ADMIN'];
/** To'lov qabul qila oladiganlar (`POST /api/payments`) — chiqarish oynasida pul shular oladi */
const BILL_CASHIERS = ['RECEPTIONIST', 'CLINIC_ADMIN'];

const fmtDate = (iso?: string | null) => iso ? formatDate(iso) : '—';

/** Yotgan kunlar soni — kunlik hisobni ko'rsatish uchun */
const daysIn = (from: string, to?: string | null) => {
    const start = new Date(from).getTime();
    const end = to ? new Date(to).getTime() : Date.now();
    return Math.max(1, Math.ceil((end - start) / 864e5));
};

export const Inpatient: React.FC<Props> = ({
    clinicId, patients = [], departments = [], doctors = [], inventoryItems = [], currentUserName,
    currentClinic, userRole,
}) => {
    const { t } = useLanguage();
    const [wards, setWards] = useState<Ward[]>([]);
    /* «Palata · koyka» — palata nomi yozuvda kelmasa, ro'yxatdan topiladi.
       Ilgari `bed.ward?.name` yo'q bo'lganda sarlavhada «undefined / 1-koyka»
       chiqardi (bemor oynasi, Yotganlar, ko'chirish oynasi — 2026-11-29). */
    /* Obxodlar: server yangisini birinchi beradi, demo esa eskisini — tartibga
       tayanmaymiz (ilgari «oxirgi yozuv» eng eskisini ko'rsatardi) */
    const roundsDesc = (a: Admission) => [...(a.rounds || [])].sort((x, y) => String(y.date || '').localeCompare(String(x.date || '')));
    const bedText = (bed?: { label?: string; wardId?: string; ward?: { name?: string } | null } | null) => bed
        ? [bed.ward?.name || wards.find(w => w.id === bed.wardId)?.name, bed.label].filter(Boolean).join(' · ')
        : '';
    const [admissions, setAdmissions] = useState<Admission[]>([]);
    const [tab, setTab] = useState<'beds' | 'active' | 'archive'>('beds');
    const [search, setSearch] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);

    const [admitBed, setAdmitBed] = useState<{ bed: Bed; ward: Ward } | null>(null);
    const [detail, setDetail] = useState<Admission | null>(null);
    /** Hozir ochiq turgan yotish — kechikkan javoblar shunga solishtiriladi */
    const detailIdRef = useRef<string | null>(null);
    detailIdRef.current = detail?.id ?? null;
    const [showWard, setShowWard] = useState(false);

    const [admitForm, setAdmitForm] = useState({ patientId: '', doctorId: '', reason: '', diagnosis: '' });
    const [wardForm, setWardForm] = useState({ name: '', kind: 'Umumiy', floor: '', dailyRate: '', bedCount: '4', departmentId: '' });
    const [roundForm, setRoundForm] = useState({ notes: '', plan: '', temperature: '', bp: '', pulse: '' });
    const [medForm, setMedForm] = useState({ name: '', dosage: '', route: '', frequency: '' });

    const reload = useCallback(async () => {
        try {
            const [w, a] = await Promise.all([api.wards.getAll(), api.admissions.getAll()]);
            setWards(w); setAdmissions(a);
        } catch (e: any) { setError(e.message || t('ui.yuklab_bolmadi')); }
    }, []);

    useEffect(() => { reload(); }, [reload]);

    /* Statsionar ekrani ilgari UMUMAN yangilanmasdi: hamshira ko'chirishni
       yozsa, shifokorning ekranida eski palata turaverardi. */
    useLiveUpdates(LIVE_EVENTS, reload);

    const inpatientDept = useMemo(() => departments.find(d => d.type === 'INPATIENT'), [departments]);

    const active = useMemo(() => admissions.filter(a => a.status === 'Active'), [admissions]);
    const archive = useMemo(() => admissions.filter(a => a.status === 'Discharged'), [admissions]);

    const listed = useMemo(() => {
        const src = tab === 'archive' ? archive : active;
        const q = search.trim().toLowerCase();
        return q ? src.filter(a => a.patientName.toLowerCase().includes(q)) : src;
    }, [tab, active, archive, search]);

    // ── Amallar ─────────────────────────────────────────────────────────────
    const admit = async () => {
        if (!admitBed || !admitForm.patientId) { setError(t('ui.bemorni_tanlang')); return; }
        const p = patients.find(x => x.id === admitForm.patientId);
        const doc = doctors.find((d: any) => d.id === admitForm.doctorId);
        setSaving(true); setError('');
        try {
            await api.admissions.create({
                patientId: admitForm.patientId,
                patientName: p ? `${formatFullName(p)}` : '',
                bedId: admitBed.bed.id,
                departmentId: admitBed.ward.departmentId || inpatientDept?.id || null,
                doctorId: admitForm.doctorId || null,
                doctorName: doc ? `${formatFullName(doc)}` : null,
                dailyRate: admitBed.ward.dailyRate,
                reason: admitForm.reason || null,
                diagnosis: admitForm.diagnosis || null,
            });
            await reload();
            setAdmitBed(null);
            setAdmitForm({ patientId: '', doctorId: '', reason: '', diagnosis: '' });
        } catch (e: any) { setError(e.message || t('inpatient.yotqizib_bolmadi')); }
        finally { setSaving(false); }
    };

    /* ─── Reliz 4: dori varag'i, o'lchovlar, ko'chirish, epikriz ───────────── */

    const canGiveMeds = ['NURSE', 'DOCTOR', 'CLINIC_ADMIN'].includes(userRole || '');
    const canTransfer = ['DOCTOR', 'CLINIC_ADMIN'].includes(userRole || '');
    /* Palata ochish, yotqizish va chiqarish — hamshiraning ishi emas; server
       ham 403 beradi. Ro'yxat "kimga mumkin" emas, "kimga mumkin emas" bo'yicha:
       shunda qolgan rollarda hech narsa o'zgarmaydi. */
    /* «Xodimlar → Ruxsatlar → Statsionar»: yotqizish, ko'chirish, chiqarish */
    const canManageStay = permsFor(userRole, currentClinic).can('inpatient', 'admissions', 'edit');
    /* SERVER QOIDASI BILAN BIR XIL (2026-11-29). Ilgari bu tugmalar ko'rinardi,
       bosilganda esa server 403 qaytarardi (backend/permissions.ts):
         · dori tayinlash va to'xtatish — faqat shifokor (hamshirada 403 edi);
         · obxod yozish — «Statsionar → parvarish» ruxsati (registratorda 403 edi);
         · «Koyka tayyor» — hamshira va registrator (shifokorda 403 edi);
         · koyka kunlarini hisobga yozish — registrator (shifokorda jim 403 edi). */
    const isOwner = userRole === 'CLINIC_ADMIN';
    const canPrescribe = isOwner || userRole === 'DOCTOR';
    const canWriteRound = isOwner || permsFor(userRole, currentClinic).flag('inpatient', 'care');
    const canBedReady = isOwner || userRole === 'NURSE' || userRole === 'RECEPTIONIST';
    const canChargeBedDays = isOwner || userRole === 'RECEPTIONIST';
    /* Server bilan bir xil: koyka qo'shgan odam ortiqchasini o'chira oladi */
    const canDeleteBed = isOwner || userRole === 'RECEPTIONIST';
    /* Palatani o'chirish — tahrirlash bilan bir xil ruxsat (server: ega yoki «Sozlamalar») */
    const canDeleteWard = isOwner || permsFor(userRole, currentClinic).can('settings', 'clinic', 'edit');

    // Bitta bemorning kunlik dori varag'i
    const [mar, setMar] = useState<any>(null);
    const [marDate, setMarDate] = useState(todayISO());
    const [marBusy, setMarBusy] = useState('');
    const [skipFor, setSkipFor] = useState<any | null>(null);
    const [skipReason, setSkipReason] = useState('');

    // Koyka haqi: ekran ochilganda quvib yetadi
    const [bedDays, setBedDays] = useState<{ charged: number; total: number } | null>(null);

    /* Yotish hisobi: yozilgan, to'langan, qarz, avans. Depozit alohida
       sxema emas — u `Patient.balance` dagi avans (qaror В7). */
    const [billing, setBilling] = useState<any>(null);

    // Harorat varag'i
    const [vitals, setVitals] = useState<any[]>([]);
    /* Allergiya — karta tepasida qizil satr: dori tayinlayotgan shifokor uni
       ko'rib tursin (ilgari bu oynada allergiya umuman ko'rinmasdi) */
    const [allergies, setAllergies] = useState<any[]>([]);
    /* Hamshira o'lchovi — obxoddan alohida: harorat kuniga bir necha marta
       o'lchanadi, obxod esa shifokorning kunlik yozuvi (2026-11-29) */
    const [vForm, setVForm] = useState({ temp: '', pulse: '', bp: '' });

    // Ko'chirish
    const [transferFor, setTransferFor] = useState<Admission | null>(null);
    const [transferBed, setTransferBed] = useState('');
    const [transferReason, setTransferReason] = useState('');
    const [transferHistory, setTransferHistory] = useState<any[]>([]);

    // Chiqarish: epikrizning to'rt qismi
    const [dischargeFor, setDischargeFor] = useState<Admission | null>(null);
    const [dischargeForm, setDischargeForm] = useState({
        admissionDiagnosis: '', finalDiagnosis: '', treatmentGiven: '', recommendations: '',
    });

    // Bo'lim bo'yicha kunlik ro'yxat (hamshira ekrani)
    const [schedule, setSchedule] = useState<any>(null);
    const [schedDept, setSchedDept] = useState('');
    const [schedLoading, setSchedLoading] = useState(false);

    /* Bemor kartasi ochilganda uchta narsa yuklanadi. Koyka haqi ATAYLAB shu
       yerda hisoblanadi: hisob quvib yetuvchi va idempotent, ya'ni kartani
       ochish uni faqat aniqlashtiradi. Dastur kunlab o'chirilgan bo'lsa ham
       raqam to'g'ri chiqadi. */
    const loadDetailExtras = useCallback(async (adm: Admission) => {
        setMar(null); setVitals([]); setAllergies([]); setBedDays(null); setTransferHistory([]); setBilling(null);
        setVForm({ temp: '', pulse: '', bp: '' });
        const date = todayISO();
        setMarDate(date);
        const [marRes, vitRes, bedRes, trRes] = await Promise.all([
            api.admissions.mar(adm.id, date).catch(() => null),
            api.inpatient.vitals(adm.patientId, { admissionId: adm.id }).catch(() => []),
            adm.status === 'Active' && canChargeBedDays
                ? api.admissions.chargeBedDays(adm.id).catch(() => null)
                : Promise.resolve(null),
            api.admissions.transfers(adm.id).catch(() => []),
        ]);
        api.clinical.allergies(adm.patientId).then(a => setAllergies(Array.isArray(a) ? a : [])).catch(() => setAllergies([]));
        setMar(marRes);
        setVitals(vitRes || []);
        setBedDays(bedRes);
        setTransferHistory(trRes || []);
        // Hisob koyka haqidan KEYIN: yangi kunlar qo'shilgan bo'lsa ular ham kirsin
        setBilling(await api.admissions.billing(adm.id).catch(() => null));
        // Koyka haqi qator qo'shgan bo'lsa, "jami" o'zgargan — ro'yxatni yangilaymiz
        if (bedRes && bedRes.charged > 0) {
            const fresh = await api.admissions.getAll().catch(() => null);
            if (fresh) setAdmissions(fresh);
        }
    }, []);

    /* DORI JADVALI. Tayinlovda soat yo'q; server «kuniga 3 mahal» matnidan
       standart vaqtlarni chiqaradi (`shared/medSchedule.ts`) va vaqti kelgan,
       lekin belgilanmagan dozani `due` da beradi. Soatlar ko'rsatib qo'yiladi:
       belgi taxminga tayanadi va hamshira uni ko'rib turishi kerak. */
    const medSlots = (o: { slots?: string[] }) => (o.slots?.length
        ? <span> · {fill(t('inp.medSlots'), o.slots.join(' · '))}</span>
        : null);
    const medDueBadge = (o: { due?: number }) => ((o.due || 0) > 0 ? (
        <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-red-500/12 text-red-700 dark:text-red-400 border border-red-500/25">
            {t('inp.medDueNow')}
        </span>
    ) : null);

    const openDetail = (adm: Admission | null) => {
        setDetail(adm);
        if (adm) loadDetailExtras(adm);
    };

    /* HAVOLA ORQALI BITTA YOTISHNI OCHISH. «Bugun» dagi «Statsionardagi
       bemorlarim» shu yerga `?admission=<id>` bilan olib keladi — shifokor
       bemorini ro'yxatdan qayta qidirmaydi. Oyna ochilgach parametr olib
       tashlanadi: sahifa yangilanganda u o'zidan-o'zi qayta ochilmasin. */
    const [searchParams, setSearchParams] = useSearchParams();
    /* `?tab=meds` — «Bugun» dagi «N muolaja vaqti keldi» shu yerga olib
       keladi. Dori varag'i alohida vkladka edi; endi u xaritadagi hamshira
       posti, shuning uchun havola xaritani ochib postga o'tkazadi. Parametr
       o'qilgach olib tashlanadi (pastdagi bilan bir xil sabab). */
    const wantedTab = searchParams.get('tab');
    useEffect(() => {
        if (!wantedTab) return;
        if (wantedTab === 'meds') {
            setTab('beds');
            window.setTimeout(() => document.getElementById('nurse-post')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
        } else if (['beds', 'active', 'archive'].includes(wantedTab)) setTab(wantedTab as typeof tab);
        const next = new URLSearchParams(searchParams);
        next.delete('tab');
        setSearchParams(next, { replace: true });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wantedTab]);
    const wantedAdmission = searchParams.get('admission');
    useEffect(() => {
        if (!wantedAdmission || admissions.length === 0) return;
        const adm = admissions.find(a => a.id === wantedAdmission);
        const next = new URLSearchParams(searchParams);
        next.delete('admission');
        setSearchParams(next, { replace: true });
        if (adm) openDetail(adm);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wantedAdmission, admissions]);

    const reloadMar = async (date = marDate) => {
        if (!detail) return;
        setMar(await api.admissions.mar(detail.id, date).catch(() => null));
    };

    /** Dori berildi. Ombor chiqimi va hisob qatori serverda o'zi yuriladi. */
    const giveMed = async (orderId: string, dose?: string | null) => {
        setMarBusy(orderId); setError('');
        try {
            let res: any;
            try {
                res = await api.inpatient.administer(orderId, { dose: dose || undefined });
            } catch (e: any) {
                /* Faqat muddati o'tgan partiya qolgan — server rad etadi (409).
                   Hamshira ongli ravishda tasdiqlasa `force` bilan qayta yuboriladi. */
                if (e?.data?.code !== 'EXPIRED_STOCK_BLOCKED') throw e;
                const proceed = await confirmAction({
                    title: t('inpatient.expiredForceTitle'),
                    body: t('inpatient.expiredForceBody'),
                    confirmLabel: t('inpatient.expiredForceConfirm'),
                });
                if (!proceed) return;
                res = await api.inpatient.administer(orderId, { dose: dose || undefined, force: true } as any);
            }
            await reloadMar();
            loadSchedule();
            if (res?.charge) {
                // Bemor hisobiga qator tushdi — jami o'zgardi
                const fresh = await api.admissions.getAll().catch(() => null);
                if (fresh) {
                    setAdmissions(fresh);
                    setDetail(d => (d ? fresh.find(x => x.id === d.id) || d : d));
                }
            }
        } catch (e: any) {
            setError(e?.message || t('inp.markFailed'));
        } finally { setMarBusy(''); }
    };

    /** Berilmadi — SABAB majburiy: "belgi yo'q" bilan "bermadim" bir xil emas */
    const skipMed = async () => {
        if (!skipFor || !skipReason.trim()) return;
        setMarBusy(skipFor.id); setError('');
        try {
            await api.inpatient.administer(skipFor.id, {
                status: 'Refused', skipReason: skipReason.trim(),
            });
            setSkipFor(null); setSkipReason('');
            await reloadMar();
        } catch (e: any) {
            setError(e?.message || t('inp.markFailed'));
        } finally { setMarBusy(''); }
    };

    const openTransfer = (adm: Admission) => {
        setTransferFor(adm);
        setTransferBed('');
        setTransferReason('');
    };

    const doTransfer = async () => {
        if (!transferFor || !transferBed) return;
        setSaving(true); setError('');
        try {
            await api.admissions.transfer(transferFor.id, {
                toBedId: transferBed,
                reason: transferReason.trim() || undefined,
            });
            setTransferFor(null);
            await reload();
            const fresh = await api.admissions.getAll();
            setDetail(d => (d ? fresh.find(x => x.id === d.id) || null : null));
            if (detail) setTransferHistory(await api.admissions.transfers(detail.id).catch(() => []));
        } catch (e: any) {
            setError(e?.message || t('inp.moveFailed'));
        } finally { setSaving(false); }
    };

    const openDischarge = (adm: Admission) => {
        setDischargeFor(adm);
        setDischargeForm({
            // Kirishdagi tashxis yotqizishda yozilgan bo'lsa — o'shani olamiz
            admissionDiagnosis: (adm as any).admissionDiagnosis || adm.diagnosis || '',
            finalDiagnosis: (adm as any).finalDiagnosis || '',
            treatmentGiven: (adm as any).treatmentGiven || '',
            recommendations: (adm as any).recommendations || '',
        });
    };

    /* Qarz bilan chiqarish tasdig'i. Server 409 beradi, biz "baribir
       chiqarish" tugmasini ko'rsatamiz: bemorni pul uchun ushlab turish
       to'g'ri emas, lekin qarzni ko'rmasdan chiqarib yuborish ham. */
    const [debtConfirm, setDebtConfirm] = useState<{ due: number; count: number } | null>(null);

    const doDischarge = async (andPrint: boolean, confirmDebt = false) => {
        if (!dischargeFor) return;
        setSaving(true); setError('');
        try {
            /* Chiqarishdan OLDIN koyka haqi hisoblanadi: chiqarilgan kun ham
               hisobga kiradi, va keyin `status` Discharged bo'lgach quvib
               yetuvchi hisob boshqa chaqirilmaydi. */
            await api.admissions.chargeBedDays(dischargeFor.id).catch(() => null);
            const updated = await api.admissions.discharge(dischargeFor.id, { ...dischargeForm, confirmDebt });
            await reload();
            setDischargeFor(null);
            setDetail(null);
            if (andPrint) {
                const patient = patients.find(p => p.id === dischargeFor.patientId);
                printDischarge({ ...dischargeFor, ...updated, patient }, currentClinic || undefined);
            }
        } catch (e: any) {
            if (e?.status === 409 && e?.data?.needsConfirm) {
                setDebtConfirm({ due: e.data.due || 0, count: e.data.count || 0 });
            } else {
                setError(e?.message || t('inpatient.chiqarib_bolmadi'));
            }
        } finally { setSaving(false); }
    };

    /** Koyka tozalandi — B53: ilgari koyka abadiy "tozalanmoqda" bo'lib qolardi */
    const markBedReady = async (bedId: string) => {
        setSaving(true); setError('');
        try {
            await api.inpatient.bedReady(bedId);
            await reload();
        } catch (e: any) {
            setError(e?.message || t('inp.releaseFailed'));
        } finally { setSaving(false); }
    };

    const loadSchedule = useCallback(async () => {
        setSchedLoading(true); setError('');
        try {
            setSchedule(await api.inpatient.medSchedule({
                date: todayISO(),
                departmentId: schedDept || undefined,
            }));
        } catch (e: any) {
            setError(e?.message || t('inpatient.royxat_yuklanmadi'));
        } finally { setSchedLoading(false); }
    }, [schedDept]);

    useEffect(() => {
        if (tab === 'beds') loadSchedule();
    }, [tab, loadSchedule]);
    useResourceSync(POST_RESOURCES, loadSchedule, tab === 'beds');

    /* «Vaqti keldi» belgisi soatga bog'liq: hech kim hech narsa yozmasa ham
       14:00 da yangi dozalar kutib qoladi. Ro'yxat ochiq turganda daqiqada
       bir yangilanadi (yashirin oynada — yo'q). */
    useEffect(() => {
        if (tab !== 'beds') return;
        const id = setInterval(() => {
            if (document.visibilityState !== 'hidden') loadSchedule();
        }, 60000);
        return () => clearInterval(id);
    }, [tab, loadSchedule]);

    /** Bo'sh koykalar — ko'chirish oynasi uchun */
    const freeBeds = useMemo(() => {
        const out: { id: string; label: string }[] = [];
        for (const w of wards) {
            for (const b of (w.beds || [])) {
                if (b.status === 'Free') out.push({ id: b.id, label: `${w.name} / ${b.label}` });
            }
        }
        return out;
    }, [wards]);

    const addRound = async () => {
        if (!detail) return;
        setSaving(true); setError('');
        try {
            await api.admissions.addRound(detail.id, {
                doctorName: currentUserName || null,
                notes: roundForm.notes || null,
                plan: roundForm.plan || null,
                /* "120/80" satri grafikka tushmaydi — serverdagi moslashtirish
                   `bpSys`/`bpDia` kalitlarini kutadi. Shuning uchun bu yerda
                   ajratamiz. `bp` ham qoladi: eski ekranlar uni o'qiydi. */
                vitalSigns: (() => {
                    const [sys, dia] = String(roundForm.bp || '').split('/').map(x => x.trim());
                    return {
                        temperature: roundForm.temperature,
                        bp: roundForm.bp,
                        pulse: roundForm.pulse,
                        ...(sys ? { bpSys: sys } : {}),
                        ...(dia ? { bpDia: dia } : {}),
                    };
                })(),
            });
            const fresh = await api.admissions.getAll();
            setAdmissions(fresh);
            setDetail(fresh.find(x => x.id === detail.id) || null);
            setRoundForm({ notes: '', plan: '', temperature: '', bp: '', pulse: '' });
            // Obxoddagi harorat/puls grafikka ham tushadi — grafik yangilansin
            setVitals(await api.inpatient.vitals(detail.patientId, { admissionId: detail.id }).catch(() => vitals));
        } catch (e: any) { setError(e.message || t('ui.saqlanmadi')); }
        finally { setSaving(false); }
    };

    const saveVitals = async () => {
        if (!detail) return;
        const num = (x: string) => { const n = Number(String(x).replace(',', '.').trim()); return isFinite(n) && n > 0 ? n : null; };
        const [sys, dia] = String(vForm.bp || '').split('/').map(x => num(x));
        const measurements = [
            num(vForm.temp) != null ? { kind: 'Temp', value: num(vForm.temp)!, unit: '°C' } : null,
            num(vForm.pulse) != null ? { kind: 'Pulse', value: num(vForm.pulse)! } : null,
            sys != null ? { kind: 'BpSys', value: sys } : null,
            dia != null ? { kind: 'BpDia', value: dia } : null,
        ].filter(Boolean) as { kind: string; value: number; unit?: string }[];
        if (measurements.length === 0) return;
        setSaving(true); setError('');
        try {
            await api.inpatient.addVitals({ patientId: detail.patientId, admissionId: detail.id, measurements });
            setVitals(await api.inpatient.vitals(detail.patientId, { admissionId: detail.id }));
            setVForm({ temp: '', pulse: '', bp: '' });
        } catch (e: any) { setError(e?.message || t('ui.saqlanmadi')); }
        finally { setSaving(false); }
    };

    /* Dori tayinlash oynasi — bemor ro'yxatidan tanlanadi. Ilgari bu
       faqat ochilgan bemor kartasi ichidan mumkin edi. */
    const [assignOpen, setAssignOpen] = useState(false);
    const [assignAdmId, setAssignAdmId] = useState('');

    const addMedication = async (admissionId?: string) => {
        const target = admissionId || detail?.id;
        if (!target || !medForm.name.trim()) { setError(t('inpatient.dori_nomini_kiriting')); return; }
        setSaving(true); setError('');
        try {
            /* Nomni OMBORDAGI pozitsiya bilan bog'laymiz. Busiz `medicationId`
               bo'sh qolardi va dori berilganda ombordan chiqim ham, bemor
               hisobiga qator ham YOZILMASDI: server aynan shu maydonga
               qaraydi. Ro'yxatdan tanlanmagan nom bo'sh bog'lanish bilan
               ketadi — bu ham normal, shunchaki chiqim bo'lmaydi. */
            const typed = medForm.name.trim().toLowerCase();
            const item = inventoryItems.find(i => (i.name || '').trim().toLowerCase() === typed);

            await api.admissions.addMedication(target, {
                name: medForm.name.trim(), dosage: medForm.dosage || null,
                route: medForm.route || null, frequency: medForm.frequency || null,
                medicationId: item?.id || null,
            });
            const fresh = await api.admissions.getAll();
            setAdmissions(fresh);
            if (detail) setDetail(fresh.find(x => x.id === detail.id) || null);
            setMedForm({ name: '', dosage: '', route: '', frequency: '' });
            if (admissionId) { setAssignOpen(false); setAssignAdmId(''); await loadSchedule(); }
        } catch (e: any) { setError(e.message || t('ui.saqlanmadi')); }
        finally { setSaving(false); }
    };

    /* ─── KOYKA VA PALATANI BOSHQARISH ────────────────────────────────────
       Ilgari palatani yaratgandan keyin unga TEGIB bo'lmasdi: na nomini,
       na narxini o'zgartirish, na koyka qo'shish. `api.wards.update` kodda
       bor edi, lekin uni chaqiradigan tugma yo'q edi. */
    const [editWard, setEditWard] = useState<Ward | null>(null);

    const openWardEdit = (w: Ward) => {
        setWardForm({
            name: w.name, kind: w.kind || 'Umumiy', floor: w.floor || '',
            dailyRate: String(w.dailyRate || ''), bedCount: '0',
            departmentId: w.departmentId || '',
        });
        setEditWard(w);
    };

    const saveWardEdit = async () => {
        if (!editWard) return;
        if (!wardForm.name.trim()) { setError(t('inp.wardNameRequired')); return; }
        setSaving(true); setError('');
        try {
            await api.wards.update(editWard.id, {
                name: wardForm.name.trim(), kind: wardForm.kind, floor: wardForm.floor || null,
                dailyRate: Number(wardForm.dailyRate) || 0,
                departmentId: wardForm.departmentId || null,
            } as any);
            await reload();
            setEditWard(null);
        } catch (e: any) { setError(e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    /* PALATANI O'CHIRISH (2026-12-18, egasining 8-bandi). Bemor yotgan
       palatani server 409 bilan rad etadi — xabar oynaning o'zida chiqadi.
       Tarixi bor palata arxivga ketadi: foydalanuvchi uchun farqi yo'q. */
    const removeWard = async () => {
        if (!editWard) return;
        if (!await confirmAction({
            title: t('inp.deleteWardTitle'), body: fill(t('inp.deleteWardBody'), editWard.name),
            confirmLabel: t('inp.deleteWard'), danger: true,
        })) return;
        setSaving(true); setError('');
        try {
            await api.wards.remove(editWard.id);
            await reload();
            setEditWard(null);
        } catch (e: any) { setError(e?.data?.error || e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    const addBed = async (wardId: string) => {
        setSaving(true); setError('');
        try { await api.inpatient.addBed(wardId); await reload(); }
        catch (e: any) { setError(e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    /* Ta'mirdagi koyka. Bemor yotgan koykani bloklab bo'lmaydi — server
       ham buni 409 bilan rad etadi. */
    const toggleBedBlock = async (bed: Bed) => {
        setSaving(true); setError('');
        try {
            await api.inpatient.updateBed(bed.id, { status: bed.status === 'Blocked' ? 'Free' : 'Blocked' });
            await reload();
        } catch (e: any) { setError(e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    /* Ortiqcha koykani o'chirish (2026-12-13, klinika: «koykalarni o'chirib
       bo'lmayapti»). Server tarixi bor koykani 409 bilan rad etadi —
       xabar oynaning o'zida chiqadi. */
    const removeBed = async (bed: Bed) => {
        if (!await confirmAction({
            title: t('inp.deleteBedTitle'), body: `${bed.label}`, confirmLabel: t('inp.deleteBed'), danger: true,
        })) return;
        setSaving(true); setError('');
        try {
            await api.inpatient.deleteBed(bed.id);
            await reload();
        } catch (e: any) { setError(e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    /* Tayinlovni to'xtatish. `MedicationOrder.status` sxemada bor edi,
       lekin yaratilgandan keyin unga hech qachon tegilmasdi: bekor
       qilingan dori kunlik varaqda chiqib turaverardi. */
    const stopMedication = async (orderId: string) => {
        if (!await confirmAction({
            title: t('inp.stopMedTitle'), body: t('inp.stopMedBody'), confirmLabel: t('inp.stopMed'),
        })) return;
        setSaving(true); setError('');
        try {
            await api.inpatient.stopMedication(orderId);
            const fresh = await api.admissions.getAll();
            setAdmissions(fresh);
            if (detail) setDetail(fresh.find((x: any) => x.id === detail.id) || null);
            await loadSchedule();
        } catch (e: any) { setError(e?.message || t('inp.notSaved')); }
        finally { setSaving(false); }
    };

    const createWard = async () => {
        if (!wardForm.name.trim()) { setError(t('inp.wardNameRequired')); return; }
        setSaving(true); setError('');
        try {
            await api.wards.create({
                name: wardForm.name.trim(), kind: wardForm.kind, floor: wardForm.floor || null,
                dailyRate: Number(wardForm.dailyRate) || 0,
                departmentId: wardForm.departmentId || inpatientDept?.id || null,
                bedCount: Number(wardForm.bedCount) || 0,
            } as any);
            await reload();
            setShowWard(false);
            setWardForm({ name: '', kind: 'Umumiy', floor: '', dailyRate: '', bedCount: '4', departmentId: '' });
        } catch (e: any) { setError(e.message || 'Yaratilmadi'); }
        finally { setSaving(false); }
    };

    const inputCls = 'w-full px-3 py-2 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500';
    const vInputCls = inputCls.replace('w-full ', 'h-9 ');

    return (
        <div className="space-y-5">
            {/* SARLAVHA + TABLAR — BITTA QATOR (2026-11-29). Ilgari: katta ikonkali
                sarlavha, alohida qatorda tablar, o'ngda pushti «+ Palata». Sahifa nomi
                menyuda turibdi — sarlavha faqat ekran o'quvchi uchun. «Palata» —
                kam ishlatiladigan sozlash, shuning uchun ikkinchi darajali tugma. */}
            <h1 className="sr-only">{t('inp.title')}</h1>
            <div className="flex flex-wrap items-end gap-2 border-b border-line">
                <div role="tablist" aria-label={t('inp.title')} className="flex gap-1 mr-auto">
                    {([
                        // Xarita: palatalar va hamshira posti (dori varag'i shu yerda)
                        ['beds', t('wardmap.tabMap')],
                        ['active', `${t('wardmap.tabActive')} (${active.length})`],
                        ['archive', t('patients.filter.archived')],
                    ] as const).map(([k, label]) => (
                        <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k as any)}
                            className={`h-10 px-4 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === k
                                ? 'border-primary-600 text-ink'
                                : 'border-transparent text-muted hover:text-ink'}`}>
                            {label}
                        </button>
                    ))}
                </div>
                {canManageStay && (
                    <button onClick={() => setShowWard(true)}
                        className="mb-1.5 inline-flex items-center gap-1.5 h-9 px-3 border border-line rounded-lg bg-surface text-sm font-medium text-ink hover:bg-elevated">
                        <Plus className="w-4 h-4" /> {t('inpatient.palata')}
                    </button>
                )}
            </div>

            {error && (
                <div className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                    <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
                    <button onClick={() => setError('')} className="ml-auto text-red-400 hover:text-red-600"><X className="w-4 h-4" /></button>
                </div>
            )}

            {/* Palatalar xaritasi */}
            {tab === 'beds' && (
                wards.length === 0 ? (
                    <EmptyState
                    icon={<BedDouble className="w-12 h-12" />}
                    title={t('inp.noWards')}
                    hint={t('inp.noWardsHint')}
                />
                ) : (
                    <WardMap
                        wards={wards}
                        admissions={active}
                        schedule={schedule}
                        canManage={canManageStay}
                        canGiveMeds={canGiveMeds}
                        saving={saving}
                        busyOrder={marBusy}
                        onOpenAdmission={openDetail}
                        onAdmit={(bed, ward) => setAdmitBed({ bed, ward })}
                        onBedReady={canBedReady ? markBedReady : undefined}
                        onEditWard={openWardEdit}
                        onAddBed={addBed}
                        onGive={o => giveMed(o.id, o.dosage)}
                        wardNote={w => [wardKindLabel(w.kind), w.floor ? `${w.floor}-${t('inpatient.qavat')}` : '', `${fmt(w.dailyRate)} ${t('inpatient.som_kun')}`].filter(Boolean).join(' · ')}
                        postActions={<>
                            {departments.filter(d => d.isActive).length > 1 && (
                                <select value={schedDept} onChange={e => setSchedDept(e.target.value)} aria-label={t('inp.allDepts')}
                                    className="h-9 min-w-0 flex-1 px-2.5 border border-line rounded-lg bg-surface text-ink text-xs font-semibold">
                                    <option value="">{t('inp.allDepts')}</option>
                                    {departments.filter(d => d.isActive).map(d => (
                                        <option key={d.id} value={d.id}>{d.name}</option>
                                    ))}
                                </select>
                            )}
                            {/* DORI SHU YERDAN TAYINLANADI. Ilgari ro'yxatda faqat
                                «Berildi» bor edi, bo'sh holat esa foydalanuvchini
                                boshqa ekranga yuborardi. */}
                            {canPrescribe && (
                                <button onClick={() => setAssignOpen(true)}
                                    className="ml-auto shrink-0 inline-flex items-center gap-1.5 h-9 px-3 text-xs font-extrabold bg-primary-600 text-white rounded-lg hover:bg-primary-700">
                                    <Plus className="w-3.5 h-3.5" /> {t('inp.assignMed')}
                                </button>
                            )}
                        </>}
                    />
                )
            )}

            {/* Yotganlar / arxiv */}
            {(tab === 'active' || tab === 'archive') && (
                <>
                    <div className="relative">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                        <input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('inp.searchPh')} className={`${inputCls} pl-9`} />
                    </div>
                    {listed.length === 0 ? (
                        <div className="text-center py-16 bg-surface rounded-xl border border-line">
                            <p className="text-muted">{t('inp.noRecords')}</p>
                        </div>
                    ) : (
                        <div className="grid gap-3">
                            {listed.map(a => {
                                const days = daysIn(a.admittedAt, a.dischargedAt);
                                return (
                                    <div key={a.id} className="bg-surface rounded-xl border border-line p-4">
                                        <div className="flex flex-wrap items-start gap-3">
                                            <div className="min-w-0 flex-1">
                                                <h3 className="font-semibold text-ink">{a.patientName}</h3>
                                                <p className="text-sm text-muted mt-0.5">
                                                    {a.bed ? bedText(a.bed) : t('inpatient.koyka_biriktirilmagan')}
                                                    {a.doctorName ? ` · ${a.doctorName}` : ''}
                                                </p>
                                                {a.diagnosis && <p className="text-xs text-muted mt-1">{a.diagnosis}</p>}
                                                <p className="text-xs text-faint mt-1">
                                                    {fmtDate(a.admittedAt)} — {a.dischargedAt ? fmtDate(a.dischargedAt) : t('inp.untilNow')} · {days} {t('ui.kun')}
                                                </p>
                                            </div>
                                            <div className="text-right shrink-0">
                                                <p className="font-semibold text-ink tabular-nums">{fmt(a.dailyRate * days)} {t('ui.som')}</p>
                                                <p className="text-xs text-faint">{fmt(a.dailyRate)} × {days} {t('ui.kun')}</p>
                                                <div className="flex gap-2 mt-2 justify-end">
                                                    <button onClick={() => openDetail(a)}
                                                        className="px-3 py-1.5 text-xs font-medium bg-primary-600 text-white rounded-lg hover:bg-primary-700">
                                                        {t('ui.ochish')}
                                                    </button>
                                                    {a.status === 'Active' && canManageStay && (
                                                        <button onClick={() => openDischarge(a)}
                                                            className="px-3 py-1.5 text-xs font-medium border border-line rounded-lg hover:bg-elevated">
                                                            {t('inpatient.chiqarish')}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </>
            )}

            {/* ── Yotqizish ─────────────────────────────────────────────────── */}
            {admitBed && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setAdmitBed(null)}>
                    <div className="bg-surface rounded-xl w-full max-w-lg" onClick={e => e.stopPropagation()}>
                        <div className="p-5 border-b border-line flex items-center justify-between">
                            <div>
                                <h3 className="font-semibold text-ink">{t('inp.admit')}</h3>
                                <p className="text-xs text-muted">
                                    {admitBed.ward.name} / {admitBed.bed.label} · {fmt(admitBed.ward.dailyRate)} {t('inpatient.som_kun')}
                                </p>
                            </div>
                            <button onClick={() => setAdmitBed(null)} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                        </div>
                        <div className="p-5 space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('common.patient2')}</label>
                                <select value={admitForm.patientId} onChange={e => setAdmitForm(f => ({ ...f, patientId: e.target.value }))} className={inputCls}>
                                    <option value="">{t('common.choose')}</option>
                                    {patients.map(p => <option key={p.id} value={p.id}>{formatFullName(p)}</option>)}
                                </select>
                            </div>
                            {/* Yagona tanlov qoidasi: faqat FAOL shifokorlar.
                                Ilgari bu ro'yxat filtrsiz edi va ta'tildagi
                                yoki ishdan ketgan shifokorni ham yotqizishga
                                biriktirib bo'lardi. */}
                            <DoctorPicker
                                label={t('inp.attendingDoctor')}
                                doctors={doctors as any}
                                value={admitForm.doctorId}
                                emptyLabel="—"
                                onChange={(id) => setAdmitForm(f => ({ ...f, doctorId: id }))}
                            />
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.admitReason')}</label>
                                <input value={admitForm.reason} onChange={e => setAdmitForm(f => ({ ...f, reason: e.target.value }))} className={inputCls} />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.diagnosis')}</label>
                                <input value={admitForm.diagnosis} onChange={e => setAdmitForm(f => ({ ...f, diagnosis: e.target.value }))} className={inputCls} />
                            </div>
                        </div>
                        <div className="p-5 border-t border-line flex justify-end gap-3">
                            <button onClick={() => setAdmitBed(null)} className="px-4 py-2 text-sm font-medium text-muted hover:bg-elevated rounded-lg">{t('common.cancel2')}</button>
                            <button onClick={admit} disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                                {saving ? '...' : t('inp.admit')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Bemor kartasi (obxod + dorilar) ───────────────────────────── */}
            {detail && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={() => setDetail(null)}>
                    <div className="bg-surface sm:rounded-xl w-full max-w-3xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                        <div className="p-5 border-b border-line flex items-center gap-3">
                            <div className="min-w-0">
                                <h3 className="font-semibold text-ink truncate">{detail.patientName}</h3>
                                <p className="text-xs text-muted">
                                    {detail.bed ? bedText(detail.bed) : '—'} · {fmtDate(detail.admittedAt)} {t('lab.from')}
                                    {' · '}{daysIn(detail.admittedAt, detail.dischargedAt)} {t('ui.kun')}
                                </p>
                                {(detail as any).diagnosis || (detail as any).admissionDiagnosis ? (
                                    <p className="text-xs text-ink mt-0.5 truncate">{(detail as any).admissionDiagnosis || (detail as any).diagnosis}</p>
                                ) : null}
                                {allergies.length > 0 && (
                                    <p className="mt-0.5 text-xs font-semibold text-red-700 dark:text-red-400 truncate">
                                        {fill(t('flow.allergyNote'), allergies.map((a: any) => a?.substance).filter(Boolean).join(', '))}
                                    </p>
                                )}
                            </div>
                            <div className="ml-auto flex items-center gap-2">
                                {detail.status === 'Active' && canTransfer && (
                                    <button onClick={() => openTransfer(detail)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line rounded-lg hover:bg-elevated">
                                        <ArrowRightLeft className="w-3.5 h-3.5" /> {t('ui.kochirish')}
                                    </button>
                                )}
                                {detail.status === 'Active' && canManageStay && (
                                    <button onClick={() => openDischarge(detail)}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line rounded-lg hover:bg-elevated">
                                        <LogOut className="w-3.5 h-3.5" /> {t('inpatient.chiqarish')}
                                    </button>
                                )}
                                {/* Arxivdagi yotishni qayta bosib chiqarish — bemor
                                    varaqni yo'qotsa yoki nusxa kerak bo'lsa */}
                                {detail.status === 'Discharged' && (
                                    <button onClick={() => printDischarge(
                                        { ...detail, patient: patients.find(p => p.id === detail.patientId) },
                                        currentClinic || undefined,
                                    )}
                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-line rounded-lg hover:bg-elevated">
                                        <Printer className="w-3.5 h-3.5" /> {t('inp.epicrisis')}
                                    </button>
                                )}
                                <button onClick={() => setDetail(null)} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                            </div>
                        </div>

                        {/* KLINIK TARTIB (2026-11-29): ogohlantirish → bugungi dorilar →
                            o'lchovlar → obxod → tayinlovlar → epikriz → hisob. Ilgari hisob
                            birinchi turardi, dori varag'i esa grafikdan keyin. Xato ham shu
                            yerda — ilgari u oyna orqasidagi sahifada chiqib, ko'rinmasdi. */}
                        <div className="p-5 overflow-y-auto flex-1 flex flex-col gap-6">
                            {error && (
                                <div role="alert" className="order-first flex items-start gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                                    <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
                                </div>
                            )}
                            {/* ── Bugungi obxod ─────────────────────────────
                                Kunlik obxod majburiy emas edi va "bugun yozuv
                                yo'q" degan ogohlantirish ham yo'q edi: bemor
                                bir necha kun yozuvsiz yotib qolishi mumkin
                                (GAP-ANALYSIS, 3-sahna, 6-band). Taqiq emas —
                                eslatma: yozuvni majburlab bo'lmaydi, lekin
                                uning yo'qligi ko'rinib turishi kerak. */}
                            {detail.status === 'Active' && !(detail.rounds || []).some(r => String(r.date || '').slice(0, 10) === todayISO()) && (
                                <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                                    <CalendarDays className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                    <div>
                                        <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                                            {t('inpatient.bugun_obxod_yozuvi_yoq')}
                                        </p>
                                        <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                                            {(() => {
                                                const last = roundsDesc(detail)[0];
                                                if (!last) return t('inpatient.yotgandan_beri_birorta_obxod');
                                                const days = Math.max(0, Math.round((Date.now() - new Date(last.date).getTime()) / 864e5));
                                                return fill(t('inpatient.oxirgi_yozuv_xx'), fmtDate(last.date), days > 0 ? ` ${fill(t('inpatient.x_kun_oldin'), days)}` : '');
                                            })()}
                                        </p>
                                    </div>
                                </div>
                            )}

                            {/* ── Kunlik dori varag'i ───────────────────────── */}
                            {mar && (mar.orders || []).length > 0 && (
                                <div>
                                    <div className="flex flex-wrap items-center gap-2 mb-2">
                                        <h4 className="flex items-center gap-2 text-sm font-semibold text-ink">
                                            <ClipboardList className="w-4 h-4" /> {t('inpatient.dori_varagi')}
                                        </h4>
                                        <input type="date" value={marDate}
                                            onChange={e => { setMarDate(e.target.value); reloadMar(e.target.value); }}
                                            className="ml-auto px-2 py-1 text-xs border border-line rounded bg-surface text-ink" />
                                    </div>

                                    <div className="border border-line rounded-lg divide-y divide-line">
                                        {mar.orders.map((o: any) => (
                                            <div key={o.id} className="p-3">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <div className="min-w-0 flex-1 basis-full sm:basis-0">
                                                        <p className="text-sm font-medium text-ink truncate">
                                                            {o.name}
                                                            {o.dosage ? <span className="text-muted font-normal"> · {o.dosage}</span> : null}
                                                        </p>
                                                        <p className="text-xs text-faint">
                                                            {[o.route, o.frequency].filter(Boolean).join(' · ') || t('inpatient.qabul_tartibi_korsatilmagan')}
                                                            {o.givenToday > 0 && (
                                                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold"> · {t('cashbook.bugun')} {o.givenToday} {t('inpatient.marta_berildi')}</span>
                                                            )}
                                                            {medSlots(o)}
                                                        </p>
                                                    </div>
                                                    {medDueBadge(o)}

                                                    {canGiveMeds && detail.status === 'Active' && (
                                                        <div className="flex items-center gap-1.5 shrink-0">
                                                            <button onClick={() => giveMed(o.id, o.dosage)} disabled={marBusy === o.id}
                                                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-emerald-600 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-900/20 disabled:opacity-50">
                                                                {marBusy === o.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                                                                {t('wardmap.given')}
                                                            </button>
                                                            <button onClick={() => { setSkipFor(o); setSkipReason(''); }}
                                                                className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-line text-muted hover:bg-elevated">
                                                                {t('inpatient.berilmadi')}
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Shu kundagi belgilar — kim va qachon */}
                                                {(o.administrations || []).length > 0 && (
                                                    <div className="flex flex-wrap gap-1.5 mt-2">
                                                        {o.administrations.map((m: any) => (
                                                            <span key={m.id}
                                                                title={m.skipReason || m.note || ''}
                                                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${m.status === 'Given'
                                                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300'
                                                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'}`}>
                                                                {new Date(m.givenAt).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}
                                                                {' · '}
                                                                {m.status === 'Given' ? t('inp.markGiven') : m.status === 'Refused' ? t('inpatient.rad_etdi') : t('inp.markSkipped')}
                                                                {m.givenByName ? ` · ${m.givenByName}` : ''}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                    {!canGiveMeds && (
                                        <p className="text-[11px] text-faint mt-1.5">
                                            {t('inpatient.belgi_qoyish_hamshira_shifokor')}
                                        </p>
                                    )}
                                </div>
                            )}

                            {/* ── Harorat varag'i ───────────────────────────── */}
                            <div>
                                <h4 className="flex items-center gap-2 text-sm font-semibold text-ink mb-2">
                                    <Activity className="w-4 h-4" /> {t('inpatient.harorat_varagi')}
                                </h4>
                                {detail.status === 'Active' && canWriteRound && (
                                    <div className="flex flex-wrap items-center gap-2 mb-3" role="group" aria-label={t('inp.vitalsNow')}>
                                        <input value={vForm.temp} onChange={e => setVForm(f => ({ ...f, temp: e.target.value }))} inputMode="decimal"
                                            aria-label={t('inp.tempPh')} placeholder={t('inp.tempPh')} className={`${vInputCls} w-28`} />
                                        <input value={vForm.pulse} onChange={e => setVForm(f => ({ ...f, pulse: e.target.value }))} inputMode="numeric"
                                            aria-label={t('inp.pulsePh')} placeholder={t('inp.pulsePh')} className={`${vInputCls} w-24`} />
                                        <input value={vForm.bp} onChange={e => setVForm(f => ({ ...f, bp: e.target.value }))}
                                            aria-label={t('vitals.bp')} placeholder={t('inp.bpPh')} className={`${vInputCls} w-32`} />
                                        <button onClick={saveVitals} disabled={saving || !(vForm.temp || vForm.pulse || vForm.bp)}
                                            className="h-9 px-3 rounded-lg border border-line bg-surface text-sm font-medium text-ink hover:bg-elevated disabled:opacity-50">
                                            {t('inp.vitalsSave')}
                                        </button>
                                    </div>
                                )}
                                <VitalsChart vitals={vitals} />
                            </div>

                            {/* Obxod qo'shish */}
                            {detail.status === 'Active' && canWriteRound && (
                                <div className="border border-line rounded-lg p-4">
                                    <h4 className="flex items-center gap-2 text-sm font-semibold text-ink mb-3">
                                        <Stethoscope className="w-4 h-4" /> {t('inpatient.kunlik_obxod')}
                                    </h4>
                                    {/* Harorat, puls, bosim — yuqoridagi «Harorat varag'i» qatorida: bitta joy,
                                        ikki forma emas (2026-11-29) */}
                                    <textarea rows={2} value={roundForm.notes} onChange={e => setRoundForm(f => ({ ...f, notes: e.target.value }))} className={`${inputCls} mb-2`} placeholder={t('inp.notesPh')} />
                                    <textarea rows={2} value={roundForm.plan} onChange={e => setRoundForm(f => ({ ...f, plan: e.target.value }))} className={`${inputCls} mb-3`} placeholder={t('inp.planPh')} />
                                    <button onClick={addRound} disabled={saving} className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50">
                                        {t('inpatient.obxodni_saqlash')}
                                    </button>
                                </div>
                            )}

                            {/* Obxodlar tarixi */}
                            {!!detail.rounds?.length && (
                                <div>
                                    <h4 className="flex items-center gap-2 text-sm font-semibold text-ink mb-2">
                                        <CalendarDays className="w-4 h-4" /> {fill(t('inp.roundsN'), detail.rounds.length)}
                                    </h4>
                                    <div className="space-y-2">
                                        {roundsDesc(detail).map(r => {
                                            let vs: any = {};
                                            try { vs = r.vitalSigns ? JSON.parse(r.vitalSigns) : {}; } catch { }
                                            return (
                                                <div key={r.id} className="text-sm border-l-2 border-line pl-3 py-1">
                                                    <p className="text-xs text-faint">{fmtDate(r.date)}{r.doctorName ? ` · ${r.doctorName}` : ''}</p>
                                                    {(vs.temperature || vs.bp || vs.pulse) && (
                                                        <p className="text-xs text-muted tabular-nums">
                                                            {vs.temperature && `t ${vs.temperature}°C `}
                                                            {vs.bp && `· AB ${vs.bp} `}
                                                            {vs.pulse && fill(t('inpatient.puls_x'), vs.pulse)}
                                                        </p>
                                                    )}
                                                    {r.notes && <p className="text-muted">{r.notes}</p>}
                                                    {r.plan && <p className="text-muted text-xs mt-0.5">{t('inpatient.reja')}: {r.plan}</p>}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Dori tayinlash */}
                            {detail.status === 'Active' && canPrescribe && (
                                <div className="border border-line rounded-lg p-4">
                                    <h4 className="flex items-center gap-2 text-sm font-semibold text-ink mb-3">
                                        <Pill className="w-4 h-4" /> {t('inpatient.dori_tayinlash')}
                                    </h4>
                                    <div className="grid grid-cols-2 gap-3 mb-3">
                                        <input list="xc-meds" value={medForm.name} onChange={e => setMedForm(f => ({ ...f, name: e.target.value }))} className={inputCls} placeholder={t('inpatient.dori_nomi')} />
                                        <datalist id="xc-meds">
                                            {inventoryItems.filter(i => (i as any).isMedication).map(i => <option key={i.id} value={i.name} />)}
                                        </datalist>
                                        <input value={medForm.dosage} onChange={e => setMedForm(f => ({ ...f, dosage: e.target.value }))} className={inputCls} placeholder={t('inp.dosePh')} />
                                        <input value={medForm.route} onChange={e => setMedForm(f => ({ ...f, route: e.target.value }))} className={inputCls} placeholder={t('inp.routePh')} />
                                        <input value={medForm.frequency} onChange={e => setMedForm(f => ({ ...f, frequency: e.target.value }))} className={inputCls} placeholder={t('visit.frequencyPh')} />
                                    </div>
                                    <button onClick={() => addMedication()} disabled={saving} className="px-3 py-1.5 bg-primary-600 text-white rounded-lg text-xs font-medium hover:bg-primary-700 disabled:opacity-50">
                                        {t('inpatient.tayinlash')}
                                    </button>
                                </div>
                            )}

                            {!!detail.medicationOrders?.length && (
                                <div>
                                    <h4 className="text-sm font-semibold text-ink mb-2">{t('inp.medOrders')}</h4>
                                    <div className="space-y-1.5">
                                        {detail.medicationOrders.map(m => {
                                            const stopped = (m as any).status === 'Stopped';
                                            return (
                                                <div key={m.id} className={`text-sm flex flex-wrap items-center gap-x-2 ${stopped
                                                    ? 'text-faint line-through'
                                                    : 'text-muted'}`}>
                                                    <span className="font-medium">{m.name}</span>
                                                    {m.dosage && <span className="text-muted">{m.dosage}</span>}
                                                    {m.route && <span className="text-muted">· {m.route}</span>}
                                                    {m.frequency && <span className="text-muted">· {m.frequency}</span>}
                                                    {stopped
                                                        ? <span className="text-[10px] uppercase font-bold text-faint no-underline">{t('inp.stopped')}</span>
                                                        : canPrescribe && (
                                                            <button onClick={() => stopMedication(m.id)} disabled={saving}
                                                                title={t('inp.stopMed')} aria-label={t('inp.stopMed')}
                                                                className="ml-auto p-1 text-faint hover:text-red-500 rounded disabled:opacity-50">
                                                                <Ban className="w-3.5 h-3.5" />
                                                            </button>
                                                        )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* ── Ko'chirish tarixi ─────────────────────────── */}
                            {transferHistory.length > 0 && (
                                <div>
                                    <h4 className="flex items-center gap-2 text-sm font-semibold text-ink mb-2">
                                        <ArrowRightLeft className="w-4 h-4" /> {t('inpatient.kochirishlar')}
                                    </h4>
                                    <div className="space-y-1">
                                        {transferHistory.map((t: any) => (
                                            <p key={t.id} className="text-xs text-muted">
                                                {fmtDate(t.movedAt)}
                                                {t.movedByName ? ` · ${t.movedByName}` : ''}
                                                {t.reason ? ` — ${t.reason}` : ''}
                                            </p>
                                        ))}
                                    </div>
                                </div>
                            )}


                            {/* Epikriz: to'rt qism. Eski yotishlarda faqat bitta
                                matn bor — u ham ko'rsatiladi. */}
                            {(() => {
                                const d: any = detail;
                                const parts: [string, string | null][] = [
                                    [t('inpatient.kirishdagi_tashxis'), d.admissionDiagnosis],
                                    [t('inpatient.yakuniy_tashxis'), d.finalDiagnosis],
                                    [t('inpatient.otkazilgan_davolash'), d.treatmentGiven],
                                    [t('inp.recommendations'), d.recommendations],
                                    [t('ui.qoshimcha'), d.dischargeSummary],
                                ];
                                const filled = parts.filter(([, v]) => v && String(v).trim());
                                if (filled.length === 0) return null;
                                return (
                                    <div>
                                        <h4 className="text-sm font-semibold text-ink mb-2">{t('inp.dischargeEpicrisis')}</h4>
                                        <div className="space-y-2">
                                            {filled.map(([k, v]) => (
                                                <div key={k}>
                                                    <p className="text-[11px] font-bold uppercase tracking-wide text-faint">{k}</p>
                                                    <p className="text-sm text-muted whitespace-pre-wrap">{v}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                );
                            })()}
                            {/* HISOB PASTDA — shifokor va hamshira kartani davolash uchun
                                ochadi; registrator uchun esa hisob birinchi (order-first) */}
                            <div className={userRole === 'RECEPTIONIST' ? 'order-first' : ''}>
                            {/* ── Koyka haqi ─────────────────────────────────
                                Ilgari `dailyRate` bor edi, lekin hisoblaydigan
                                kod yo'q: bemor sakkiz kun yotib chiqar, hisobda
                                nol turardi (B44). Karta ochilganda hisob quvib
                                yetadi va takroriy qator yaratmaydi. */}
                            {/* ── Yotish hisobi ──────────────────────────────
                                Statsionar to'lovi tartibi yo'q edi: depozit,
                                oraliq hisob, chiqarishda yakuniy hisob — hech
                                narsa. Depozit alohida sxema emas: u avans
                                (`Patient.balance`), qaror В7. */}
                            {billing && (
                                <AdmissionBill
                                    admission={detail}
                                    billing={billing}
                                    bedDays={bedDays}
                                    clinic={currentClinic}
                                    canAdd={BILL_WRITERS.includes(userRole || '')}
                                    canRemove={BILL_REMOVERS.includes(userRole || '')}
                                    onChanged={async () => {
                                        /* Javob kelguncha boshqa bemor kartasi ochilgan
                                           bo'lishi mumkin — begona hisob unga yozilmasin.
                                           Xato yutilmaydi: blok o'zi aytadi. */
                                        const id = detail.id;
                                        const fresh = await api.admissions.billing(id);
                                        if (detailIdRef.current === id) setBilling(fresh);
                                    }}
                                />
                            )}

                            </div>

                        </div>
                    </div>
                </div>
            )}

            {/* ── Dori tayinlash (kunlik varaq vkladkasidan) ───────────────── */}
            {assignOpen && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setAssignOpen(false)}>
                    <div className="bg-surface rounded-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
                        <div className="p-5 border-b border-line flex items-center justify-between">
                            <h3 className="font-semibold text-ink">{t('inp.assignMed')}</h3>
                            <button onClick={() => setAssignOpen(false)} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                        </div>
                        <div className="p-5 space-y-3">
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.pickPatient')}</label>
                                <select value={assignAdmId} onChange={e => setAssignAdmId(e.target.value)} className={inputCls}>
                                    <option value="">{t('inp.pickPatient')}</option>
                                    {admissions.filter(a => a.status === 'Active').map(a => (
                                        <option key={a.id} value={a.id}>
                                            {a.patientName}{a.bed?.label ? ` — ${a.bed.label}` : ''}
                                        </option>
                                    ))}
                                </select>
                                {admissions.filter(a => a.status === 'Active').length === 0 && (
                                    <p className="mt-1 text-xs text-faint">{t('inp.noAdmitted')}</p>
                                )}
                            </div>
                            {/* Dori nomi ombordan taklif qilinadi — bog'lanmagan
                                nom bilan chiqim ham, hisob qatori ham yozilmaydi. */}
                            {/* O'z `datalist` i: kartadagisi bu oyna ochilganda
                                DOM da bo'lmaydi va taklif ro'yxati bo'sh chiqardi. */}
                            <input value={medForm.name} list="xc-meds-assign"
                                onChange={e => setMedForm(f => ({ ...f, name: e.target.value }))}
                                className={inputCls} placeholder={t('visit.medName')} />
                            <datalist id="xc-meds-assign">
                                {inventoryItems.filter(i => (i as any).isMedication).map(i => <option key={i.id} value={i.name} />)}
                            </datalist>
                            <div className="grid grid-cols-3 gap-2">
                                <input value={medForm.dosage} onChange={e => setMedForm(f => ({ ...f, dosage: e.target.value }))} className={inputCls} placeholder={t('inp.dosePh')} />
                                <input value={medForm.route} onChange={e => setMedForm(f => ({ ...f, route: e.target.value }))} className={inputCls} placeholder={t('inp.routePh')} />
                                <input value={medForm.frequency} onChange={e => setMedForm(f => ({ ...f, frequency: e.target.value }))} className={inputCls} placeholder={t('visit.frequencyPh')} />
                            </div>
                        </div>
                        <div className="p-5 border-t border-line flex justify-end gap-3">
                            <button onClick={() => setAssignOpen(false)} className="px-4 py-2 text-sm font-medium text-muted hover:bg-elevated rounded-lg">{t('common.cancel2')}</button>
                            <button onClick={() => addMedication(assignAdmId)} disabled={saving || !assignAdmId || !medForm.name.trim()}
                                className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                                {saving ? '...' : t('inp.assignMed')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Palata: yangi yoki tahrirlash ──────────────────────────────
                Bitta oyna ikkalasi uchun: maydonlar bir xil, farq faqat
                koyka soni (yangi palatada) va tugma nomida. */}
            {(showWard || editWard) && (
                <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => { setShowWard(false); setEditWard(null); }}>
                    <div className="bg-surface rounded-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
                        <div className="p-5 border-b border-line flex items-center justify-between">
                            <h3 className="font-semibold text-ink">{editWard ? t('inp.editWard') : t('inp.newWard')}</h3>
                            <button onClick={() => { setShowWard(false); setEditWard(null); }} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                        </div>
                        <div className="p-5 grid grid-cols-2 gap-4">
                            <div className="col-span-2">
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.name')}</label>
                                <input value={wardForm.name} onChange={e => setWardForm(f => ({ ...f, name: e.target.value }))} className={inputCls} placeholder={t('inp.wardNamePh')} />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.kind')}</label>
                                <select value={wardForm.kind} onChange={e => setWardForm(f => ({ ...f, kind: e.target.value }))} className={inputCls}>
                                    {['Umumiy', 'Yarim lyuks', 'Lyuks', 'Reanimatsiya'].map(k => <option key={k} value={k}>{wardKindLabel(k)}</option>)}
                                </select>
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.floor')}</label>
                                <input value={wardForm.floor} onChange={e => setWardForm(f => ({ ...f, floor: e.target.value }))} className={inputCls} placeholder="1" />
                            </div>
                            <div>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.dailyPrice')}</label>
                                <input type="number" value={wardForm.dailyRate} onChange={e => setWardForm(f => ({ ...f, dailyRate: e.target.value }))} className={inputCls} placeholder="150000" />
                            </div>
                            {/* Koyka soni FAQAT yaratishda: mavjud palatada
                                koykalar alohida qo'shiladi, aks holda bu maydon
                                borlarini o'chirib yuborgandek ko'rinardi. */}
                            {!editWard && (
                                <div>
                                    <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.bedCount')}</label>
                                    <input type="number" value={wardForm.bedCount} onChange={e => setWardForm(f => ({ ...f, bedCount: e.target.value }))} className={inputCls} />
                                </div>
                            )}
                            {/* KOYKANI TA'MIRGA CHIQARISH — shu yerda. 2026-11-19 gacha
                                bu tugma xaritadagi HAR bo'sh koykada turardi: kamdan-kam
                                ish uchun ekranda beshta tugma. Band koyka ro'yxatda
                                yo'q — uni bloklab bo'lmaydi (server ham 409 beradi). */}
                            {editWard && (() => {
                                const repairable = (wards.find(w => w.id === editWard.id)?.beds || [])
                                    .filter(b => b.status === 'Free' || b.status === 'Blocked');
                                if (repairable.length === 0) return null;
                                return (
                                    <div className="col-span-2">
                                        {/* Xato oynaning o'zida: koyka shu orada band bo'lsa server 409 beradi */}
                                        {error && (
                                            <p role="alert" className="mb-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                                        )}
                                        <p className="block text-sm font-medium text-muted mb-1.5">{t('inp.beds')}</p>
                                        <ul className="divide-y divide-line border border-line rounded-lg">
                                            {repairable.map(b => (
                                                <li key={b.id} className="flex items-center gap-2 px-3 py-2">
                                                    <span className="flex-1 text-sm text-ink">
                                                        {b.label} · <span className="text-muted">{b.status === 'Blocked' ? t('zones.inp.bedBlocked') : t('zones.inp.bedFree')}</span>
                                                    </span>
                                                    <button type="button" onClick={() => toggleBedBlock(b)} disabled={saving}
                                                        className="h-8 px-3 rounded-lg border border-line text-xs font-semibold text-muted hover:text-ink hover:bg-elevated disabled:opacity-50">
                                                        {b.status === 'Blocked' ? t('inp.unblockBed') : t('inp.blockBed')}
                                                    </button>
                                                    {canDeleteBed && (
                                                        <button type="button" onClick={() => removeBed(b)} disabled={saving}
                                                            aria-label={`${b.label}: ${t('inp.deleteBed')}`} title={t('inp.deleteBed')}
                                                            className="w-8 h-8 inline-flex items-center justify-center rounded-lg text-faint hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50">
                                                            <Trash2 className="w-4 h-4" aria-hidden="true" />
                                                        </button>
                                                    )}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                );
                            })()}
                        </div>
                        {/* Koyka ro'yxati bo'lmasa ham (hammasi band) xato shu yerda ko'rinsin */}
                        {editWard && error && !(wards.find(w => w.id === editWard.id)?.beds || []).some(b => b.status === 'Free' || b.status === 'Blocked') && (
                            <p role="alert" className="mx-5 mb-3 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                        )}
                        <div className="p-5 border-t border-line flex justify-end gap-3">
                            {editWard && canDeleteWard && (
                                <button type="button" onClick={removeWard} disabled={saving} data-testid="ward-delete"
                                    className="mr-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50">
                                    <Trash2 className="w-4 h-4" aria-hidden="true" /> {t('inp.deleteWard')}
                                </button>
                            )}
                            <button onClick={() => { setShowWard(false); setEditWard(null); }} className="px-4 py-2 text-sm font-medium text-muted hover:bg-elevated rounded-lg">{t('common.cancel2')}</button>
                            <button onClick={editWard ? saveWardEdit : createWard} disabled={saving} className="px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                                {saving ? '...' : (editWard ? t('inp.saveWard') : t('ui.yaratish'))}
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {/* ── Qarz bilan chiqarish tasdig'i ────────────────────────────
                Taqiqlamaymiz: bemorni pul uchun ushlab turish tibbiy ham,
                huquqiy ham to'g'ri emas. Lekin jimgina ham o'tkazmaymiz. */}
            {debtConfirm && (
                <div className="fixed inset-0 bg-black/50 z-[70] flex items-center justify-center p-4" onClick={() => setDebtConfirm(null)}>
                    <div className="bg-surface rounded-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
                        <div className="flex items-start gap-3 mb-4">
                            <Wallet className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                            <div>
                                <h3 className="font-semibold text-ink">{t('inp.hasDebt')}</h3>
                                <p className="text-sm text-muted mt-1">
                                    {debtConfirm.count} {t('inpatient.qator_jami')} <b className="tabular-nums">{fmt(debtConfirm.due)}</b> {t('inpatient.som')}
                                </p>
                            </div>
                        </div>
                        <p className="text-xs text-muted mb-4">
                            {t('inpatient.chiqarish_taqiqlanmaydi_lekin_qarz')}
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                            <button onClick={() => { setDebtConfirm(null); }}
                                className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700">
                                {t('inpatient.avval_tolash')}
                            </button>
                            <button onClick={() => { setDebtConfirm(null); doDischarge(true, true); }}
                                disabled={saving}
                                className="flex-1 px-4 py-2 border border-amber-400 text-amber-700 dark:text-amber-300 rounded-lg text-sm font-medium hover:bg-amber-50 dark:hover:bg-amber-900/20 disabled:opacity-50">
                                {t('inpatient.qarz_bilan_chiqarish')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Dori berilmadi: SABAB majburiy ────────────────────────────
                "Belgi yo'q" bilan "bermadim, chunki bemor rad etdi" — bu ikki
                xil holat. Ikkinchisi tibbiy fakt va yozilishi kerak. */}
            {skipFor && (
                <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4" onClick={() => setSkipFor(null)}>
                    <div className="bg-surface rounded-xl w-full max-w-sm p-5" onClick={e => e.stopPropagation()}>
                        <h3 className="font-semibold text-ink mb-1">{t('inp.medNotGiven')}</h3>
                        <p className="text-xs text-muted mb-3">{skipFor.name}</p>
                        <input value={skipReason} autoFocus
                            onChange={e => setSkipReason(e.target.value)}
                            placeholder={t('inp.notGivenPh')}
                            className={inputCls} />
                        <p className="text-[11px] text-faint mt-1.5">
                            {t('inpatient.sabab_yozuvda_qoladi_va')}
                        </p>
                        <div className="flex justify-end gap-2 mt-4">
                            <button onClick={() => setSkipFor(null)}
                                className="px-3 py-1.5 text-sm text-muted hover:bg-elevated rounded-lg">
                                {t('ui.bekor')}
                            </button>
                            <button onClick={skipMed} disabled={!skipReason.trim() || marBusy === skipFor.id}
                                className="px-3 py-1.5 text-sm font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50">
                                {t('common.save')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Ko'chirish ────────────────────────────────────────────────
                Band koyka ro'yxatda YO'Q: server ham rad etadi, lekin
                tanlanmaydigan variantni ko'rsatishning ma'nosi yo'q. */}
            {transferFor && (
                <div className="fixed inset-0 bg-black/50 z-[60] flex items-center justify-center p-4" onClick={() => setTransferFor(null)}>
                    <div className="bg-surface rounded-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
                        <h3 className="font-semibold text-ink mb-1">{t('inp.transferBed')}</h3>
                        <p className="text-xs text-muted mb-4">
                            {transferFor.patientName} · {t('inpatient.hozir')}: {transferFor.bed ? bedText(transferFor.bed) : t('inpatient.koyka_biriktirilmagan_2')}
                        </p>

                        {freeBeds.length === 0 ? (
                            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                                <p className="text-sm text-amber-800 dark:text-amber-200">
                                    {t('inpatient.bosh_koyka_yoq_tozalangan')}
                                </p>
                            </div>
                        ) : (
                            <>
                                <label className="block text-sm font-medium text-muted mb-1.5">{t('inp.newBed')}</label>
                                <select value={transferBed} onChange={e => setTransferBed(e.target.value)} className={inputCls}>
                                    <option value="">{t('common.chooseShort')}</option>
                                    {freeBeds.map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                                </select>

                                <label className="block text-sm font-medium text-muted mb-1.5 mt-3">{t('inp.reason')}</label>
                                <input value={transferReason} onChange={e => setTransferReason(e.target.value)}
                                    placeholder={t('inp.transferPh')} className={inputCls} />
                                <p className="text-[11px] text-faint mt-1.5">
                                    {t('inpatient.kochirish_tarixda_qoladi_bemor')}
                                </p>
                            </>
                        )}

                        <div className="flex justify-end gap-2 mt-4">
                            <button onClick={() => setTransferFor(null)}
                                className="px-3 py-1.5 text-sm text-muted hover:bg-elevated rounded-lg">
                                {t('ui.bekor')}
                            </button>
                            <button onClick={doTransfer} disabled={saving || !transferBed}
                                className="px-3 py-1.5 text-sm font-medium bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50">
                                {t('ui.kochirish')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* ── Chiqarish: epikrizning to'rt qismi ────────────────────────
                Ilgari bu `prompt()` edi — bitta qatorli oyna, unda epikriz
                yozib bo'lmaydi. */}
            {dischargeFor && (
                <div className="fixed inset-0 bg-black/50 z-[60] flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={() => setDischargeFor(null)}>
                    <div className="bg-surface sm:rounded-xl w-full max-w-2xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                        <div className="p-5 border-b border-line">
                            <h3 className="font-semibold text-ink">{t('inp.dis.title')}</h3>
                            <p className="text-xs text-muted">
                                {dischargeFor.patientName} · {daysIn(dischargeFor.admittedAt, null)} {t('inpatient.kun_yotdi')}
                            </p>
                        </div>

                        <div className="p-5 overflow-y-auto flex-1 space-y-3">
                            {/* HISOB — BIRINCHI. Klinika summani aynan bemorni
                                chiqarayotganda kutadi; ilgari bu oynada pul
                                haqida hech narsa yo'q edi (`DischargeBill`). */}
                            <DischargeBill
                                key={dischargeFor.id}
                                admission={dischargeFor}
                                clinic={currentClinic}
                                canPay={BILL_CASHIERS.includes(userRole || '')}
                                receivedByName={currentUserName}
                                role={userRole}
                                onPaid={async () => {
                                    /* Orqada ochiq turgan karta ham yangi hisobni ko'rsatsin */
                                    const id = dischargeFor.id;
                                    const fresh = await api.admissions.billing(id).catch(() => null);
                                    if (fresh && detailIdRef.current === id) setBilling(fresh);
                                }}
                            />

                            <h4 className="pt-2 text-sm font-semibold text-ink">{t('inp.dischargeEpicrisis')}</h4>
                            {([
                                ['admissionDiagnosis', t('inpatient.kirishdagi_tashxis'), 2],
                                ['finalDiagnosis', t('inpatient.yakuniy_tashxis'), 2],
                                ['treatmentGiven', t('inpatient.otkazilgan_davolash'), 4],
                                ['recommendations', t('inp.recommendations'), 3],
                            ] as const).map(([key, label, rows]) => (
                                <div key={key}>
                                    <label className="block text-sm font-medium text-muted mb-1.5">{label}</label>
                                    <textarea rows={rows} value={(dischargeForm as any)[key]}
                                        onChange={e => setDischargeForm(f => ({ ...f, [key]: e.target.value }))}
                                        className={inputCls} />
                                </div>
                            ))}
                            <p className="text-[11px] text-faint">
                                {t('inpatient.bosh_qoldirilgan_qism_qogozda')}
                            </p>
                        </div>

                        <div className="p-5 border-t border-line flex flex-wrap justify-end gap-2">
                            <button onClick={() => setDischargeFor(null)}
                                className="px-4 py-2 text-sm font-medium text-muted hover:bg-elevated rounded-lg">
                                {t('common.cancel')}
                            </button>
                            <button onClick={() => doDischarge(false)} disabled={saving}
                                className="px-4 py-2 text-sm font-medium border border-line rounded-lg hover:bg-elevated disabled:opacity-50">
                                {t('inpatient.chiqarish')}
                            </button>
                            <button onClick={() => doDischarge(true)} disabled={saving}
                                className="flex items-center gap-1.5 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                                <Printer className="w-4 h-4" /> {t('inpatient.chiqarish_va_bosish')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

        </div>
    );
};
