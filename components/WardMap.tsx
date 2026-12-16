import React, { useMemo } from 'react';
import { Check, Edit2, Loader2, Plus, Sparkles } from 'lucide-react';
import { Admission, Bed, Ward } from '../types';
import { useLanguage, fill } from '../context/LanguageContext';
import { initialsOf } from '../utils/flow';
import { formatDateToISO } from '../utils/dateUtils';

/* ─────────────────────────────────────────────────────────────────────────────
   STATSIONAR: BO'LIM XARITASI → HAMSHIRA POSTI.

   Sahifada ikkita alohida vkladka bor edi: «Palatalar» (koykalar to'ri) va
   «Dori varag'i» (bemor bo'yicha tayinlovlar ro'yxati). Hamshiraning ishi esa
   bitta: palataga qarab «kimda nima vaqti keldi» ni ko'rish va bajarib
   belgilash. Buning uchun u ikki vkladka orasida yurardi, vaqti kelgan
   muolaja esa koyka kartasida umuman ko'rinmasdi.

   Endi ikkalasi bitta panelda — «Bugun» xaritasidagi statsionar zonasining
   o'zi, faqat to'liq:

     · chapda — palatalar: har biri xona, ichida koykalar. Band koykada
       bemor, necha kun yotgani va belgilar: muolaja vaqti keldi, bugun
       obxod yozilmagan, bugun yotdi. Bosilsa — o'sha yotish ochiladi.
       Bo'sh koyka — yotqizish; tozalanayotgani — «Tayyor».
     · o'ngda — post: bugungi muolajalar SOAT bo'yicha (bemor bo'yicha
       emas): vaqti kelgani tepada, keyin navbatdagilar. «Berildi» — shu
       yerda.

   Tayinlov, obxod va chiqarish — yotish oynasida (koyka bosiladi); bu panel
   joylashtirish va muolajani bajarish uchun.
   ───────────────────────────────────────────────────────────────────────────── */

export interface MedOrderRow {
    id: string; name: string; dosage?: string | null; route?: string | null; frequency?: string | null;
    marks?: { status: string; givenAt: string }[];
    slots?: string[]; due?: number; nextAt?: string | null;
}
export interface MedScheduleRow {
    admissionId: string; patientName: string; ward?: string | null; bed?: string | null;
    orders: MedOrderRow[];
}

interface Props {
    wards: Ward[];
    admissions: Admission[];
    schedule: { date: string; rows: MedScheduleRow[] } | null;
    canManage: boolean;
    canGiveMeds: boolean;
    saving?: boolean;
    /** «Berildi» bosilgan tayinlov — tugmasi kutish holatida */
    busyOrder?: string;
    /** Palata ostidagi izoh: turi, qavati, kunlik narxi */
    wardNote?: (w: Ward) => string;
    /** Post sarlavhasidagi qo'shimcha boshqaruvlar (bo'lim filtri, «Dori tayinlash») */
    postActions?: React.ReactNode;
    onOpenAdmission: (a: Admission) => void;
    onAdmit: (bed: Bed, ward: Ward) => void;
    /** Berilmasa — «Koyka tayyor» tugmasi ko'rinmaydi (shifokorga server ruxsat bermaydi) */
    onBedReady?: (bedId: string) => void;
    onEditWard: (w: Ward) => void;
    onAddBed: (wardId: string) => void;
    onGive: (order: MedOrderRow) => void;
}




const isToday = (iso?: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();
/* Obxod sanasi — matn («2026-10-04»), vaqt emas: «Bugun» ekranidagi
   «Statsionardagi bemorlarim» ham aynan shunday solishtiradi. */
const seenToday = (a: Admission) => (a.rounds || []).some(r => String(r.date).slice(0, 10) === formatDateToISO(new Date()));
const daysIn = (from: string) => Math.max(1, Math.ceil((Date.now() - +new Date(from)) / 86_400_000));
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' });

export const WardMap: React.FC<Props> = ({
    wards, admissions, schedule, canManage, canGiveMeds, saving, busyOrder, postActions, wardNote,
    onOpenAdmission, onAdmit, onBedReady, onEditWard, onAddBed, onGive,
}) => {
    const { t } = useLanguage();

    const admById = useMemo(() => new Map(admissions.map(a => [a.id, a])), [admissions]);
    const admByBed = useMemo(() => new Map(
        admissions.filter(a => a.bedId && a.status === 'Active').map(a => [a.bedId as string, a])), [admissions]);
    /* Yotish bo'yicha vaqti kelgan TAYINLOVLAR soni — koykadagi belgi shundan.
       Doza emas, tayinlov: «Bugun» dagi zona ham shunday sanaydi. */
    const dueByAdmission = useMemo(() => {
        const m = new Map<string, number>();
        for (const r of schedule?.rows || []) m.set(r.admissionId, r.orders.filter(o => (o.due || 0) > 0).length);
        return m;
    }, [schedule]);

    /* POST — muolajalar SOAT bo'yicha, bemor bo'yicha emas.

       Tayinlov boshiga BITTA satr: vaqti kelgan bo'lsa — o'sha, bo'lmasa —
       navbatdagi soat. «Har 2 soatda» — kuniga o'n ikki vaqt; har biri
       alohida satr bo'lsa, bitta dori postni to'ldirib qo'yardi. Bugungi
       dozalari tugagan tayinlov ro'yxatdan chiqadi. To'liq jadval — yotish
       oynasidagi dori varag'ida.

       «Vaqti keldi»ni SERVER aytadi (`due`, qoida `shared/medSchedule.ts`
       da): joriy vaqt belgilanmagan. Ekran uni qayta hisoblamaydi — faqat
       qaysi soat ekanini topadi: navbatdagi vaqtdan (`nextAt`) bitta oldingisi.
       Bitta «Berildi» joriy vaqtni yopadi va satr navbatdagi soatga o'tadi. */
    const post = useMemo(() => {
        type Task = { key: string; time: string; state: 'due' | 'next' | 'prn'; first: boolean; order: MedOrderRow; row: MedScheduleRow };
        const tasks: Task[] = [];
        let done = 0;
        for (const row of schedule?.rows || []) {
            for (const o of row.orders) {
                done += (o.marks || []).length;
                const slots = o.slots || [];
                if (slots.length === 0) {
                    // Zaruratga qarab beriladigan yoki soati tushunilmagan tayinlov
                    tasks.push({ key: `${o.id}:prn`, time: '', state: 'prn', first: true, order: o, row });
                    continue;
                }
                const late = (o.due || 0) > 0;
                if (late) {
                    const at = o.nextAt ? slots.indexOf(o.nextAt) - 1 : slots.length - 1;
                    tasks.push({ key: `${o.id}:due`, time: slots[Math.max(0, at)], state: 'due', first: true, order: o, row });
                }
                else if (o.nextAt) tasks.push({ key: `${o.id}:next`, time: o.nextAt, state: 'next', first: true, order: o, row });
            }
        }
        const rank = { due: 0, next: 1, prn: 2 } as const;
        tasks.sort((a, b) => rank[a.state] - rank[b.state] || a.time.localeCompare(b.time) || a.row.patientName.localeCompare(b.row.patientName));
        return { tasks, done, due: tasks.filter(x => x.state === 'due').length };
    }, [schedule]);


    /* Qancha kechikdi — «08:00 · vaqti keldi» 08:05 da ham, 14:00 da ham bir xil
       ko'rinardi (hamshira maslahatchisi, 2026-11-29) */
    const lateText = (hm: string) => {
        const m = /^(\d{1,2}):(\d{2})$/.exec(hm || '');
        if (!m) return '';
        const now = new Date();
        const mins = Math.floor((now.getHours() * 60 + now.getMinutes()) - (Number(m[1]) * 60 + Number(m[2])));
        if (mins < 15) return '';
        return mins < 60 ? fill(t('inp.lateMin'), mins) : fill(t('inp.lateHour'), Math.floor(mins / 60));
    };

    const bedTile = (b: Bed, w: Ward) => {
        /* Koykadagi bemor: avval server bergan `bed.admissions`, bo'lmasa —
           yotganlar ro'yxatidan koyka bo'yicha. Demoda koykalarda
           `admissions` yo'q edi va band koykalar «bo'sh + Yotqizish» bo'lib
           chizilardi, sarlavhada esa «3 koyka band» turardi. */
        const byBed = admByBed.get(b.id);
        const occ = b.admissions?.[0]
            ?? (byBed ? { id: byBed.id, patientId: byBed.patientId, patientName: byBed.patientName, admittedAt: byBed.admittedAt } : undefined);
        const adm = occ ? admById.get(occ.id) : undefined;
        if (occ) {
            const due = dueByAdmission.get(occ.id) || 0;
            const seen = !!adm && seenToday(adm);
            const fresh = isToday(occ.admittedAt);
            const flag = due > 0 ? { text: fill(t('wardmap.medsDue'), due), tone: 'text-red-600 dark:text-red-400' }
                : adm && !seen ? { text: t('today.notSeenToday'), tone: 'text-amber-700 dark:text-amber-400' }
                    : fresh ? { text: t('zones.inp.bedNew'), tone: 'text-emerald-700 dark:text-emerald-400' }
                        : null;
            return (
                <button key={b.id} type="button" onClick={() => adm && onOpenAdmission(adm)}
                    aria-label={`${w.name} · ${b.label} — ${occ.patientName}`}
                    className="w-full flex items-center gap-2.5 pl-2 pr-2.5 py-2 rounded-xl border border-line bg-surface hover:border-primary-400 text-left transition-colors">
                    <span className={`shrink-0 w-9 h-9 rounded-full ${due > 0 ? 'bg-red-50 text-red-700 ring-2 ring-red-300 dark:bg-red-900/30 dark:text-red-300' : 'bg-elevated text-muted'} text-[11px] font-bold inline-flex items-center justify-center`}>
                        {initialsOf(occ.patientName)}
                    </span>
                    <span className="min-w-0 flex-1 flex flex-col leading-snug">
                        <span className="text-[13px] font-semibold text-ink truncate">{occ.patientName}</span>
                        <span className="text-[11px] text-muted truncate">
                            {b.label} · {fill(t('today.dayN'), daysIn(occ.admittedAt))}{adm?.doctorName ? ` · ${adm.doctorName}` : ''}
                        </span>
                        {flag && <span className={`text-[11px] font-semibold truncate ${flag.tone}`}>{flag.text}</span>}
                    </span>
                </button>
            );
        }
        if (b.status === 'Cleaning') {
            return (
                <div key={b.id} className="flex items-center gap-2 pl-3 pr-2 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30">
                    <span className="min-w-0 flex-1 text-[12px] font-bold text-amber-800 dark:text-amber-300 truncate">{b.label} · {t('zones.inp.bedCleaning')}</span>
                    {onBedReady && <button type="button" onClick={() => onBedReady(b.id)} disabled={saving}
                        className="shrink-0 inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-surface border border-amber-300 dark:border-amber-800 text-[11px] font-extrabold text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-50">
                        <Sparkles className="w-3 h-3" /> {t('inpatient.koyka_tayyor')}
                    </button>}
                </div>
            );
        }
        const blocked = b.status === 'Blocked';
        return (
            <div key={b.id} className={`flex items-center gap-2 pl-3 pr-2 py-2 rounded-xl border border-dashed ${blocked ? 'border-line bg-elevated/60' : 'border-line hover:border-primary-400'}`}>
                {canManage && !blocked ? (
                    <button type="button" onClick={() => onAdmit(b, w)}
                        aria-label={`${w.name} · ${b.label}: ${t('inp.admit')}`}
                        className="min-w-0 flex-1 text-left text-[12px] font-bold text-muted hover:text-primary-600 dark:hover:text-primary-400 truncate">
                        {b.label} · {t('zones.inp.bedFree')} <span className="font-extrabold">+ {t('inp.admit')}</span>
                    </button>
                ) : (
                    <span className="min-w-0 flex-1 text-[12px] font-bold text-faint truncate">{b.label} · {blocked ? t('zones.inp.bedBlocked') : t('zones.inp.bedFree')}</span>
                )}
                {/* «Ta'mirga chiqarish» — «Palatani tahrirlash» oynasida (qalam) */}
            </div>
        );
    };

    return (
        <section aria-labelledby="ward-map-title">
                {/* Sarlavha yonidagi besh sonli izoh olib tashlandi (2026-11-19):
                    «muolaja vaqti keldi» va «ko'rilmagan» koykaning o'zida,
                    band/bo'sh — palata nomi yonida (2/4). */}
                {/* Sarlavha — faqat ekran o'quvchi uchun: «Xarita» tabi o'zi aytib turibdi (2026-11-29) */}
                <h2 id="ward-map-title" className="sr-only">{t('wardmap.title')}</h2>

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,25rem)] xl:gap-x-5">
                    {/* ── Palatalar ── */}
                    <div className="min-w-0 grid grid-cols-1 md:grid-cols-2 gap-4 content-start">
                        {wards.map(w => {
                            const list = w.beds || [];
                            const busy = list.filter(b => b.status === 'Occupied').length;
                            return (
                                <div key={w.id} className="card p-3">
                                    <div className="flex items-center gap-2 px-1 pb-2">
                                        <span className="min-w-0 truncate text-sm font-semibold text-ink">{w.name}</span>
                                        <span className="text-[13px] text-muted tabular-nums">{busy}/{list.length}</span>
                                    {canManage && (
                                        <span className="ml-auto inline-flex items-center gap-0.5">
                                            <button type="button" onClick={() => onEditWard(w)} title={t('inp.editWard')} aria-label={`${w.name}: ${t('inp.editWard')}`}
                                                className="w-6 h-6 inline-flex items-center justify-center rounded text-faint hover:text-primary-600 dark:hover:text-primary-400">
                                                <Edit2 className="w-3.5 h-3.5" />
                                            </button>
                                            <button type="button" onClick={() => onAddBed(w.id)} disabled={saving} title={t('inp.addBed')} aria-label={`${w.name}: ${t('inp.addBed')}`}
                                                className="w-6 h-6 inline-flex items-center justify-center rounded text-faint hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-50">
                                                <Plus className="w-3.5 h-3.5" />
                                            </button>
                                        </span>
                                    )}
                                    </div>
                                    {list.length === 0
                                        ? <p className="px-2 py-3 text-xs font-semibold text-muted">{t('wardmap.noBeds')}</p>
                                        : <div className="flex flex-col gap-2">{list.map(b => bedTile(b, w))}</div>}
                                    {wardNote && <p className="mt-2 px-1 text-[11px] text-faint truncate">{wardNote(w)}</p>}
                                </div>
                            );
                        })}
                    </div>

                    {/* ── Hamshira posti ── */}
                    <div id="nurse-post" className="card relative scroll-mt-24 self-start w-full xl:sticky xl:top-24 min-w-0 p-3 flex flex-col gap-2">
                        {/* «HAMSHIRA POSTI · MUOLAJA VARAQASI» — o'ylab topilgan sarlavha edi; oddiy so'z (2026-11-29) */}
                        <p className="px-1 text-sm font-semibold text-ink">{t('inp.post')}</p>
                        {postActions && <div className="flex flex-wrap items-center gap-2 px-1 pb-1">{postActions}</div>}

                        {!schedule ? (
                            <div className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-14 rounded-2xl bg-elevated animate-pulse" />)}</div>
                        ) : post.tasks.length === 0 ? (
                            <p className="px-2 py-5 text-sm font-semibold text-muted flex items-center gap-2">
                                <Check className="w-4 h-4 text-emerald-500" />{post.done > 0 ? t('wardmap.allDone') : t('inp.noMedsToday')}
                            </p>
                        ) : (
                            <ul className="flex flex-col gap-2">
                                {post.tasks.map(x => {
                                    const o = x.order;
                                    /* Koyka birinchi — qator kesilganda ham ko'rinsin (ilgari «1-palata (umumiy) / 1-…») */
                                    const where = [x.row.bed, x.row.ward].filter(Boolean).join(' · ');
                                    const late = x.state === 'due' ? lateText(x.time) : '';
                                    const state = x.state === 'due' ? `${t('inp.medDueNow')}${late ? ` · ${late}` : ''}` : x.state === 'prn' ? t('wardmap.prn') : '';
                                    return (
                                        <li key={x.key} className={`flex items-center gap-2.5 pl-2.5 pr-2 py-2 rounded-xl border bg-surface ${x.state === 'due' ? 'border-red-300 dark:border-red-800' : 'border-line'}`}>
                                            <span className={`shrink-0 w-11 text-center text-[13px] font-bold tabular-nums ${x.state === 'due' ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>
                                                {x.time || '—'}
                                            </span>
                                            <span className="min-w-0 flex-1 flex flex-col leading-snug">
                                                <span className="text-[13px] font-semibold text-ink truncate">
                                                    {o.name}{o.dosage ? <span className="font-semibold text-muted"> · {o.dosage}</span> : null}
                                                </span>
                                                <span className="text-[11px] text-muted truncate">
                                                    {x.row.patientName}{where ? ` · ${where}` : ''}{o.route ? ` · ${o.route}` : ''}
                                                </span>
                                                {state && (
                                                    <span className={`text-[11px] font-semibold truncate ${x.state === 'due' ? 'text-red-600 dark:text-red-400' : 'text-muted'}`}>
                                                        {state}{x.state === 'prn' && o.frequency ? ` · ${o.frequency}` : ''}
                                                        {x.state === 'prn' && (o.marks || []).length > 0 ? ` · ${(o.marks || []).map(m => hhmm(m.givenAt)).join(', ')}` : ''}
                                                    </span>
                                                )}
                                            </span>
                                            {canGiveMeds && x.first && (
                                                <button type="button" onClick={() => onGive(o)} disabled={busyOrder === o.id}
                                                    aria-label={`${x.row.patientName} — ${o.name}: ${t('wardmap.given')}`}
                                                    className={`shrink-0 inline-flex items-center gap-1 h-9 px-2.5 rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 ${x.state === 'due'
                                                        ? 'border border-emerald-600 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-300 dark:bg-emerald-900/20'
                                                        : 'border border-line text-muted hover:text-ink hover:bg-elevated'}`}>
                                                    {busyOrder === o.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                                                    {t('wardmap.given')}
                                                </button>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        )}

                        <p className="pt-2.5 mt-1 border-t border-line-soft px-1 text-[12px] text-muted">
                            {fill(t('wardmap.doneToday'), post.done)}
                        </p>
                    </div>
                </div>
        </section>
    );
};

export default WardMap;
