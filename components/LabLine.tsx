import React, { useEffect, useMemo, useState } from 'react';
import { Check, Barcode, Volume2 } from 'lucide-react';
import { LabOrder, LabTest } from '../types';
import { useLanguage, fill } from '../context/LanguageContext';
import { initialsOf } from '../utils/flow';
import { formatNumber } from '../utils/format';

/* ─────────────────────────────────────────────────────────────────────────────
   LABORATORIYA LINIYASI: proba olish → ishlanmoqda → tayyor.

   Sahifa ilgari yo'llanmalarning bitta ro'yxati edi — holati nishon bilan,
   eng yangisi tepada. Laborantning uchta savoli esa o'sha ro'yxatda
   aralashib turardi: «kimdan proba olaman?», «qaysi natijani kiritaman?»,
   «bugun nima tayyor bo'ldi?». Javobni topish uchun holat filtrini uch marta
   almashtirish kerak edi.

   Endi yo'llanma liniya bo'ylab chapdan o'ngga yuradi — «Bugun» xaritasidagi
   laboratoriya zonasining o'zi, faqat to'liq:

     1. Proba olish  — odamlar: proba hali olinmagan. «Olindi» — shu yerda.
     2. Ishlanmoqda  — probasi olingan odamlar, har birida «Natija kiritish».
        Ilgari bu yerda probirkalar turardi va ostida «24 soat qoldi» yozuvi:
        klinika uni «24 soat kutish kerak, natija kiritib bo'lmaydi» deb
        tushundi, probirka bosilishini esa hech kim bilmadi (2026-12-21).
        Kutish YO'Q — natija proba olinishi bilan kiritiladi. Muddat faqat
        o'tib ketganda ko'rinadi: «kechikdi».
     3. Tayyor       — bugun chiqqan natijalar; shifokor hali ko'rmagani
        sariq bilan.

   Natija kiritish oynasi va jurnal (qidiruv, eski yo'llanmalar) sahifaning
   o'zida qoladi — bu komponent faqat liniyani chizadi.
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    orders: LabOrder[];
    tests: LabTest[];
    busy?: boolean;
    onCollect: (order: LabOrder) => void;
    /** Probirka yorlig'i (shtrix-kod). Berilmasa — tugma chiqmaydi. */
    onLabel?: (order: LabOrder) => void;
    /** Klinika natijani tasdiqlashni yoqqan — «Tayyor» da tasdiq kutayotgani belgilanadi */
    verifyRequired?: boolean;
    /** Natijalar oynasi — kiritish ham, ko'rish va chop etish ham shu */
    onOpen: (order: LabOrder) => void;
    /** Bu xodim natija kirita oladimi — bo'lmasa tugma «Ko'rish» */
    canEnter?: boolean;
    /** Qon olishga chaqirish (0049, ixtiyoriy) — tablo talon bilan e'lon qiladi */
    onCall?: (order: LabOrder) => void;
}

type Paid = { paid?: boolean | null; due?: number | null };

/* Ustun: oddiy oq karta, sarlavhada kichik rangli nuqta (2026-11-29).
   Ilgari uchta rangli quti (amber/sky/yashil) va KATTA HARFLI yorliq edi. */
const COL = 'card min-w-0 p-3 flex flex-col gap-2';
const HEAD = 'flex items-center gap-2 px-1 pb-1 text-sm font-semibold text-ink';
const hhmm = (iso: string) => { const d = new Date(iso); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/* Nuqta rangi — NAMUNA TURI (tahlil katalogidagi maydon), probirka qopqog'i kabi:
   laboratoriyada ham qopqoq rangi ichida nima borligini bildiradi. */
const CAP: Record<string, string> = {
    Qon: 'bg-red-500',
    Siydik: 'bg-amber-400',
    Najas: 'bg-amber-700',
    Surtma: 'bg-purple-500',
};
const capOf = (sample: string) => CAP[sample] || 'bg-gray-400';

const dayKey = (iso?: string | null) => (iso ? new Date(iso).toDateString() : '');

export const LabLine: React.FC<Props> = ({ orders, tests, busy, onCollect, onOpen, onLabel, onCall, verifyRequired, canEnter = false }) => {
    const { t } = useLanguage();

    // «12 daq kutmoqda» — daqiqada bir yangilanadi
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(id);
    }, []);

    const testById = useMemo(() => new Map(tests.map(x => [x.id, x])), [tests]);

    const span = (min: number) => (
        min < 60 ? fill(t('labline.min'), Math.max(1, Math.round(min)))
            : min < 60 * 24 ? fill(t('labline.hours'), Math.round(min / 60))
                : fill(t('labline.days'), Math.round(min / 60 / 24))
    );

    const live = orders.filter(o => o.status !== 'Completed' && o.status !== 'Cancelled');
    /* 1. Proba olinmaganlar — eng uzoq kutgani tepada: u birinchi kelgan.

       BIR KUNDAN ORTIQ kutayotganlari alohida va yig'iq. Bemor yo'llanma
       olib, kelmay ketadi — bunday yozuvlar oylar davomida to'planadi va
       bugun navbatda turgan uch kishi ellikta eski satr ostida qolib
       ketardi. Ular yo'qolmaydi (soni ko'rinadi, bosilsa ochiladi), lekin
       bugungi ishni to'smaydi. Chegara «Bugun» dagi zona bilan bir xil. */
    const DAY = 24 * 3_600_000;
    /* NAVBAT (2026-11-27): shoshilinch oldinda, qolgani kelish tartibida */
    const notTaken = live.filter(o => !o.sampleCollectedAt)
        .sort((a, b) => Number(b.priority === 'Urgent') - Number(a.priority === 'Urgent')
            || +new Date(a.orderedAt) - +new Date(b.orderedAt));
    const waiting = notTaken.filter(o => now - +new Date(o.orderedAt) <= DAY);
    const stale = notTaken.filter(o => now - +new Date(o.orderedAt) > DAY);
    const [showStale, setShowStale] = useState(false);
    /* 2. Ishlanmoqda — probasi olingan, natijasi hali to'liq emas.

       HOZIRGINA OLINGANI TEPADA (shoshilinch undan ham oldin): laborant
       «Olindi» ni bosib, o'sha odamning natijasini darhol kiritadi — uni
       ro'yxat oxiridan qidirmasin. Muddati bir kundan ko'p o'tib ketgan
       eskilari yig'iq turadi, soni ko'rinadi. */
    const working = live.filter(o => o.sampleCollectedAt).map(o => {
        const taken = +new Date(o.sampleCollectedAt as string);
        const items = o.items || [];
        const pending = items.filter(i => i.status !== 'Completed');
        const lateBy = Math.max(-Infinity, ...pending.map(i =>
            now - taken - (testById.get(i.testId)?.turnaroundHours || 24) * 3_600_000));
        return { order: o, taken, late: lateBy > 0, old: lateBy > DAY, done: items.length - pending.length, total: items.length };
    }).sort((a, b) => Number(b.order.priority === 'Urgent') - Number(a.order.priority === 'Urgent') || b.taken - a.taken);
    const workingNow = working.filter(x => !x.old);
    const workingOld = working.filter(x => x.old);
    const [showOld, setShowOld] = useState(false);
    const takenText = (ms: number) => {
        const d = new Date(ms);
        const at = hhmm(d.toISOString());
        return fill(t('labline.takenAt'), d.toDateString() === new Date(now).toDateString()
            ? at : `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${at}`);
    };
    /* 3. Bugun tayyor bo'lganlar — ko'rilmagani tepada. */
    const today = new Date().toDateString();
    const ready = orders.filter(o => o.status === 'Completed' && dayKey(o.completedAt) === today)
        .sort((a, b) => Number(!!a.seenByDoctorAt) - Number(!!b.seenByDoctorAt) || +new Date(b.completedAt || 0) - +new Date(a.completedAt || 0));

    const testsOf = (o: LabOrder) => (o.items || []).map(i => i.testName).join(' · ') || '—';
    /** Namuna turlari — rangli nuqtalar */
    const sampleDots = (o: LabOrder) => (
        <span aria-hidden="true" className="shrink-0 flex gap-0.5">
            {[...new Set((o.items || []).map(i => testById.get(i.testId)?.sampleType || ''))].map(s => (
                <span key={s} className={`w-2 h-2 rounded-full ${capOf(s)}`} />
            ))}
        </span>
    );
    return (
            <section aria-labelledby="lab-line-title">
                {/* Ko'rinadigan sarlavha va tashqi karta olib tashlandi (2026-11-29):
                    sahifaning o'zi laboratoriya, ustunlar o'zini aytadi */}
                <h2 id="lab-line-title" className="sr-only">{t('labline.title')}</h2>

                <div className="grid grid-cols-1 gap-3 xl:items-start xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1.15fr)_minmax(0,1fr)]">
                    {/* ── 1. Proba olish ── */}
                    <div className={COL}>
                        <p className={HEAD}><span aria-hidden="true" className="w-2 h-2 rounded-full bg-amber-500" />{fill(t('labline.sample'), waiting.length)}</p>
                        {waiting.length === 0 && (
                            <p className="px-1 py-4 text-sm text-muted">{t('labline.sampleNone')}</p>
                        )}
                        {(waiting.length > 0 || (showStale && stale.length > 0)) && (
                            <ul className="flex flex-col gap-2">
                                {[...waiting, ...(showStale ? stale : [])].map((o, index) => {
                                    const pay = o as LabOrder & Paid;
                                    const waited = (now - +new Date(o.orderedAt)) / 60_000;
                                    const stale = waited > 60 * 24;
                                    const calledText = o.calledAt
                                        ? fill(t('roomq.called'), hhmm(o.calledAt))
                                        : '';
                                    return (
                                        <li key={o.id} className="flex items-center gap-3 px-2.5 py-2 rounded-xl border border-line bg-surface">
                                            {/* Navbatdagi o'rni — avatar burchagida (birinchisi ko'k) */}
                                            <span className={`relative shrink-0 w-9 h-9 rounded-full ${o.priority === 'Urgent' ? 'ring-2 ring-red-400' : ''} bg-elevated text-ink text-xs font-bold inline-flex items-center justify-center`}>
                                                {initialsOf(o.patientName)}
                                                {!stale && (
                                                    <span aria-label={fill(t('roomq.position'), index + 1)} className={`absolute -top-1.5 -right-2 min-w-[20px] h-5 px-1 rounded-full border-2 border-surface text-[10.5px] font-black leading-4 text-center text-white ${index === 0 ? 'bg-primary-600' : 'bg-slate-400 dark:bg-slate-600'}`}>
                                                        {index + 1}
                                                    </span>
                                                )}
                                            </span>
                                            <span className="min-w-0 flex-1 flex flex-col leading-snug">
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    {o.ticket && <span className="shrink-0 h-5 px-1.5 rounded bg-ink text-surface text-[11px] font-black tabular-nums leading-5">{o.ticket}</span>}
                                                    <span className="text-sm font-semibold text-ink truncate">{o.patientName}</span>
                                                </span>
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    {sampleDots(o)}
                                                    <span className="text-xs text-muted truncate">{testsOf(o)}</span>
                                                </span>
                                                <span className="text-xs font-medium truncate">
                                                    <span className={stale ? 'text-amber-700 dark:text-amber-400' : 'text-faint'}>{fill(t('labline.waited'), span(waited))}</span>
                                                    {o.priority === 'Urgent' && <span className="text-red-600 dark:text-red-400"> · {t('lab.urgent')}</span>}
                                                    {calledText && <span className="text-primary-700 dark:text-primary-300"> · {calledText}</span>}
                                                    {pay.paid === false && (
                                                        <span className="text-amber-700 dark:text-amber-400"> · {t('ui.tolanmagan')}{pay.due ? ` ${formatNumber(pay.due)}` : ''}</span>
                                                    )}
                                                </span>
                                            </span>
                                            {onCall && (
                                                <button type="button" onClick={() => onCall(o)} disabled={busy}
                                                    title={o.ticket ? (o.calledAt ? t('flow.recall') : t('flow.call')) : `${t('flow.call')} — ${t('roomq.noTicket')}`}
                                                    aria-label={`${o.patientName}: ${o.calledAt ? t('flow.recall') : t('flow.call')}`}
                                                    className="shrink-0 h-9 w-9 rounded-lg border border-line bg-surface text-muted hover:text-primary-600 hover:border-primary-400 inline-flex items-center justify-center disabled:opacity-50">
                                                    <Volume2 className="w-4 h-4" />
                                                </button>
                                            )}
                                            {onLabel && (
                                                <button type="button" onClick={() => onLabel(o)} disabled={busy}
                                                    title={t('lab.label.print')} aria-label={`${o.patientName}: ${t('lab.label.print')}`}
                                                    className="shrink-0 h-9 w-9 rounded-lg border border-line bg-surface text-muted hover:text-primary-600 hover:border-primary-400 inline-flex items-center justify-center disabled:opacity-50">
                                                    <Barcode className="w-4 h-4" />
                                                </button>
                                            )}
                                            <button type="button" onClick={() => onCollect(o)} disabled={busy}
                                                aria-label={`${o.patientName}: ${t('labline.taken')}`}
                                                className={`shrink-0 h-9 px-3 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${index === 0
                                                    ? 'bg-primary-600 hover:bg-primary-700 text-white'
                                                    : 'border border-line bg-surface text-ink hover:border-primary-400'}`}>
                                                {t('labline.taken')}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        {stale.length > 0 && (
                            <button type="button" onClick={() => setShowStale(v => !v)} aria-expanded={showStale}
                                className="px-1 text-left text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline">
                                {fill(t('zones.lab.stale'), stale.length)} — {showStale ? t('labline.hide') : t('labline.show')}
                            </button>
                        )}
                    </div>


                    {/* ── 2. Ishlanmoqda ── */}
                    <div className={COL}>
                        <p className={HEAD}><span aria-hidden="true" className="w-2 h-2 rounded-full bg-sky-500" />{fill(t('labline.working'), workingNow.length)}</p>
                        {workingNow.length === 0 && (
                            <p className="px-1 py-4 text-sm text-muted">{t('labline.workingNone')}</p>
                        )}
                        {(workingNow.length > 0 || (showOld && workingOld.length > 0)) && (
                            <ul className="flex flex-col gap-2">
                                {[...workingNow, ...(showOld ? workingOld : [])].map((x, index) => {
                                    const o = x.order;
                                    /* To'lovsiz natija saqlanmaydi (server 402 qaytaradi) —
                                       laborant buni oynani ochmasdan oldin ko'rsin. */
                                    const unpaid = (o as LabOrder & Paid).paid === false;
                                    const action = canEnter ? t('labline.enter') : t('labline.open');
                                    return (
                                        <li key={o.id} className="flex items-center gap-3 px-2.5 py-2 rounded-xl border border-line bg-surface">
                                            <span className="min-w-0 flex-1 flex flex-col leading-snug">
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    {o.ticket && <span className="shrink-0 h-5 px-1.5 rounded bg-ink text-surface text-[11px] font-black tabular-nums leading-5">{o.ticket}</span>}
                                                    <span className="text-sm font-semibold text-ink truncate">{o.patientName}</span>
                                                </span>
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    {sampleDots(o)}
                                                    <span className="text-xs text-muted truncate">{testsOf(o)}</span>
                                                </span>
                                                <span className="text-xs font-medium truncate">
                                                    {unpaid && <span className="text-amber-700 dark:text-amber-400">{t('labline.unpaid')} · </span>}
                                                    {x.late && <span className="text-red-600 dark:text-red-400">{t('labline.overdue')} · </span>}
                                                    {o.priority === 'Urgent' && <span className="text-red-600 dark:text-red-400">{t('lab.urgent')} · </span>}
                                                    {x.done > 0 && <span className="text-emerald-700 dark:text-emerald-400">{t('labline.partial').replace('{0}', String(x.done)).replace('{1}', String(x.total))} · </span>}
                                                    <span className="text-faint">{takenText(x.taken)}</span>
                                                </span>
                                            </span>
                                            <button type="button" onClick={() => onOpen(o)} disabled={busy}
                                                aria-label={`${o.patientName}: ${action}`}
                                                className={`shrink-0 h-9 px-3 rounded-lg text-xs font-semibold transition-colors disabled:opacity-50 ${canEnter && index === 0
                                                    ? 'bg-primary-600 hover:bg-primary-700 text-white'
                                                    : 'border border-line bg-surface text-ink hover:border-primary-400'}`}>
                                                {action}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                        {workingOld.length > 0 && (
                            <button type="button" onClick={() => setShowOld(v => !v)} aria-expanded={showOld}
                                className="px-1 text-left text-xs font-medium text-amber-700 dark:text-amber-400 hover:underline">
                                {fill(t('labline.oldWorking'), workingOld.length)} — {showOld ? t('labline.hide') : t('labline.show')}
                            </button>
                        )}
                    </div>


                    {/* ── 3. Tayyor ── */}
                    <div className={COL}>
                        <p className={HEAD}><span aria-hidden="true" className="w-2 h-2 rounded-full bg-emerald-500" />{fill(t('labline.ready'), ready.length)}</p>
                        {ready.length === 0 ? (
                            <p className="px-1 py-4 text-sm text-muted">{t('labline.readyNone')}</p>
                        ) : (
                            <ul className="flex flex-col gap-2">
                                {ready.map(o => {
                                    /* «Ko'rdim» faqat qabul varag'idan qo'yiladi — qabulsiz (tashqi)
                                       yo'llanmada bu belgi hech qachon o'chmasdi. Shuning uchun u
                                       faqat qabuldagi yo'llanmada; tashqisida — kim yuborgani. */
                                    const status = verifyRequired && !o.verifiedAt
                                        ? { text: t('lab.verify.waiting'), warn: true }
                                        : o.visitId
                                            ? { text: o.seenByDoctorAt ? t('labline.seen') : t('labline.unseen'), warn: !o.seenByDoctorAt }
                                            : { text: o.doctorName || '', warn: false };
                                    return (
                                        <li key={o.id}>
                                            <button type="button" onClick={() => onOpen(o)}
                                                className="w-full flex items-center gap-3 px-2.5 py-2 rounded-xl border border-line bg-surface hover:border-emerald-300 dark:hover:border-emerald-700 text-left transition-colors">
                                                <span aria-hidden="true" className="shrink-0 w-7 h-7 rounded-full bg-emerald-50 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 inline-flex items-center justify-center">
                                                    <Check className="w-3.5 h-3.5" strokeWidth={3} />
                                                </span>
                                                <span className="min-w-0 flex-1 flex flex-col leading-snug">
                                                    <span className="text-sm font-semibold text-ink truncate">{o.patientName}</span>
                                                    <span className="text-xs text-muted truncate">{testsOf(o)}</span>
                                                    {status.text && (
                                                        <span className={`text-xs font-medium truncate ${status.warn ? 'text-amber-700 dark:text-amber-400' : 'text-faint'}`}>{status.text}</span>
                                                    )}
                                                </span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </div>
            </section>
    );
};

export default LabLine;
