import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { formatUzPhone } from '../shared/validation';
import { formatFullName, formatNumber, formatDateLong, formatDateMedium, formatDateShort } from '../utils/format';
import { todayISO } from '../utils/dateUtils';
import { useNavigate, useLocation } from 'react-router-dom';
import {
    UserPlus, Search, ArrowRight, Printer, Plus,
    CheckCircle, AlertCircle, X, Phone,
    FlaskConical, BellRing, CalendarClock, Tv, Wallet, BedDouble, ChevronDown,
} from 'lucide-react';
import { useMedia, PHONE_MEDIA } from '../hooks/useMedia';
import { Patient, Doctor, Department, Service, Visit, Clinic, UserRole, Appointment, Admission, LabTest, MODALITY_LABELS, TodayZones as Zones } from '../types';
import { modalityOfName } from '../utils/visitWork';
import { useTicketPrinter } from '../hooks/useTicketPrinter';
import { api } from '../services/api';
import { markAppointmentArrived } from '../utils/arrival';
import { maskPhone, permsFor } from '../utils/accessControl';
import { useLanguage, fill } from '../context/LanguageContext';
import { draftFromSearch } from '../components/payment/QuickPatient';
import { usePatientSearch } from '../hooks/usePatientSearch';
import { useHotkeys, useScannerInput } from '../hooks/useHotkeys';
import { useLiveUpdates, useLiveHealthy, LiveEventType } from '../hooks/useLiveUpdates';
import { useResourceSync } from '../hooks/useDataSync';
import { PatientFormModal } from '../components/PatientFormModal';
import { ServicePaymentModal } from '../components/ServicePaymentModal';
import { Modal } from '../components/Common';
import { ClinicMap } from '../components/ClinicMap';
import { AttentionList, AttentionItem } from '../components/AttentionList';
import { TodayZones } from '../components/TodayZones';
import { FollowUpList } from '../components/FollowUpList';
import { ComplaintList } from '../components/ComplaintList';
import { ReferrerField, referrerFields, rememberReferrer } from '../components/visit/ReferrerField';
import { pickableDoctors } from '../components/DoctorPicker';

/* Modul darajasida — har renderda qayta obuna bo'lmasin */
const LIVE_EVENTS: LiveEventType[] = ['visit.created', 'visit.status', 'charge.paid'];
const INPATIENT_EVENTS: LiveEventType[] = ['admission.changed'];
/* Zonalar shu manzillarga yozilganda yangilanadi (`/api/` dan keyingi birinchi
   bo'g'in): yo'llanma va natija, yotqizish, obxod, koyka holati, dori berilishi. `visits` —
   shifokor tahlilni qabul kartasidan buyuradi. */
const ZONE_RESOURCES = ['lab-orders', 'visits', 'admissions', 'beds', 'wards', 'medication-orders'] as const;

/* ─────────────────────────────────────────────────────────────────────────────
   BUGUN — klinikaning kunlik ish ekrani, hamma rol uchun bitta sahifa:

     · registrator va ega — jonli xarita (yo'l → kutish zali → kabinetlar):
       «Keldi», «Chaqirish», «Kirdi» shu yerda; qabul «Yangi qabul» oynasida
       ochiladi; sarlavhada kunning puli;
     · ikkalasiga xarita ichida — laboratoriya va statsionar zonalari:
       ko'p profilli klinikada kunning yarmi o'sha yerda o'tadi;
     · ega qo'shimcha — «Bugun hal qilinsin» ro'yxati;
     · shifokor — «Mening kabinetim»: o'sha xaritaning bitta qatori (o'z
       yozuvlari, o'z navbati, kabineti), ostida natijalar va statsionardagi
       bemorlari;
     · hamshira — o'sha xarita, lekin faqat KO'RISH uchun: navbat amallari
       unga serverda ham yopiq (`backend/permissions.ts`). Xarita ichida
       statsionar zonasi — uning ishi (dori, obxod) o'sha yerda.

   TARIX. Bu ekran TO'RT marta shakl o'zgartirdi:

     1. «Registratura» va «Mening navbatim» — ikki alohida sahifa, bir
        xil `Visit` jadvalini boshqacha guruhlab ko'rsatardi.
     2. «Bugun» (2026-09-07) — ikkalasi bitta ekranga qo'shildi, tepasiga
        eganing yig'iladigan tasmasi (raqamlar, «hal qilinsin») qo'yildi.
     3. Yana «Registratura» (2026-09-16) — tasma alohida «Bosh panel»
        sahifasiga ketdi: yig'iq turgani uchun ega uni ochmasdi.
     4. Yana «Bugun» (2026-10-03) — Bosh panel jonli xaritani takrorlab
        qo'ygan edi, Registraturaning o'zida esa xarita yonida o'sha
        bemorlarning ro'yxati va doimiy ochiq qabul masterosi turardi:
        «Chaqirish» va «Ochish» ikki joyda. Qoida: bitta ish — bitta joy.
        Xarita yagona navbat; mastero — oyna; eganing ro'yxati tasma emas,
        sahifaning ochiq qismi; raqamli plitkalar o'rniga sarlavhada bitta
        qator. Davr bo'yicha tahlil «Hisobot» da qoldi (`pages/Dashboard.tsx`).

   Manzil `/reception` — chop etilgan talonlarda va xatcho'plarda shu
   turadi; `/today` va `/myqueue` shu yerga yo'naltiriladi. Fayl nomi va
   tarjima kalitlari (`today.*`, `reception.*`) o'zgarmadi: ularni qayta
   nomlash yuz qatorlik bezak o'zgarishi bo'lardi.

   Bemor baribir bir marta tanlanadi, qolgan hamma narsa bemor kartasidan
   bajariladi.
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    clinicId: string;
    patients: Patient[];
    doctors: Doctor[];
    departments: Department[];
    services: Service[];
    currentClinic?: Clinic | null;
    userRole: UserRole;
    /** Kirgan shifokor — navbat faqat unga tegishli bo'ladi */
    doctorId?: string;
    /* Ruxsatlar: telefon raqamini ko'rsatish. Ilgari bu bayroq FAQAT
       «Bemorlar» va bemor kartasiga uzatilardi — Registraturada esa
       raqam ochiq turardi, ya'ni cheklov aylanib o'tilardi. */
    showPatientPhone?: boolean;
    /** «Ruxsatlar» da Laboratoriya / Statsionar yashirilgan bo'lsa — zonasi ham ko'rsatilmaydi */
    showLabZone?: boolean;
    showInpatientZone?: boolean;
    /* Bemor yaratish — App dagi yagona yo'l orqali (`addPatient`).
       Ilgari bu ekran `api.patients.create` ga TO'G'RIDAN-TO'G'RI yozardi
       va shu sababli takror tekshiruvi (409) ham, maydon tekshiruvi ham
       ishlamasdi: «abcdefg!!!» telefon sifatida o'tib ketardi. */
    onCreatePatient: (data: Omit<Patient, 'id' | 'clinicId'>) => Promise<Patient | void>;
    onPatientAdded: (p: Patient) => void;
    /** Kim ishlayapti — chekka «Kassir» bo'lib yoziladi */
    currentUserName?: string;
    addToast: (type: 'success' | 'error' | 'info', msg: string) => void;
}

/* Raqam formati BITTA joydan — `utils/format.ts`. Ilgari bu yerda
   `Intl.NumberFormat('uz-UZ')` turardi: Chrome da `uz` lokali to'liq
   emas va u vergul qo'yadi («160,000»), Moliya bo'limi esa bo'shliq
   qo'yardi («160 000») — bitta ilovada ikki xil ko'rinish. */
const fmt = (n: number) => formatNumber(n);
const today = () => todayISO();

export const Reception: React.FC<Props> = ({
    clinicId, patients, doctors, departments, services, currentClinic,
    userRole, doctorId: myDoctorId, showPatientPhone = true,
    showLabZone = true, showInpatientZone = true,
    onCreatePatient, onPatientAdded, currentUserName, addToast,
}) => {
    const showPhone = (v?: string) => showPatientPhone ? formatUzPhone(v || '') : maskPhone(v);
    const navigate = useNavigate();
    const location = useLocation();
    const { t, language } = useLanguage();

    /* Kim nima ko'radi. Ega ikkalasini ham ko'radi: kichik klinikada u
       ham registrator, ham shifokor bo'lishi mumkin. */
    /* Navbatni yuritish — «Xodimlar → Ruxsatlar → Bugun» bo'yicha. Shifokor
       o'z navbatini ko'radi (alohida ko'rinish), boshqalar — registrator kabi. */
    const canRegister = userRole === UserRole.CLINIC_ADMIN
        || (userRole !== UserRole.DOCTOR && permsFor(userRole, currentClinic).can('reception', 'queue', 'create'));
    const isDoctorView = userRole === UserRole.DOCTOR || userRole === UserRole.CLINIC_ADMIN
        || userRole === UserRole.NURSE;
    const isOwner = userRole === UserRole.CLINIC_ADMIN;
    const isDoctor = userRole === UserRole.DOCTOR;
    const isNurse = userRole === UserRole.NURSE;
    /** Butun klinika xaritasini ko'radiganlar. Hamshira — ko'radi, boshqarmaydi */
    const seesClinic = canRegister || isNurse;

    /* Qabulni qayerda ochish. Shifokor uchun — to'g'ri qabul manzili
       (`/visit/:id`): u bemorni ko'rish uchun ochadi, karta orqali yana
       bir «Ochish» bosishi kerak bo'lmasin. Boshqalar (registrator,
       kassir, ega) kartaga tushadi — ular uchun karta bemorning hujjati. */
    const visitPath = (patientId: string, visitId: string) =>
        isDoctor ? `/visit/${visitId}` : `/patients/${patientId}?visit=${visitId}`;

    const [search, setSearch] = useState('');
    const [patient, setPatient] = useState<Patient | null>(null);
    const [departmentId, setDepartmentId] = useState('');
    const [doctorId, setDoctorId] = useState('');
    const [serviceId, setServiceId] = useState<number | ''>('');
    const [complaints, setComplaints] = useState('');
    /** Tashqi yo'llanma: bo'sh — o'zi keldi */
    const [referrer, setReferrer] = useState('');
    /* Telefonda Shikoyat va «Kim yo'naltirdi» yig'iq turadi — ular ixtiyoriy. */
    const [moreFields, setMoreFields] = useState(false);
    /* MARSHRUT: shifokor qabuliga qo'shimcha — tahlillar va tekshiruvlar.
       Bemor bitta kelishda bir necha joyga boradi; ilgari registrator faqat
       shifokor qabulini ocha olardi, tahlilni esa shifokor kartadan
       buyurishi yoki laborant «tashqi yo'llanma» yozishi kerak edi. */
    const [labTests, setLabTests] = useState<LabTest[]>([]);
    const [labPick, setLabPick] = useState<string[]>([]);
    const [studyPick, setStudyPick] = useState<number[]>([]);
    /* O'TGAN SANA (2026-12-18, egasining ro'yxati 9-band). '' — bugun.
       Faqat registratura va rahbarda (shifokorda canRegister yo'q). */
    const [visitDate, setVisitDate] = useState('');
    const [pickDate, setPickDate] = useState(false);
    const isPastVisit = !!visitDate && visitDate < today();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    /* Yangi bemor oynasi ikki joydan ochiladi:
       'intake' — «Yangi qabul» ichidan: saqlangach qabul shu bemorga ochiladi;
       'quick'  — sarlavhadagi «Bemor qo'shish»: familiya, ism, telefon →
                  Saqlash, tamom. Qabul ochish shart emas (2026-12-22: «сразу
                  ism familiya nomerni kiritib сохранить», DentaCRM'dagi kabi). */
    const [newPatientMode, setNewPatientMode] = useState<'intake' | 'quick' | null>(null);
    const showNewPatient = newPatientMode !== null;
    const canAddPatient = canRegister && permsFor(userRole, currentClinic).can('patients', 'card', 'create');
    const [showIntake, setShowIntake] = useState(false);
    /* QABULSIZ TO'LOV — ukol, muolaja, bog'lam. Bunday bemor shifokor
       navbatiga kirmaydi: unga talon ham, bo'lim ham kerak emas, faqat
       chek. Ilgari buning uchun Moliya bo'limiga o'tish kerak edi; kun bo'yi
       shu ekranda o'tiradigan xodim uchun tugma shu yerda. Oyna kassadagi
       bilan AYNAN BITTA — pul yo'li ko'paymaydi. */
    const [showPayment, setShowPayment] = useState(false);
    /* Takroriy qabul: mavjudini ochish yoki ataylab yangisini yaratish */
    const [duplicate, setDuplicate] = useState<{ visitId: string; queueNumber: number | null; status: string } | null>(null);

    const [todayVisits, setTodayVisits] = useState<Visit[]>([]);
    const [lastTicket, setLastTicket] = useState<Visit | null>(null);
    /* Talon — utils/visitTicket.ts (Kalendar va bemor kartasi bilan bitta) */
    const { print: printTicket, autoPrint: autoPrintTicket } = useTicketPrinter({ doctors, departments });

    /* «Natija tayyor, lekin ko'rilmagan» — ALOHIDA so'rov.
       Sabab: bu ekran BUGUNGI sanani so'raydi, tahlil esa ertaga tayyor
       bo'lishi mumkin — o'sha qabul kechagi kunda qolib, shifokor
       ko'zidan butunlay g'oyib bo'lardi (GAP-ANALYSIS, B22). */
    const [pending, setPending] = useState<any[]>([]);

    const loadToday = useCallback(async () => {
        try {
            const [vs, pr] = await Promise.all([
                api.visits.getAll({ date: today() }),
                api.clinical.pendingResults().catch(() => [] as any[]),
            ]);
            setTodayVisits(vs);
            setPending(pr || []);
        }
        catch { /* navbat yuklanmasa ham qabul ochish ishlayveradi */ }
    }, []);
    useEffect(() => { loadToday(); }, [loadToday]);

    /* ─── PUL «BUGUN» EKRANIDA ────────────────────────────────────────────

       Bu ekranda pul haqida BIRON NARSA yo'q edi. Registrator kun bo'yi shu
       yerda o'tiradi va navbatni ko'radi, lekin kim to'lashi kerakligini
       ko'rmasdi — buning uchun Moliyaga o'tish kerak edi, ya'ni ataylab
       qidirish kerak edi. Natijada bemor to'lamasdan chiqib ketardi va
       ertaga qarzdorlar ro'yxatida paydo bo'lardi.

       MANBA KASSANIKI BILAN BITTA: `charges.pending(true)`. Brauzerda hech
       narsa hisoblanmaydi — aks holda kassada bir raqam, bu yerda boshqasi
       bo'lardi (PLAN-HOMES da qarzning 13 xil hisobi shundan chiqqan edi).

       FAQAT PUL OLADIGANLARGA. Shifokor summani qabul kartasida ko'radi;
       unga navbat yonida ham ko'rsatish moliyaviy ma'lumotni kerak
       bo'lmagan joyga olib chiqish bo'lardi. */
    const [dueByPatient, setDueByPatient] = useState<Map<string, { due: number; state: string }>>(new Map());
    const loadDue = useCallback(async () => {
        if (!canRegister) return;
        try {
            const rows = await api.charges.pending(true);
            const m = new Map<string, { due: number; state: string }>();
            for (const g of rows) {
                if (!g.patientId || !(g.due > 0)) continue;
                m.set(g.patientId, { due: g.due, state: g.state || (g.here ? 'here' : 'old') });
            }
            setDueByPatient(m);
        } catch { /* pul kelmasa ham navbat ishlayveradi */ }
    }, [canRegister]);
    useEffect(() => { loadDue(); }, [loadDue, todayVisits]);

    /* Kunning yig'indisi — sarlavhada bitta qator. «Nechta odam va qancha»
       degan savolga javob ro'yxatni sanamasdan turib beriladi. */
    const dueTotal = useMemo(() => {
        let sum = 0;
        dueByPatient.forEach(v => { sum += v.due; });
        return { people: dueByPatient.size, sum };
    }, [dueByPatient]);

    /* ─── EGANING QISMI ───────────────────────────────────────────────────
       Bugun kassaga tushgan pul (sarlavhadagi qator) va «Bugun hal qilinsin».
       Ikkalasi ham SERVERDAN: brauzerda sanalsa, Kassadagi raqam bilan ikki
       xil javob chiqardi. Registratorga so'ralmaydi — `attention` unga 403. */
    const [ownerCash, setOwnerCash] = useState<number | null>(null);
    const [attention, setAttention] = useState<AttentionItem[] | null>(null);
    const loadOwner = useCallback(async () => {
        if (!isOwner) return;
        const [d, a] = await Promise.all([
            api.reports.dashboard().catch(() => null),
            api.reports.attention().catch(() => null),
        ]);
        setOwnerCash(d ? d.today.revenue : null);
        setAttention(a ? (a.items || []) : null);
    }, [isOwner]);
    useEffect(() => { loadOwner(); }, [loadOwner, todayVisits]);

    /* ─── LABORATORIYA VA STATSIONAR ZONALARI ─────────────────────────────
       Xaritani ko'radiganlarga, uning ichida. Bitta yengil so'rov: raqamlar
       serverda sanaladi (`backend/todayZones.ts`). Kelmasa — zonasiz xarita
       chiziladi, navbat ishlayveradi. */
    const [zones, setZones] = useState<Zones | null>(null);
    const loadZones = useCallback(async () => {
        if (!seesClinic || (!showLabZone && !showInpatientZone)) return;
        try { setZones(await api.today.zones()); }
        catch { /* zonalar qo'shimcha — xato ko'rsatilmaydi */ }
    }, [seesClinic, showLabZone, showInpatientZone]);
    useEffect(() => { loadZones(); }, [loadZones]);
    useResourceSync(ZONE_RESOURCES, loadZones, seesClinic);

    /* ─── SHIFOKORNING STATSIONARDAGI BEMORLARI ───────────────────────────
       Ko'p profilli klinikada shifokorning kuni faqat navbat emas: yotgan
       bemorlarini ham ko'rishi kerak (obxod). Ro'yxat shu yerda, ish esa
       Statsionarda — qator bosilganda o'sha yotishning o'zi ochiladi. */
    const [myInpatients, setMyInpatients] = useState<Admission[]>([]);
    const loadInpatients = useCallback(async () => {
        if (!isDoctor || !myDoctorId) return;
        try {
            const list = await api.admissions.getAll({ status: 'Active' });
            setMyInpatients(list.filter(a => a.doctorId === myDoctorId));
        } catch { /* statsionar kelmasa ham navbat ishlayveradi */ }
    }, [isDoctor, myDoctorId]);
    useEffect(() => { loadInpatients(); }, [loadInpatients]);
    useLiveUpdates(INPATIENT_EVENTS, loadInpatients);

    /* Shifokor FAQAT o'z bemorlarini ko'radi. Ega va registrator —
       butun klinikani. */
    const myVisits = useMemo(
        () => userRole === UserRole.DOCTOR && myDoctorId
            ? todayVisits.filter(v => v.doctorId === myDoctorId)
            : todayVisits,
        [todayVisits, userRole, myDoctorId],
    );

    /* Kirgan shifokorning o'zi — «Mening kabinetim» xaritasi shu bitta
       qatorni chizadi. Hisob shifokorga bog'lanmagan bo'lsa (`doctorId`
       yo'q) — eski qoida: butun klinika ko'rinadi. */
    const me = useMemo(
        () => (isDoctor && myDoctorId ? doctors.find(d => d.id === myDoctorId) : undefined),
        [isDoctor, myDoctorId, doctors],
    );

    /* Navbatdagilar (kutmoqda / chaqirildi / qabulda) bu yerda sanalmaydi —
       ularni xarita ko'rsatadi; ro'yxat faqat yakunlanganlar uchun. */
    const groups = useMemo(() => ({
        done: myVisits.filter(v => v.status === 'Completed').slice(0, 10),
    }), [myVisits]);

    /** Natijasi tayyor va hali ko'rilmaganlar — eng tepada turadi */
    const readyUnseen = useMemo(() => pending.filter(r => (r.unseenCount || 0) > 0), [pending]);
    const stillWaiting = useMemo(() => pending.filter(r => !(r.unseenCount || 0)), [pending]);

    /** Navbatga chaqirish — tablo shu holatni ko'rsatadi */
    const callVisit = async (v: Visit) => {
        try { await api.visits.call(v.id); await loadToday(); addToast('success', fill(t('flow.toast.called'), v.queueNumber ?? '—')); }
        catch (e: any) { addToast('error', e?.message || t('ui.xatolik')); }
    };

    /* ─── XARITADAGI AMALLAR ──────────────────────────────────────────────
       «Kirdi» kartani OCHMAYDI — registrator xaritada qoladi. Pastdagi
       `openVisitCard` esa holatni o'zgartirib, kartaga olib o'tadi: u
       shifokorning yo'li. Ikkalasi ham bitta holatga yozadi, shuning uchun
       shifokor kartani ochganda xaritada bemor o'zi kabinetga o'tadi. */
    const setVisitStatus = async (v: Visit, status: Visit['status'], doneKey: 'flow.toast.entered' | 'flow.toast.returned') => {
        try {
            await api.visits.update(v.id, { status });
            await loadToday();
            addToast('success', fill(t(doneKey), `${v.patient?.lastName || ''} ${v.patient?.firstName || ''}`.trim() || `№${v.queueNumber ?? '—'}`));
        } catch (e: any) { addToast('error', e?.message || t('ui.xatolik')); }
    };
    const enterVisit = (v: Visit) => setVisitStatus(v, 'In Progress', 'flow.toast.entered');
    const undoEnter = (v: Visit) => setVisitStatus(v, 'Waiting', 'flow.toast.returned');

    /** Qabulni ochish — bemor kartasiga o'tadi va holat «Qabulda» bo'ladi */
    const openVisitCard = async (v: Visit) => {
        if (v.status === 'Waiting' || v.status === 'Called') {
            try { await api.visits.update(v.id, { status: 'In Progress' }); } catch { /* ochilaversin */ }
        }
        navigate(visitPath(v.patientId, v.id));
    };

    /* Ikkinchi registrator qabul ochsa — bugungi navbat DARHOL yangilanadi.
       Ilgari ekran umuman yangilanmasdi va ikki registrator bir-birining
       ishini ko'rmasdi. */
    useLiveUpdates(LIVE_EVENTS, loadToday);

    /* Registratura orqali yozish MUMKIN bo'lgan bo'limlar (S5.2, audit B-20).

       Bu yerda ilgari faqat `CLINICAL` turdagi bo'limlar qolardi, izohi
       esa «laboratoriya/dorixonaga bemor to'g'ridan yozilmaydi» edi.

       LAB va PHARMACY uchun bu to'g'ri: tahlil va dori SHIFOKOR
       buyurtmasi bilan beriladi, registratura ularni o'zi ocholmaydi.

       DIAGNOSTIKA esa boshqacha — UZI, rentgen va EKG ga bemor
       to'g'ridan-to'g'ri keladi. Audit shuni topgan: «UZI ni faqat
       kalendar orqali yozish mumkin — ikki yo'l ikki xil xizmat
       ro'yxatini ko'rsatadi». */
    const BOOKABLE_TYPES = ['CLINICAL', 'DIAGNOSTIC'];
    const clinicalDepts = useMemo(
        () => departments.filter(d => d.isActive && BOOKABLE_TYPES.includes(d.type)),
        [departments],
    );

    /* Ro'yxatga TUSHMAGAN faol bo'limlar. Ular ekranda nomma-nom
       ko'rsatiladi: cheklov ataylab qo'yilgan bo'lsa ham, sababini
       aytmasdan yashirish «bo'lim yo'qoldi» degan taassurot beradi. */
    const hiddenDepts = useMemo(
        () => departments.filter(d => d.isActive && !BOOKABLE_TYPES.includes(d.type)),
        [departments],
    );

    /* Tanlangan bo'lim diagnostikami — shifokor talabini shu hal qiladi. */
    const isDiagnosticDept = useMemo(
        () => departments.find(d => d.id === departmentId)?.type === 'DIAGNOSTIC',
        [departments, departmentId],
    );

    /* Bo'lim tanlanmaguncha shifokor ro'yxati ham BO'SH.

       Ilgari bu yerda `!departmentId ||` turardi, ya'ni boshlang'ich
       holatda hamma shifokor ko'rinardi. Registrator avval shifokorni,
       keyin bo'limni tanlasa — bir-biriga mos kelmaydigan juftlik
       yaratardi va tanlov jimgina eskirib qolardi (audit XC-08).

       BO'LIMSIZ shifokor ham qoladi: eski o'rnatmalarda `departmentId`
       to'ldirilmagan yozuvlar bor va ular ro'yxatdan butunlay tushib
       ketmasligi kerak. */
    const deptDoctors = useMemo(
        () => !departmentId ? [] : pickableDoctors(doctors, departmentId),
        [doctors, departmentId],
    );

    /* Faqat tanlangan bo'lim xizmatlari. Bo'lim tanlanmaguncha ro'yxat
       BO'SH — aks holda begona bo'lim xizmatini tanlab yuborish mumkin.

       BO'LIMSIZ xizmat ham chiqadi. `departmentId` xizmatlarga keyin
       qo'shilgan: undan oldin yaratilgan hamma xizmatda u bo'sh va
       qat'iy tenglik ularni Registraturadan BUTUNLAY yo'q qilardi —
       ya'ni ishlab turgan klinikada narxlar ro'yxati bir kunda
       ko'rinmay qolardi (audit XC-06). */
    const deptServices = useMemo(
        () => !departmentId ? [] : services.filter(s =>
            s.departmentId === departmentId || !s.departmentId),
        [services, departmentId],
    );

    /* Telefonda shifokor ro'yxat (select) emas, katta tugma bo'lib
       chiqadi va har birida hozir nechta odam kutayotgani yoziladi —
       registrator bo'shroq shifokorni ko'rib tanlaydi. */
    const isPhone = useMedia(PHONE_MEDIA);
    const waitingByDoctor = useMemo(() => {
        const m = new Map<string, number>();
        for (const v of todayVisits) {
            if (v.doctorId && (v.status === 'Waiting' || v.status === 'Called')) {
                m.set(v.doctorId, (m.get(v.doctorId) || 0) + 1);
            }
        }
        return m;
    }, [todayVisits]);

    /** Qabulni ochishga nima to'sqinlik qilyapti. `null` — hammasi tayyor. */
    const blockingReason = useMemo(() => {
        if (!patient) return t('today.avval_bemorni_tanlang_yoki');
        /* Faqat tahlil yoki tekshiruv — shifokorsiz ham bo'ladi: bemor
           to'g'ridan-to'g'ri laboratoriyaga boradi. */
        if (!departmentId) return labPick.length + studyPick.length > 0 ? null : t('route.pickSomething');
        if (!isDiagnosticDept && !doctorId && deptDoctors.length > 0) return t('today.shifokorni_tanlang');
        return null;
    }, [patient, departmentId, isDiagnosticDept, doctorId, deptDoctors, labPick, studyPick]);

    const selectedService = useMemo(
        () => services.find(s => s.id === serviceId),
        [services, serviceId],
    );

    /* Tahlillar katalogi — oyna birinchi ochilganda. Diagnostika xizmatlari
       prayslistdan: diagnostika bo'limiga biriktirilgan xizmatlar. */
    useEffect(() => {
        if (!showIntake || labTests.length > 0) return;
        api.labTests.getAll().then(list => setLabTests(list.filter(x => x.isActive))).catch(() => { /* katalogsiz ham qabul ochiladi */ });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showIntake]);
    const diagServices = useMemo(() => {
        const diag = new Set(departments.filter(d => d.type === 'DIAGNOSTIC').map(d => d.id));
        return services.filter(x => x.id != null && x.departmentId && diag.has(x.departmentId));
    }, [services, departments]);
    const pickedTests = useMemo(() => labTests.filter(x => labPick.includes(x.id)), [labTests, labPick]);
    const pickedStudies = useMemo(() => diagServices.filter(x => studyPick.includes(x.id!)), [diagServices, studyPick]);
    const hasExtras = pickedTests.length > 0 || pickedStudies.length > 0;

    /* TAYINLOVLAR RO'YXATI — TARTIB EMAS.

       Ro'yxatdagi izoh ilgari «tartibni registrator emas, qoida qo'yadi»
       derdi va o'sha qoida koddan kelardi: laboratoriya → diagnostika →
       shifokor. Bu taxmin edi, haqiqat emas.

       Registraturada hali HECH NARSA bo'lmagan — vaqt ham yo'q. Shuning
       uchun bu yerda halol gap bitta: bemorga shular tayinlandi va jami
       shuncha turadi. Qayerdan boshlashni registrator o'zi aytadi. */
    const assignedPlan = useMemo(() => {
        const stops: { key: string; place: string; services: string; sum: number }[] = [];
        if (pickedTests.length) {
            stops.push({ key: 'lab', place: t('nav.lab'), services: pickedTests.map(x => x.name).join(' · '), sum: pickedTests.reduce((n, x) => n + (x.price || 0), 0) });
        }
        for (const x of pickedStudies) {
            stops.push({ key: `study-${x.id}`, place: MODALITY_LABELS[modalityOfName(x.name)], services: x.name, sum: x.price || 0 });
        }
        if (departmentId) {
            const dept = departments.find(d => d.id === departmentId);
            const doc = doctors.find(d => d.id === doctorId);
            const place = doc
                ? `${formatFullName(doc)}${doc.room ? ` · ${fill(t('reception.ticketRoom'), doc.room)}` : ''}`
                : dept?.name || '';
            stops.push({ key: 'doctor', place, services: selectedService?.name || t('today.noService'), sum: selectedService?.price || 0 });
        }
        return stops;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pickedTests, pickedStudies, departmentId, doctorId, selectedService, departments, doctors]);
    const assignedTotal = assignedPlan.reduce((n, x) => n + x.sum, 0);

    /* Qidiruv SERVERDA. Ilgari bu yerda brauzerdagi massiv filtrlanardi va
       faqat ism + telefon bo'yicha — ya'ni KARTA RAQAMI bo'yicha bemorni
       topib bo'lmasdi, garchi server buni qila olsa ham. Endi server
       qidiruvi ishlatiladi: ism, familiya, telefon, karta raqami, JSHSHIR. */
    const { results: found, loading: searching, error: searchError } = usePatientSearch(search);

    /* ─── Klaviatura oqimi (FIX-PLAN 8.2) ────────────────────────────────
       Maqsad: yangi bemorni qabulga yozish sichqonga TEGMASDAN bajarilsin. */
    const searchRef = React.useRef<HTMLInputElement>(null);
    const deptRef = React.useRef<HTMLSelectElement>(null);

    const reset = () => {
        setPatient(null); setSearch(''); setDepartmentId(''); setDoctorId('');
        setServiceId(''); setComplaints(''); setReferrer(''); setError(''); setMoreFields(false);
        setLabPick([]); setStudyPick([]);
        setVisitDate(''); setPickDate(false);
    };

    /* O'tgan sanali qabul: navbat, talon va tablo yo'q. Karta shu qabul bilan
       ochiladi — registrator xizmat qo'shadi va pulni oladi, chek o'sha
       kunga yoziladi (server, `lateEntry.ts`). */
    const finishLateVisit = (visit: Visit) => {
        addToast('success', fill(t('late.opened'), formatDateMedium(visit.date, language === 'ru' ? 'ru' : 'uz')));
        const pid = patient?.id;
        reset();
        setShowIntake(false);
        if (pid) navigate(`/patients/${pid}?visit=${visit.id}`);
    };
    /* Registrator 31 kungacha (rahbar — cheksiz); server ham shuni tekshiradi */
    const minLateDate = (() => {
        const d = new Date(`${today()}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() - 31);
        return d.toISOString().slice(0, 10);
    })();

    /* ─── «YANGI QABUL» OYNASI ────────────────────────────────────────────
       Qabul ochish sahifaning doimiy qismi edi; endi u oyna. Tugma, F2 va
       skaner — uchalasi ham shuni ochadi, fokus darhol qidiruvga tushadi.
       Yopish — bekor qilish: tanlov tozalanadi, aks holda keyingi bemorga
       oldingisining yarim to'ldirilgan formasi chiqardi. */
    const openIntake = () => {
        setError('');   // xaritadagi «Keldi» xatosi oynaga ko'chib o'tmasin
        setShowIntake(true);
        setTimeout(() => searchRef.current?.focus(), 0);
    };
    const closeIntake = () => { setShowIntake(false); reset(); };

    /* F2 — «yangi qabul», ISTALGAN sahifadan. Tugmani `App.tsx` ushlaydi va
       shu yerga `state` bilan olib keladi: master sahifada doim ochiq
       turganda F2 dan keyin darhol bemor ismini yozish mumkin edi — oyna
       bilan ham shunday qoladi. Bemor tanlangan bo'lsa ham qidiruvga qaytadi.

       Belgi darhol olib tashlanadi: sahifa yangilanganda yoki «orqaga»
       bosilganda oyna o'zidan-o'zi qayta ochilmasin. */
    const newVisitRequested = !!(location.state as { newVisit?: boolean } | null)?.newVisit;
    useEffect(() => {
        if (!newVisitRequested) return;
        navigate(location.pathname + location.search, { replace: true, state: null });
        if (!canRegister) return;
        setPatient(null); setSearch('');
        openIntake();
    }, [newVisitRequested]);

    useHotkeys(React.useMemo(() => ({
        Escape: () => {
            /* Ustidagi oynalar (yangi bemor, takroriy qabul) o'zi yopiladi —
               bu yerda ularning ostidagi «Yangi qabul» ga tegilmaydi. */
            if (!showIntake || showNewPatient || duplicate) return;
            // Avval qidiruvni tozalaydi, keyin tanlovni bekor qiladi, oxirida oynani yopadi
            if (search) setSearch('');
            else if (patient) setPatient(null);
            else closeIntake();
        },
    }), [search, patient, showIntake, showNewPatient, duplicate]));

    /* Skaner klaviatura sifatida ishlaydi: kodni tez "yozadi" va Enter bosadi.
       Uni qidiruvga yuboramiz — karta raqami server qidiruviga tushadi. */
    useScannerInput(React.useCallback((code: string) => {
        setPatient(null);
        setSearch(code);
        setShowIntake(true);
    }, []), canRegister && !patient);

    /* Bemor tanlangach fokus O'ZI bo'limga o'tadi — registrator sichqonga
       qo'l uzatmaydi. Xuddi shu sabab bilan bo'lim tanlangach shifokorga
       o'tish ham kerak edi, lekin u `select` avtomatik birinchi qiymatni
       oladi va qo'shimcha sakrash chalkashtiradi. */
    React.useEffect(() => {
        if (patient) setTimeout(() => deptRef.current?.focus(), 0);
    }, [patient]);

    /* Bo'lim almashsa, unga tegishsiz tanlovlarni tozalaymiz.

       FAQAT bo'lim almashganda. Ilgari effekt `services` ga ham bog'liq
       edi: xizmatlar ro'yxati yangilansa (ega boshqa kompyuterda narxni
       tuzatdi) registrator tanlab bo'lgan shifokor jimgina tozalanib
       ketardi. Ro'yxat `ref` orqali o'qiladi — u effektni ishga
       tushirmaydi. */
    const servicesRef = React.useRef(services);
    servicesRef.current = services;
    useEffect(() => {
        setDoctorId('');
        const first = servicesRef.current.find(s => s.departmentId === departmentId);
        setServiceId(first?.id ?? '');
    }, [departmentId]);

    /* ─────────────────────────────────────────────────────────────
       BUGUN YOZILGANLAR — Registratura bilan Kalendar orasidagi ko'prik.

       Bu bo'g'in YO'Q edi. `Reception.tsx` da `appointment` so'zi
       umuman uchramasdi, ya'ni:

         · registrator ertalab ochsa, bugunga kim yozilganini ko'rmasdi
         · yozilgan bemor kelganda uni NOLDAN qidirib, bo'lim, shifokor
           va xizmatni qaytadan tanlashi kerak edi — holbuki bularning
           hammasi yozilish paytida allaqachon tanlangan
         · kalendardagi yozuv hech qachon yopilmasdi va «Confirmed»
           holatida abadiy qolib ketardi, ya'ni «kim kelmadi?» degan
           savolga javob berib bo'lmasdi

       Baza va API buni ALLAQACHON qo'llab-quvvatlardi: `Visit`
       modelida `appointmentId` bor va qabul yaratish marshruti uni
       qabul qilib saqlaydi. Faqat ekranda tugmasi yo'q edi. */
    const [todayAppts, setTodayAppts] = useState<any[]>([]);

    const loadTodayAppts = React.useCallback(async () => {
        try {
            const d = today();
            const list = await api.appointments.getAll(clinicId, { from: d, to: d });
            setTodayAppts(Array.isArray(list) ? list : []);
        } catch {
            /* Panel qo'shimcha — u yuklanmasa ham registratura ishlayveradi. */
            setTodayAppts([]);
        }
    }, [clinicId]);

    useEffect(() => { loadTodayAppts(); }, [loadTodayAppts]);

    /* Xarita ikki manbadan chiziladi: qabullar va bugungi yozuvlar. Qabul
       o'zgarsa yozuv ham o'zgargan bo'ladi («Keldi» ikkalasiga yozadi) —
       shuning uchun yozuvlar ham o'sha hodisalarda yangilanadi. */
    useLiveUpdates(LIVE_EVENTS, loadTodayAppts);

    /* Boshqa kompyuterda bugunga yozilgan yangi bemor uchun alohida hodisa
       yo'q — daqiqada bir so'raladi. Zonalar ham: «muolaja vaqti keldi» soni
       hech kim hech narsa yozmasa ham o'zgaradi — soat o'tishi bilan. Oqim
       uzilgan bo'lsa navbat ham shu yerda yangilanadi: `useLiveUpdates` dagi
       4-qaror shuni va'da qiladi,
       lekin bu ekranda so'rov yo'q edi va navbat qotib qolardi. */
    const liveOk = useLiveHealthy();
    useEffect(() => {
        const id = setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            loadTodayAppts();
            loadZones();
            if (!liveOk) loadToday();
        }, liveOk ? 60000 : 30000);
        return () => clearInterval(id);
    }, [liveOk, loadToday, loadTodayAppts, loadZones]);

    /** «Kelmadi» — vaqti o'tgan yozuv yopiladi. Server bemorga xabar ham yuboradi */
    const markNoShow = async (appt: Appointment) => {
        try {
            await api.appointments.update(appt.id, { status: 'No-Show' });
            addToast('info', fill(t('flow.toast.noShow'), appt.patientName));
            await loadTodayAppts();
        } catch (e: any) { addToast('error', e?.message || t('ui.xatolik')); }
    };

    /* Shifokorning O'Z yozuvlari — xaritasining «yo'l» qismi. Ilgari unga
       «Bugunga yozilganlar» ro'yxatida butun klinikaning yozuvlari chiqardi. */
    const myAppts = useMemo(
        () => (me ? todayAppts.filter(a => a.doctorId === me.id) : todayAppts),
        [todayAppts, me],
    );

    /* «Keldi» — kalendardagi yozuv bilan navbat orasidagi ko'prik.
       Mantiq `utils/arrival.ts` da: kalendar ham xuddi shu funksiyani
       chaqiradi, ya'ni qoida bitta joyda turadi. */
    const markArrived = async (appt: any) => {
        setError('');
        try {
            const r = await markAppointmentArrived(appt, { doctors, services });
            if (r.appointmentNotClosed) {
                addToast('info', t('today.qabul_ochildi_lekin_kalendardagi'));
            }
            /* Talonda ISM bo'lishi kerak. Yozuv bilan bemor obyekti kelmaydi —
               umumiy ro'yxatdan olinadi; u yerda ham bo'lmasa (ro'yxat qisman
               yuklanadi) yozuvdagi ismning o'zi. Ilgari bu yerda `null` qolardi
               va talon «Navbat №1 — » bo'lib, ismsiz chiqardi. */
            const who = appt.patient
                || patients.find(p => p.id === appt.patientId)
                || { lastName: appt.patientName || '', firstName: '' };
            setLastTicket({ ...r.visit, patient: who });
            void autoPrintTicket({ ...r.visit, patient: who } as Visit);
            addToast('success', fill(t('today.x_navbat_x'), appt.patientName, r.visit.queueNumber ?? '—'));
            loadToday();
            loadTodayAppts();
        } catch (e: any) {
            const f = e?.failure;
            if (f?.code === 'EXISTS') {
                addToast('info', e.message);
                navigate(`/patients/${appt.patientId}?visit=${f.visitId}`);
                return;
            }
            setError(e?.message || t('ui.qabulni_ochib_bolmadi'));
        }
    };

    /* Marshrutning qolgan bekatlari — qabul ochilgandan KEYIN, o'sha qabulga
       bog'lab. Yangi server yo'li yo'q: shifokor kartadan tahlil buyurganda
       ishlatadigan so'rovlarning o'zi (`VisitPanel`: «Tahlilga», «Tekshiruvga»).
       Shuning uchun narx, hisob qatori, ombor va «natija kutmoqda» holati
       aynan o'sha qoidalar bilan yuradi. Yozilmay qolgani nomma-nom qaytadi. */
    const sendExtras = async (visitId: string | undefined, doctorName: string): Promise<string[]> => {
        const failed: string[] = [];
        const patientName = formatFullName(patient!);
        if (pickedTests.length) {
            try {
                await api.labOrders.create({
                    patientId: patient!.id, patientName, visitId,
                    doctorId: doctorId || undefined, doctorName,
                    testIds: pickedTests.map(x => x.id),
                });
            } catch (e: any) { failed.push(`${t('nav.lab')}: ${e?.message || t('ui.saqlanmadi')}`); }
        }
        for (const x of pickedStudies) {
            try {
                await api.studies.create({
                    patientId: patient!.id, patientName, visitId,
                    modality: modalityOfName(x.name), name: x.name, price: x.price, serviceId: x.id,
                    orderedById: doctorId || undefined, orderedByName: doctorName || undefined,
                } as any);
            } catch (e: any) { failed.push(`${x.name}: ${e?.message || t('ui.saqlanmadi')}`); }
        }
        return failed;
    };

    /** Qabul ochilgach: qolgan bekatlar yoziladi, talon marshrut bilan chiqadi. */
    const finishVisit = async (visit: Visit, doctorName: string, toastKey: 'today.qabul_ochildi_navbat_x' | 'today.ikkinchi_qabul_ochildi_navbat') => {
        const failed = hasExtras ? await sendExtras(visit.id, doctorName) : [];
        /* Talon uchun qabul yo'llanmalari bilan qayta o'qiladi — marshrut shundan. */
        const full = hasExtras ? await api.visits.getById(visit.id).catch(() => visit) : visit;
        setLastTicket({ ...full, patient: patient! });
        void autoPrintTicket({ ...full, patient: patient! });
        addToast('success', fill(t(toastKey), visit.queueNumber ?? '—'));
        if (failed.length) addToast('error', fill(t('route.partFailed'), failed.join('; ')));
        reset();
        setShowIntake(false);
        loadToday();
    };

    const openVisit = async () => {
        if (!patient) { setError(t('ui.bemorni_tanlang')); return; }
        /* SHIFOKORSIZ: faqat tahlil va tekshiruv. Qabul ochilmaydi (navbat
           raqami ham yo'q) — bemor to'g'ridan-to'g'ri laboratoriyaga yoki
           diagnostikaga boradi va o'sha yerdagi ro'yxatda, to'lovi esa
           kassaning navbatida ko'rinadi. */
        if (!departmentId && hasExtras) {
            setSaving(true); setError('');
            try {
                const failed = await sendExtras(undefined, '');
                if (failed.length) { setError(failed.join('; ')); return; }
                addToast('success', t('route.sentNoVisit'));
                reset();
                setShowIntake(false);
                loadToday();
            } finally { setSaving(false); }
            return;
        }
        if (!departmentId) { setError(t('encounterform.bolimni_tanlang')); return; }

        /* SHIFOKORSIZ QABUL (audit B-21).

           Audit: «Shifokor "Belgilanmagan" bo'lsa ham qabul yaratiladi va
           "Bemor shifokor navbatiga qo'shildi" deb yoziladi. Bunday yozuv
           hech kimning "Mening navbatim" ida ko'rinmaydi» — ya'ni bemor
           navbatga tushdi deb o'ylaydi, lekin uni hech kim ko'rmaydi.

           DIAGNOSTIKADA shifokor shart emas: tekshiruvni laborant yoki
           texnik bajaradi va u navbat ro'yxatiga bog'lanmaydi. */
        if (!isDiagnosticDept && !doctorId) {
            setError(t('today.shifokorni_tanlang_aks_holda'));
            return;
        }
        setSaving(true); setError('');
        try {
            const doc = doctors.find(d => d.id === doctorId);
            const visit = await api.visits.create({
                patientId: patient.id,
                departmentId,
                doctorId: doctorId || undefined,
                doctorName: doc ? `${formatFullName(doc)}` : undefined,
                complaints: complaints || undefined,
                date: visitDate || today(),
                status: isPastVisit ? 'Completed' : 'Waiting',
                ...referrerFields(referrer),
            });
            rememberReferrer(referrer);

            // Konsultatsiya narxi darhol qabulga yoziladi — kassa shundan ko'radi
            if (serviceId) {
                try { await api.visits.addProcedure(visit.id, { serviceId: Number(serviceId) }); }
                catch (e) { console.error('Xizmat qo\'shilmadi', e); }
            }

            if (isPastVisit) { finishLateVisit(visit); return; }
            await finishVisit(visit, doc ? formatFullName(doc) : '', 'today.qabul_ochildi_navbat_x');
        } catch (e: any) {
            /* 409 — bugun shu bo'limda qabul allaqachon ochilgan. Bu XATO
               emas, holat: registratura ikki marta bosgan yoki bemor
               qaytib kelgan. Ilgari server tekshirmasdi va ikkinchi navbat
               raqami bilan ikkinchi konsultatsiya ochilardi — bemor ikki
               marta to'lardi (GAP-ANALYSIS, 1-sahna, 9-band).

               Jimgina biriktirib qo'ymaymiz ham: qarorni odam qabul qiladi. */
            if (e?.status === 409 && e?.data?.visitId) {
                setDuplicate({
                    visitId: e.data.visitId,
                    queueNumber: e.data.queueNumber ?? null,
                    status: e.data.status || '',
                });
            } else {
                setError(e.message || t('today.qabul_ochilmadi'));
            }
        } finally { setSaving(false); }
    };

    const openExisting = () => {
        if (!duplicate) return;
        const id = duplicate.visitId;
        setDuplicate(null);
        navigate(`/patients/${patient?.id}?visit=${id}`);
    };

    const forceNew = async () => {
        setDuplicate(null);
        setSaving(true); setError('');
        try {
            const doc = doctors.find(d => d.id === doctorId);
            const visit = await api.visits.create({
                patientId: patient!.id,
                departmentId,
                doctorId: doctorId || undefined,
                doctorName: doc ? `${formatFullName(doc)}` : undefined,
                complaints: complaints || undefined,
                date: visitDate || today(),
                status: isPastVisit ? 'Completed' : 'Waiting',
                force: true,
                ...referrerFields(referrer),
            });
            if (serviceId) {
                try { await api.visits.addProcedure(visit.id, { serviceId: Number(serviceId) }); }
                catch (err) { console.error("Xizmat qo'shilmadi", err); }
            }
            if (isPastVisit) { finishLateVisit(visit); return; }
            await finishVisit(visit, doc ? formatFullName(doc) : '', 'today.ikkinchi_qabul_ochildi_navbat');
        } catch (e: any) {
            setError(e.message || t('today.qabul_ochilmadi'));
        } finally { setSaving(false); }
    };


    const inputCls = 'w-full px-3 py-2 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500';
    const stepDone = 'bg-emerald-500 text-white';
    const stepNow = 'bg-primary-600 text-white';
    const stepIdle = 'bg-elevated text-muted';

    const step = !patient ? 1 : !departmentId ? 2 : 3;

    const errorBanner = error && (
        <div className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
            <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
            <button onClick={() => setError('')} aria-label={t('common.close')} className="ml-auto text-red-400 hover:text-red-600"><X className="w-4 h-4" /></button>
        </div>
    );

    /* ── SHIFOKOR BO'LIMLARI ─────────────────────────────────────────────
       Ilgari bular alohida ekran edi («Mening navbatim») va shifokor
       navbatni ko'rish uchun boshqa sahifaga o'tardi. Ega ham ko'radi:
       kichik klinikada u o'zi shifokor. */
    const hasDoctorSections = isDoctorView
        && (readyUnseen.length > 0 || stillWaiting.length > 0 || groups.done.length > 0);
    const readyBlock = readyUnseen.length > 0 && (
        <div className="bg-surface rounded-xl border border-purple-300 dark:border-purple-700 p-4">
            <h3 className="text-sm font-semibold text-ink flex items-center gap-2 mb-3">
                <BellRing className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                {t('today.resultsReady')}
                <span className="px-2 py-0.5 text-xs rounded-full bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
                    {readyUnseen.length}
                </span>
            </h3>
            <div className="space-y-2">
                {readyUnseen.map(r => (
                    <button key={r.visitId}
                        onClick={() => navigate(visitPath(r.patientId, r.visitId))}
                        className="w-full text-left flex items-center gap-3 p-2.5 rounded-lg border border-purple-200 dark:border-purple-800 bg-purple-50/60 dark:bg-purple-900/20 hover:border-purple-400 transition-colors">
                        <FlaskConical className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink truncate">{r.patientName}</p>
                            <p className="text-xs text-muted truncate">
                                {r.department || '—'}
                                {r.date && r.date !== today() ? ` · ${r.date}` : ''}
                            </p>
                        </div>
                        <span className="shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-purple-600 text-white">
                            {r.unseenCount} {t('today.newResult')}
                        </span>
                        <ArrowRight className="w-4 h-4 text-purple-300 shrink-0" />
                    </button>
                ))}
            </div>
        </div>
    );

    const awaitingBlock = stillWaiting.length > 0 && (
        <div className="bg-surface rounded-xl border border-line p-4">
            <h3 className="text-sm font-semibold text-ink flex items-center gap-2 mb-3">
                <CalendarClock className="w-4 h-4 text-amber-500" />
                {t('today.awaitingResults')}
                <span className="px-2 py-0.5 text-xs rounded-full bg-elevated text-muted">
                    {stillWaiting.length}
                </span>
            </h3>
            <div className="space-y-2">
                {stillWaiting.map(r => (
                    <button key={r.visitId}
                        onClick={() => navigate(visitPath(r.patientId, r.visitId))}
                        className="w-full text-left flex items-center gap-3 p-2.5 rounded-lg border border-line hover:border-primary-400 transition-colors">
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-ink truncate">{r.patientName}</p>
                            <p className="text-xs text-muted truncate">
                                {r.department || '—'}
                                {/* `0 ta kutilmoqda` hech narsa aytmaydi. Bunday
                                    qabul aslida OSILIB QOLGAN: natija ham
                                    kutilmayapti, ko'rilmagan natija ham yo'q. */}
                                {r.stillPending > 0
                                    ? ` · ${r.stillPending} ${t('today.pendingShort')}`
                                    : ` · ${t('today.stuck')}`}
                            </p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-faint shrink-0" />
                    </button>
                ))}
            </div>
        </div>
    );

    const finishedBlock = groups.done.length > 0 && (
        <div className="bg-surface rounded-xl border border-line p-4">
            <h3 className="text-sm font-semibold text-ink flex items-center gap-2 mb-3">
                <CheckCircle className="w-4 h-4 text-emerald-500" />
                {t('today.finished')}
                <span className="px-2 py-0.5 text-xs rounded-full bg-elevated text-muted">
                    {groups.done.length}
                </span>
            </h3>
            <div className="space-y-1.5">
                {groups.done.map(v => (
                    <button key={v.id} onClick={() => navigate(visitPath(v.patientId, v.id))}
                        className="w-full text-left flex items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-elevated">
                        <span className="text-xs tabular-nums text-faint w-6 shrink-0">{v.queueNumber ?? '—'}</span>
                        <span className="text-sm text-muted truncate flex-1">
                            {v.patient?.lastName} {v.patient?.firstName}
                        </span>
                        {/* YAKUNLANGAN, LEKIN TO'LANMAGAN — eng muhim
                            holat. Odam hali binoda; ertaga u
                            qarzdorlar ro'yxatiga tushadi va
                            qo'ng'iroq qilish kerak bo'ladi. */}
                        {canRegister && v.patientId && dueByPatient.has(v.patientId) && (
                            <span title={t('today.toPay')}
                                className="shrink-0 px-2 py-0.5 rounded-lg text-[11px] font-bold tabular-nums
                                           bg-amber-500/12 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                                {formatNumber(dueByPatient.get(v.patientId)!.due)}
                            </span>
                        )}
                        <span className="text-xs text-faint truncate">{v.department?.name || ''}</span>
                    </button>
                ))}
            </div>
        </div>
    );

    const doctorSections = isDoctorView && <>{readyBlock}{awaitingBlock}{finishedBlock}</>;

    /* STATSIONARDAGI BEMORLARIM — faqat shifokorga. Bugun ko'rilmaganlar
       tepada: obxod — kunning majburiy ishi. Qator Statsionar sahifasida
       aynan shu yotishni ochadi (`?admission=`); obxod o'sha yerda yoziladi. */
    const seenToday = (a: Admission) => (a.rounds || []).some(r => String(r.date).slice(0, 10) === today());
    const inpatientBlock = myInpatients.length > 0 && (
        <div className="bg-surface rounded-xl border border-line p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                    <BedDouble className="w-4 h-4 text-pink-500" />
                    {t('today.myInpatients')}
                    <span className="px-2 py-0.5 text-xs rounded-full bg-elevated text-muted">
                        {myInpatients.length}
                    </span>
                </h3>
                <span className="text-xs font-medium text-muted">
                    {fill(t('today.roundsDone'), myInpatients.filter(seenToday).length, myInpatients.length)}
                </span>
            </div>
            <div className="space-y-2">
                {[...myInpatients].sort((a, b) => Number(seenToday(a)) - Number(seenToday(b))).map(a => {
                    const seen = seenToday(a);
                    const day = Math.max(1, Math.ceil((Date.now() - new Date(a.admittedAt).getTime()) / 864e5));
                    const where = a.bed
                        ? [a.bed.ward?.name, a.bed.label].filter(Boolean).join(' · ')
                        : t('inpatient.koyka_biriktirilmagan_2');
                    return (
                        <button key={a.id} onClick={() => navigate(`/inpatient?admission=${a.id}`)}
                            className="w-full text-left flex items-center gap-3 p-2.5 rounded-lg border border-line hover:border-primary-400 transition-colors">
                            <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-ink truncate">{a.patientName}</p>
                                <p className="text-xs text-muted truncate">{where} · {fill(t('today.dayN'), day)}</p>
                            </div>
                            <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${seen
                                ? 'bg-elevated text-muted'
                                : 'bg-amber-500/12 text-amber-700 dark:text-amber-400 border border-amber-500/25'}`}>
                                {seen ? t('today.seenToday') : t('today.notSeenToday')}
                            </span>
                            <ArrowRight className="w-4 h-4 text-faint shrink-0" />
                        </button>
                    );
                })}
            </div>
        </div>
    );
    const hasResultBlocks = readyUnseen.length > 0 || stillWaiting.length > 0;
    const hasPatientBlocks = myInpatients.length > 0 || groups.done.length > 0;

    return (
        <>
        <div className="space-y-5">
            {/* ── SARLAVHA ─────────────────────────────────────────────────
                Nom hamma rol uchun bitta — menyudagi bilan bir xil
                (`utils/navigation.ts`). Pul sarlavhaning yonida, sokin
                qatorda: plitka emas, chunki bu raqamning ishi Kassada. */}
            {/* To'rt tugma bilan 1366 px da bir qatorga sig'maydi: tugmalar ikkinchi
                qatorga o'tadi, pul qatori esa kesilmaydi. Keng ekranda — bir qator. */}
            <div className="flex flex-wrap 2xl:flex-nowrap items-center gap-x-3 gap-y-2">
                {/* Telefonda nom yuqori qatorda turadi — bu yerda takrorlanmaydi */}
                <h1 className="hidden lg:block text-xl font-bold text-ink shrink-0">{t('nav.today')}</h1>
                {/* Sana loyihaning O'Z formatlagichidan. `toLocaleDateString('uz-UZ')`
                    Chrome da «M09 6, Sun» beradi — `uz` lokali to'liq emas. Xuddi
                    shu sabab bilan raqamlar ham `formatNumber` orqali chiqadi. */}
                <span className="text-sm text-muted shrink-0">
                    {formatDateLong(new Date(), language === 'ru' ? 'ru' : 'uz')}
                </span>
                {/* KUNNING PULI — bitta qator. Egaga bugun kassaga tushgani,
                    pul oladiganlarning hammasiga — kim to'lashi kerakligi.
                    Bosilganda kassaga olib boradi: o'sha odamlar u yerda
                    «To'lov kutmoqda» guruhida turadi. */}
                {canRegister && (ownerCash != null || dueTotal.people > 0) && (
                    <button type="button" onClick={() => navigate('/finance')}
                        className="min-w-0 basis-full sm:basis-auto inline-flex items-start sm:items-center gap-2 text-left text-sm text-muted hover:text-ink transition-colors">
                        <Wallet className="w-4 h-4 text-faint shrink-0 mt-0.5 sm:mt-0" />
                        <span className="sm:truncate">
                            {ownerCash != null && (
                                <>{t('ownerhome.bugun_kassaga')} <b className="font-bold text-ink tabular-nums">{formatNumber(ownerCash)}</b> {t('ui.som')}</>
                            )}
                            {ownerCash != null && dueTotal.people > 0 && ' · '}
                            {dueTotal.people > 0 && (
                                <>{t('today.toPay')}: <b className="font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                                    {dueTotal.people} {t('patients.badges.patientsCount')} · {formatNumber(dueTotal.sum)}
                                </b></>
                            )}
                        </span>
                    </button>
                )}
                {/* Telefonda: ikki katta tugma yonma-yon, butun kenglikda. Ilgari
                    «Yangi qabul» ekrandan chiqib, yarmi kesilib turardi. Tablo —
                    zaldagi televizor uchun, telefonda kerak emas. */}
                <div className="w-full sm:w-auto sm:ml-auto shrink-0 grid grid-cols-2 sm:flex items-center gap-2">
                    {canRegister && (
                        <button onClick={() => navigate('/board')}
                            className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border border-line text-muted hover:border-primary-400">
                            <Tv className="w-4 h-4" /> {t('today.board')}
                        </button>
                    )}
                    {/* YANGI QABUL — bitta tugma, bitta oyna. Ilgari mastero
                        sahifaning yarmini doim egallab turardi va xarita bilan
                        yonma-yon navbat ro'yxatini ham takrorlardi. F2 ham,
                        skaner ham shu oynani ochadi. */}
                    {/* Telefonda pastki qatorda, butun kenglikda */}
                    {canAddPatient && (
                        <button type="button" onClick={() => setNewPatientMode('quick')}
                            className="order-last sm:order-none col-span-2 sm:col-span-1 flex items-center justify-center gap-2 px-4 h-11 sm:h-auto sm:py-2 rounded-lg text-sm font-semibold border border-line text-ink hover:border-primary-400">
                            <UserPlus className="w-4 h-4" /> {t('patients.buttons.add')}
                        </button>
                    )}
                    {canRegister && (
                        <button type="button" onClick={() => setShowPayment(true)}
                            className="flex items-center justify-center gap-2 px-4 h-11 sm:h-auto sm:py-2 rounded-lg text-sm font-semibold border border-line text-ink hover:border-primary-400">
                            <Wallet className="w-4 h-4" /> {t('payment.title')}
                        </button>
                    )}
                    {canRegister && (
                        <button type="button" onClick={openIntake} title="F2"
                            className="flex items-center justify-center gap-2 px-4 h-11 sm:h-auto sm:py-2 rounded-lg text-sm font-semibold bg-primary-600 text-white hover:bg-primary-700">
                            <Plus className="w-4 h-4" /> {t('today.newVisit')}
                        </button>
                    )}
                </div>
            </div>

            {/* Oxirgi talon — oyna yopilgandan keyin ham ko'rinib turadi */}
            {canRegister && lastTicket && (
                <div className="bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-xl p-4 flex flex-wrap items-center gap-4">
                    <CheckCircle className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                    <div>
                        <p className="font-medium text-ink">
                            {t('today.navbat')}{lastTicket.queueNumber} — {lastTicket.patient?.lastName} {lastTicket.patient?.firstName}
                        </p>
                        <p className="text-xs text-muted">{t('reception.queued')}</p>
                    </div>
                    <button onClick={() => printTicket(lastTicket)}
                        className="ml-auto flex items-center gap-2 px-4 py-2 bg-surface border border-line rounded-lg text-sm font-medium hover:bg-elevated">
                        <Printer className="w-4 h-4" /> {t('today.talon_chiqarish')}
                    </button>
                    <button onClick={() => setLastTicket(null)} aria-label={t('common.close')}
                        className="p-2 text-faint hover:text-muted rounded-lg">
                        <X className="w-4 h-4" />
                    </button>
                </div>
            )}

            {/* Xaritadagi «Keldi» xatosi sahifada ko'rinadi; oyna ochiq bo'lsa — uning ichida */}
            {!showIntake && errorBanner}

        {/* ── BUGUN KLINIKADA — jonli xarita ─────────────────────────────
            Yo'l (bugunga yozilganlar), kutish zali va kabinetlar bitta
            ko'rinishda. Registrator, ega va hamshiraga — butun klinika;
            shifokorga — faqat o'z qatori (pastda, «Mening kabinetim»).

            HAMSHIRA KO'RADI, BOSHQARMAYDI. «Keldi», «Chaqirish», «Kirdi» unga
            berilmaydi: bu amallar serverda ham unga yopiq
            (`backend/permissions.ts`). Ilgari u navbatni ro'yxat ko'rinishida
            ko'rardi va tugmalari bosilganda 403 qaytardi.

            Ma'lumot shu ekranniki (`todayVisits`, `todayAppts`) — xarita
            o'zi hech narsa yuklamaydi.

            NAVBAT RO'YXATI YO'Q. Ilgari xaritaning yonida o'sha bemorlar
            ro'yxat bo'lib ham turardi — «Chaqirish» va «Ochish» ikki joyda
            edi. Registrator va ega uchun navbat endi faqat xaritada;
            ro'yxatdagi qarz belgisi ham xaritaga ko'chdi (`dueOf`). */}
        {seesClinic && (
            <ClinicMap
                visits={todayVisits}
                appointments={todayAppts}
                doctors={doctors}
                departments={departments}
                services={services}
                /* Yig'ish faqat egaga: unda xaritaning ostida o'z ro'yxatlari
                   bor. Registratorda sahifa — shu xaritaning o'zi; yig'ilsa
                   (ayniqsa eski tartibdan eslab qolingan holat bilan) navbat
                   butunlay ko'rinmay qolardi. */
                collapsible={isOwner}
                dueOf={canRegister ? (id) => dueByPatient.get(id)?.due || 0 : undefined}
                onPatientClick={(id) => navigate(`/patients/${id}`)}
                onOpenVisit={(v) => navigate(visitPath(v.patientId, v.id))}
                onArrived={canRegister ? markArrived : undefined}
                onNoShow={canRegister ? markNoShow : undefined}
                onCall={canRegister ? callVisit : undefined}
                onPrintTicket={canRegister ? printTicket : undefined}
                onEnter={canRegister ? enterVisit : undefined}
                onUndoEnter={canRegister ? undoEnter : undefined}
                onSeeAll={canRegister ? () => navigate('/calendar') : undefined}
                footer={zones && <TodayZones zones={zones} showLab={showLabZone} showInpatient={showInpatientZone} />}
            />
        )}

        {/* ── MENING KABINETIM — shifokorning o'z yo'lagi ────────────────
            O'sha xarita, lekin bitta qator: o'z yozuvlari (yo'l), o'z
            navbati (kutish zali) va kabineti. Ilgari bular ikki ro'yxat edi:
            «Bugunga yozilganlar» (unda BUTUN klinikaning yozuvlari chiqardi)
            va «Mening navbatim».

            Shifokorning amali registratornikidan farq qiladi: u bemorni
            kabinetga «kiritmaydi», qabulni BOSHLAYDI — holat «Qabulda» ga
            o'tadi va karta ochiladi (`openVisitCard`). Ismni bosish esa
            faqat kartani ochadi — qabul o'zidan boshlanmaydi, kartada
            «Qabulni boshlash» tugmasi turadi (2026-11-21).
            Pul va «Kelmadi» bu yerda yo'q: registratorning ishi. */}
        {isDoctor && (
            <ClinicMap
                title={me ? t('today.myCabinet') : undefined}
                pinDoctorId={me?.id}
                visits={myVisits}
                appointments={myAppts}
                doctors={me ? [me] : doctors}
                departments={departments}
                services={services}
                onPatientClick={(id) => navigate(`/patients/${id}`)}
                onOpenVisit={(v) => navigate(visitPath(v.patientId, v.id))}
                onArrived={markArrived}
                onCall={callVisit}
                onEnter={openVisitCard}
                enterLabel={t('flow.startVisit')}
                onUndoEnter={undoEnter}
                onSeeAll={() => navigate('/calendar')}
                /* Telefondagi ro'yxat izohlari: allergiya, natija tayyor, yangi bemor */
                hintsOf={(v) => {
                    const p: any = v.patient || {};
                    const allergy = (Array.isArray(p.allergies) ? p.allergies : [])
                        .map((a: any) => a?.substance).filter(Boolean).join(', ');
                    const visitsSoFar = p._count?.visits;
                    return {
                        allergy: allergy || undefined,
                        resultReady: readyUnseen.some((r: any) => r.visitId === v.id),
                        isNew: typeof visitsSoFar === 'number' && visitsSoFar <= 1,
                    };
                }}
            />
        )}

        {/* QAYTA KO'RIKKA CHAQIRISH — shifokor belgilagan bemorlar. Bo'sh
            bo'lsa blok chiqmaydi (`components/FollowUpList`). */}
        {canRegister && (
            <FollowUpList onOpenPatient={(id, book) => navigate(`/patients/${id}${book ? '?book=1' : ''}`)} />
        )}

        {/* SHIKOYAT VA FIKRLAR — ega va ruxsat berilgan xodim. Bo'sh bo'lsa
            blok chiqmaydi (`components/ComplaintList`). */}
        {(isOwner || permsFor(userRole, currentClinic).flag('patients', 'complaints')) && (
            <ComplaintList onOpenPatient={(id) => navigate(`/patients/${id}`)} />
        )}

        {canRegister ? (
            /* EGANING QISMI — xaritaning ostida, yonma-yon: chapda «Bugun hal
               qilinsin», o'ngda natijalar (kichik klinikada ega o'zi shifokor).
               «Hal qilinsin» birinchi: u eganing savoli, natijalar ro'yxati esa
               uzun bo'lib, uni sahifaning tubiga surib yuborardi.

               Registratorda xaritadan keyin hech narsa yo'q: ro'yxatdagi
               bandlarning yarmi (vedomost, oylik, xarajat) unga yopiq —
               server ham 403 qaytaradi. */
            isOwner && (attention || hasDoctorSections) && (
                <div className={`grid grid-cols-1 gap-4 items-start ${attention && hasDoctorSections ? 'xl:grid-cols-2' : ''}`}>
                    {attention && <AttentionList items={attention} />}
                    {hasDoctorSections && <div className="space-y-4 min-w-0">{doctorSections}</div>}
                </div>
            )
        ) : isDoctor ? (
            /* SHIFOKORNING QISMI — kabinet ostida, yonma-yon: chapda natijalar
               (tayyor va kutilayotgan), o'ngda statsionardagi bemorlari va
               bugun yakunlangan qabullar. */
            (hasResultBlocks || hasPatientBlocks) && (
                <div className={`grid grid-cols-1 gap-4 items-start ${hasResultBlocks && hasPatientBlocks ? 'xl:grid-cols-2' : ''}`}>
                    {hasResultBlocks && <div className="space-y-4 min-w-0">{readyBlock}{awaitingBlock}</div>}
                    {hasPatientBlocks && <div className="space-y-4 min-w-0">{inpatientBlock}{finishedBlock}</div>}
                </div>
            )
        ) : (
            /* HAMSHIRA — xaritadan keyin natijalar (o'qish uchun). Uning o'z
               ishi — Statsionarda; zonadagi sonlar o'sha yerga olib boradi. */
            hasDoctorSections && <div className="space-y-4">{doctorSections}</div>
        )}
        </div>

        {/* ── «YANGI QABUL» OYNASI — faqat registrator va ega ────────────────
            Uch qadam: bemor → bo'lim va shifokor → qabulni ochish. Mantiq
            o'zgarmadi, faqat joyi: sahifaning doimiy qismi emas, oyna —
            ilovaning umumiy `Modal` i, yangi bemor formasi bilan bir xil. */}
        {canRegister && (
            <Modal isOpen={showIntake} onClose={closeIntake} title={t('today.newVisit')} className="max-w-3xl">
                <div className="space-y-4">
                    <div className="hidden sm:flex items-center gap-2 text-sm">
                        {[['1', t('ui.bemor')], ['2', t('ui.bolim_2')], ['3', t('nav.visit')]].map(([n, label], i) => {
                            const idx = i + 1;
                            const cls = step > idx ? stepDone : step === idx ? stepNow : stepIdle;
                            return (
                                <React.Fragment key={n}>
                                    <span className={`w-6 h-6 rounded-full grid place-items-center text-xs font-bold ${cls}`}>
                                        {step > idx ? <CheckCircle className="w-3.5 h-3.5" /> : n}
                                    </span>
                                    <span className={step >= idx ? 'text-ink font-medium' : 'text-faint'}>{label}</span>
                                    {idx < 3 && <ArrowRight className="w-4 h-4 text-faint mx-1" />}
                                </React.Fragment>
                            );
                        })}
                    </div>

                    {errorBanner}

                    {/* 1. Bemor */}
                    <div className="bg-surface rounded-xl border border-line p-4">
                        <h3 className="text-sm font-semibold text-ink mb-3">{t('today.1_bemor')}</h3>

                        {patient ? (
                            <div className="flex items-center gap-3 p-3 bg-primary-50 dark:bg-primary-900/20 border border-primary-200 dark:border-primary-800 rounded-lg">
                                <div className="w-10 h-10 rounded-full bg-primary-600 text-white grid place-items-center font-bold text-sm">
                                    {patient.firstName[0]}{patient.lastName[0]}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium text-ink truncate">{formatFullName(patient)}</p>
                                    <p className="text-xs text-muted flex items-center gap-1">
                                        <Phone className="w-3 h-3" /> {showPhone(patient.phone)}
                                    </p>
                                </div>
                                <button onClick={() => { setPatient(null); setSearch(''); }}
                                    className="text-sm text-muted hover:text-muted">
                                    {t('common.change')}
                                </button>
                            </div>
                        ) : (
                            <>
                                <div className="relative">
                                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                                    <input ref={searchRef} autoFocus value={search}
                                        onChange={e => setSearch(e.target.value)}
                                        onKeyDown={e => {
                                            /* Enter: yagona natija bo'lsa uni tanlaydi. Ro'yxatdan
                                               sichqon bilan tanlash o'rniga — bir tugma. */
                                            if (e.key === 'Enter' && found.length === 1) {
                                                e.preventDefault();
                                                setPatient(found[0]);
                                            }
                                        }}
                                        placeholder={t('reception.searchPh')} className={`${inputCls} pl-9`} />
                                </div>

                                {found.length > 0 && (
                                    <div className="mt-2 border border-line rounded-lg divide-y divide-line max-h-56 overflow-y-auto">
                                        {found.map(p => (
                                            <button key={p.id} onClick={() => setPatient(p)}
                                                className="w-full text-left p-3 hover:bg-elevated flex items-center gap-3">
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-sm font-medium text-ink truncate">{formatFullName(p)}</p>
                                                    <p className="text-xs text-muted">{showPhone(p.phone)}</p>
                                                </div>
                                                <ArrowRight className="w-4 h-4 text-faint" />
                                            </button>
                                        ))}
                                    </div>
                                )}

                                {search.trim().length >= 2 && searching && (
                                    <p className="mt-2 text-sm text-faint">{t('reception.searching')}</p>
                                )}
                                {searchError && (
                                    <p className="mt-2 text-sm text-red-600 dark:text-red-400">{searchError}</p>
                                )}
                                {search.trim().length >= 2 && !searching && !searchError && found.length === 0 && (
                                    <p className="mt-2 text-sm text-muted">{t('reception.notFound')}</p>
                                )}

                                <button onClick={() => setNewPatientMode('intake')}
                                    className="mt-3 flex items-center gap-2 text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline">
                                    <UserPlus className="w-4 h-4" /> {t('today.yangi_bemor_qoshish')}
                                </button>
                            </>
                        )}
                    </div>

                    {/* 2. Bo'lim va shifokor */}
                    <div className={`bg-surface rounded-xl border border-line p-4 ${!patient ? 'opacity-50 pointer-events-none' : ''}`}>
                        <h3 className="text-sm font-semibold text-ink mb-3">{t('today.2_bolim_va_shifokor')}</h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {/* Yorliqlar `htmlFor` orqali maydonga ulanadi: ekran
                                o'quvchi dasturda maydon nomsiz o'qilmasin va
                                yorliqni bosganda fokus maydonga tushsin. */}
                            <div>
                                <label htmlFor="rc-dept" className="block text-xs font-medium text-muted mb-1.5">{t('reception.department')}</label>
                                <select id="rc-dept" ref={deptRef} value={departmentId} onChange={e => setDepartmentId(e.target.value)} className={inputCls}>
                                    <option value="">{t('reception.choose')}</option>
                                    {clinicalDepts.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                </select>
                                {/* Ro'yxatda hamma bo'lim yo'q — buni AYTIB qo'yamiz.
                                    Ilgari laboratoriya yoki dorixona bo'limini
                                    yaratgan odam uni bu yerda topolmay, dastur
                                    buzuq deb o'ylardi (audit XC-05). */}
                                {hiddenDepts.length > 0 && (
                                    <p className="mt-1 text-[11px] text-faint">
                                        {hiddenDepts.map(d => d.name).join(', ')} — {t('today.bu_yerda_yoq_ular')}
                                    </p>
                                )}
                            </div>
                            <div>
                                <label htmlFor="rc-doctor" className="block text-xs font-medium text-muted mb-1.5">
                                    {t('ui.shifokor_2')}{isDiagnosticDept ? '' : ' *'}
                                    {deptDoctors.length === 0 && departmentId ? t('today.bolimda_shifokor_yoq') : ''}
                                </label>
                                {isPhone && departmentId && deptDoctors.length > 0 ? (
                                    <div id="rc-doctor" role="radiogroup" aria-label={t('ui.shifokor_2')} className="grid gap-1.5">
                                        {[
                                            ...(isDiagnosticDept ? [{ id: '', name: t('reception.unassigned') }] : []),
                                            ...deptDoctors.map(d => ({ id: d.id, name: formatFullName(d) })),
                                        ].map(d => {
                                            const on = doctorId === d.id;
                                            const waiting = d.id ? waitingByDoctor.get(d.id) || 0 : 0;
                                            return (
                                                <button key={d.id || 'none'} type="button" role="radio" aria-checked={on}
                                                    onClick={() => setDoctorId(d.id)}
                                                    className={`flex items-center gap-2 h-12 px-3 rounded-lg border text-left text-sm font-semibold transition-colors ${on
                                                        ? 'border-primary-600 bg-primary-600 text-white'
                                                        : 'border-line bg-surface text-ink'}`}>
                                                    <span className="min-w-0 flex-1 truncate">{d.name}</span>
                                                    {d.id && (
                                                        <span className={`shrink-0 text-xs font-medium ${on ? 'text-white/85' : waiting ? 'text-amber-600 dark:text-amber-400' : 'text-faint'}`}>
                                                            {waiting} {t('flow.legend.waiting')}
                                                        </span>
                                                    )}
                                                    {on && <CheckCircle className="w-4 h-4 shrink-0" />}
                                                </button>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <select id="rc-doctor" value={doctorId} onChange={e => setDoctorId(e.target.value)}
                                        disabled={!departmentId} className={inputCls}>
                                        <option value="">
                                            {!departmentId ? t('visit.pickDept')
                                                : isDiagnosticDept ? t('reception.unassigned') : t('today.shifokorni_tanlang_2')}
                                        </option>
                                        {deptDoctors.map(d => <option key={d.id} value={d.id}>{formatFullName(d)}</option>)}
                                    </select>
                                )}
                            </div>
                            <div>
                                <label htmlFor="rc-service" className="block text-xs font-medium text-muted mb-1.5">{t('today.xizmat_qabul_turi')}</label>
                                <select id="rc-service" value={serviceId} onChange={e => setServiceId(e.target.value ? Number(e.target.value) : '')}
                                    disabled={!departmentId} className={inputCls}>
                                    <option value="">{departmentId ? t('today.noService') : t('visit.pickDept')}</option>
                                    {deptServices.map(s => <option key={s.id} value={s.id}>{s.name} — {fmt(s.price)}</option>)}
                                </select>
                                {departmentId && deptServices.length === 0 && (
                                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                                        {t('today.bu_bolimga_xizmat_biriktirilmagan')}
                                    </p>
                                )}
                            </div>
                            {isPhone && !moreFields && !complaints && !referrer ? (
                                <button type="button" onClick={() => setMoreFields(true)} aria-expanded={false}
                                    className="flex items-center justify-between h-11 px-3 rounded-lg border border-dashed border-line text-sm font-medium text-muted">
                                    <span className="truncate">+ {t('today.moreFields')}</span>
                                    <ChevronDown className="w-4 h-4 shrink-0" />
                                </button>
                            ) : (
                                <>
                                    <div>
                                        <label htmlFor="rc-complaints" className="block text-xs font-medium text-muted mb-1.5">{t('today.shikoyat_ixtiyoriy')}</label>
                                        <input id="rc-complaints" value={complaints} onChange={e => setComplaints(e.target.value)} className={inputCls} placeholder={t('reception.complaintsPh')} />
                                    </div>
                                    <div className="sm:col-span-2">
                                        <ReferrerField value={referrer} onChange={setReferrer} className={inputCls}
                                            labelClassName="block text-xs font-medium text-muted mb-1.5" />
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    {/* 3. Tahlil va tekshiruvlar — ixtiyoriy. Tanlangani marshrutga
                        bekat bo'lib tushadi; shifokorsiz ham yozsa bo'ladi. */}
                    {!isPastVisit && (labTests.length > 0 || diagServices.length > 0) && (
                        <div className={`bg-surface rounded-xl border border-line p-4 ${!patient ? 'opacity-50 pointer-events-none' : ''}`}>
                            <h3 className="text-sm font-semibold text-ink">{t('route.extrasTitle')}</h3>
                            <p className="mt-0.5 mb-3 text-xs text-muted">{t('route.extrasHint')}</p>
                            {([
                                [t('route.lab'), labTests.map(x => ({ id: x.id as string | number, name: x.name, price: x.price, on: labPick.includes(x.id) })),
                                    (id: string | number) => setLabPick(p => p.includes(id as string) ? p.filter(v => v !== id) : [...p, id as string])],
                                [t('route.studies'), diagServices.map(x => ({ id: x.id as string | number, name: x.name, price: x.price, on: studyPick.includes(x.id!) })),
                                    (id: string | number) => setStudyPick(p => p.includes(id as number) ? p.filter(v => v !== id) : [...p, id as number])],
                            ] as const).map(([label, items, toggle]) => items.length > 0 && (
                                <div key={label} role="group" aria-label={label} className="mt-2 first:mt-0">
                                    <p className="text-[11px] font-bold uppercase tracking-wider text-faint mb-1.5">{label}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {items.map(x => (
                                            <button key={x.id} type="button" onClick={() => toggle(x.id)} aria-pressed={x.on}
                                                className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-xs font-semibold transition-colors ${x.on
                                                    ? 'border-primary-600 bg-primary-600 text-white'
                                                    : 'border-line bg-surface text-ink hover:border-primary-300 dark:hover:border-primary-700'}`}>
                                                {x.name}
                                                <span className={`tabular-nums ${x.on ? 'text-white/80' : 'text-faint'}`}>{fmt(x.price)}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* TAYINLOVLAR — RAQAMLANMAGAN RO'YXAT.

                        Ilgari bu `<ol>` edi va har qator oldida 1, 2, 3 degan
                        doira turardi: ekran bemorga qaysi tartibda yurishni
                        aytardi. Tartibni esa kod o'ylab topgandi.

                        Endi `<ul>` — to'plam, ketma-ketlik emas. */}
                    {assignedPlan.length > 1 && (
                        <ul aria-label={t('ticket.assigned')} className="bg-surface rounded-xl border border-line p-4 flex flex-col gap-2">
                            <li className="text-sm font-semibold text-ink">{fill(t('ticket.assignedCount'), assignedPlan.length)}</li>
                            {assignedPlan.map((st) => (
                                <li key={st.key} className="flex items-center gap-3">
                                    <span aria-hidden="true" className="shrink-0 w-2 h-2 rounded-full bg-primary-400 dark:bg-primary-500" />
                                    <span className="min-w-0 flex-1 leading-snug">
                                        <span className="block text-sm font-bold text-ink truncate">{st.place}</span>
                                        <span className="block text-xs text-muted truncate">{st.services}</span>
                                    </span>
                                    <span className="shrink-0 text-sm font-bold text-ink tabular-nums">{fmt(st.sum)}</span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {/* 4. Qabulni ochish */}
                    <div className="bg-surface rounded-xl border border-line p-4 flex flex-wrap items-center gap-4">
                        <div>
                            <p className="text-sm text-muted">{t('reception.toPay')}</p>
                            <p className="text-2xl font-bold text-ink tabular-nums">
                                {fmt(assignedTotal)} <span className="text-base font-normal">{t('ui.som')}</span>
                            </p>
                        </div>
                        {/* NIMA YETISHMAYOTGANI aytiladi. Ilgari tugma jimgina
                            o'chiq turardi va registrator uchun u shunchaki
                            «ishlamayapti» bo'lib ko'rinardi (audit XC-09). */}
                        {/* O'TGAN SANA — kichik havola; bosilsa sana maydoni chiqadi */}
                        <div className="min-w-0">
                            {!pickDate ? (
                                <button type="button" data-testid="visit-date-toggle" onClick={() => setPickDate(true)}
                                    className="text-xs font-semibold text-primary-700 dark:text-primary-300 hover:underline">
                                    {t('late.pick')}
                                </button>
                            ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                    <label htmlFor="rc-visit-date" className="text-xs font-medium text-muted">{t('late.date')}</label>
                                    <input id="rc-visit-date" type="date" data-testid="visit-date"
                                        value={visitDate || today()} max={today()} min={isOwner ? undefined : minLateDate}
                                        onChange={e => {
                                            const v = e.target.value;
                                            setVisitDate(!v || v >= today() ? '' : v);
                                            setLabPick([]); setStudyPick([]);
                                        }}
                                        className="h-9 px-2 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500" />
                                    <button type="button" onClick={() => { setVisitDate(''); setPickDate(false); }}
                                        className="text-xs font-semibold text-muted hover:text-ink hover:underline">
                                        {t('late.today')}
                                    </button>
                                </div>
                            )}
                            {isPastVisit && (
                                <p data-testid="visit-date-note" className="mt-1 text-xs text-amber-700 dark:text-amber-400 max-w-[22rem]">
                                    {t('late.note')}
                                </p>
                            )}
                        </div>
                        <div className="ml-auto flex items-center gap-3">
                            {blockingReason && (
                                <p className="text-xs text-amber-600 dark:text-amber-400 max-w-[16rem] text-right">{blockingReason}</p>
                            )}
                            <button aria-label={!departmentId && hasExtras ? t('route.sendOnly') : t('today.qabulni_ochish')} onClick={openVisit} disabled={!!blockingReason || saving}
                                className="flex items-center gap-2 px-6 py-3 bg-primary-600 text-white rounded-lg font-medium hover:bg-primary-700 disabled:opacity-50 disabled:cursor-not-allowed">
                                {saving ? t('today.opening') : !departmentId && hasExtras ? t('route.sendOnly')
                                    : isPastVisit ? `${t('today.qabulni_ochish')} — ${formatDateShort(visitDate, language === 'ru' ? 'ru' : 'uz')}` : t('today.qabulni_ochish')} <ArrowRight className="w-4 h-4" />
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
        )}

        {canRegister && (
            <ServicePaymentModal
                isOpen={showPayment}
                onClose={() => setShowPayment(false)}
                patient={null}
                services={services}
                receivedByName={currentUserName}
                clinic={currentClinic}
                addToast={addToast}
                onPatientCreated={onPatientAdded}
                discountLimit={permsFor(userRole, currentClinic).limit('money', 'discount')}
                onDone={() => { loadDue(); loadOwner(); }}
            />
        )}

        {/* Yangi bemor — YAGONA forma (`PatientFormModal`).

            Ilgari bu yerda o'zining qisqa formasi turardi: tekshiruv
            yo'q, JSHSHIR yo'q, karta raqami yo'q va takror bemor
            haqidagi savol ham yo'q edi. Registratura kunning eng
            shoshilinch nuqtasi — aynan shu yerdan bazaga
            «abcdefg!!!» telefonli va ikkinchi nusxa kartalar
            tushardi.

            Avval faqat familiya, ism va telefon ko'rinadi; qolgani
            tugma bilan ochiladi. «Yangi qabul» ichidan ochilganda
            qidiruvga yozilgan ism yoki raqam o'zi tushadi. */}
        <PatientFormModal
            isOpen={showNewPatient}
            onClose={() => setNewPatientMode(null)}
            onCreate={onCreatePatient}
            doctors={doctors}
            userRole={userRole}
            doctorId={myDoctorId}
            initial={newPatientMode === 'intake' ? draftFromSearch(search) : undefined}
            onSaved={(p, kind) => {
                onPatientAdded(p);
                const mode = newPatientMode;
                setNewPatientMode(null);
                if (mode === 'quick') {
                    /* Takror ro'yxatidan MAVJUD karta tanlandi — odam aynan
                       shuni qidirayotgan edi, kartasi ochiladi. Yangisi —
                       faqat xabar: registrator shu ekranda qoladi. */
                    if (kind === 'existing') navigate(`/patients/${p.id}`);
                    else addToast('success', fill(t('reception.patientSaved'), formatFullName(p)));
                    return;
                }
                /* Takrordan mavjud bemor tanlansa ham shu yerga
                   tushadi — qabul o'sha bemorga ochiladi. */
                setPatient(p);
            }}
        />
        {/* ── Takroriy qabul ────────────────────────────────────────────
            Ilgari server tekshirmasdi: registratura ikki marta bosса,
            o'sha bemorga o'sha bo'limda ikkinchi navbat raqami va ikkinchi
            konsultatsiya ochilardi — bemor ikki marta to'lardi.

            Qaror odamda: mavjudini ochish yoki ataylab yangisini yaratish
            (ertalab va kechqurun alohida murojaat bo'lishi mumkin). */}
        {duplicate && (
            <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setDuplicate(null)}>
                <div className="bg-surface rounded-xl w-full max-w-md p-5" onClick={e => e.stopPropagation()}>
                    <div className="flex items-start gap-3 mb-4">
                        <AlertCircle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                        <div>
                            <h3 className="font-semibold text-ink">
                                {t('today.bu_bemorga_bugun_qabul')}
                            </h3>
                            <p className="text-sm text-muted mt-1">
                                {t('today.shu_bolimda_navbat')}{duplicate.queueNumber ?? '—'}
                                {duplicate.status ? fill(t('today.holati_x'), duplicate.status) : ''}.
                            </p>
                        </div>
                    </div>

                    <p className="text-xs text-muted mb-4">
                        {t('today.yangi_qabul_ochilsa_konsultatsiya')}
                    </p>

                    <div className="flex flex-col sm:flex-row gap-2">
                        <button onClick={openExisting}
                            className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700">
                            {t('today.mavjud_qabulni_ochish')}
                        </button>
                        <button onClick={forceNew} disabled={saving}
                            className="flex-1 px-4 py-2 border border-amber-400 text-amber-700 dark:text-amber-300 rounded-lg text-sm font-medium hover:bg-amber-50 dark:hover:bg-amber-900/20 disabled:opacity-50">
                            {t('today.baribir_yangisini_ochish')}
                        </button>
                    </div>
                    <button onClick={() => setDuplicate(null)}
                        className="w-full mt-2 px-4 py-2 text-sm text-muted hover:bg-elevated rounded-lg">
                        {t('common.cancel')}
                    </button>
                </div>
            </div>
        )}
        </>
    );
};
