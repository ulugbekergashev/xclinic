/* ─────────────────────────────────────────────────────────────────────────────
   Harorat varag'i — grafik.

   MUAMMO. Ko'rsatkichlar `InpatientRound.vitalSigns` JSON matnida yotardi va
   ularni faqat obxod yozuvida, satr sifatida ko'rish mumkin edi. Statsionarda
   esa haroratning bir necha kunlik EGRI CHIZIG'I tashxisning bir qismi:
   "kechqurun ko'tarilib, ertalab tushadi" degan naqsh raqamlar ro'yxatidan
   ko'rinmaydi (GAP-ANALYSIS B51).

   2026-11-29 (shifokor va hamshira maslahatchilari): oldingi grafikda o'q,
   qiymat va kun yo'q edi — ikki nuqtali puls «tekis chiziq» bo'lib ko'rinardi.
   Endi klassik harorat varag'i (004/u) kabi:
     · harorat — asosiy chiziq, 36–40° shkala, 38° dan yuqori — isitma tasmasi,
       37° — uzuq chiziq; har nuqtada qiymati;
     · puls — ingichka ikkinchi chiziq (o'z shkalasida), oxirgi qiymati yozuvda;
     · pastda kunlar;
     · o'lchov 3 tadan kam bo'lsa — grafik emas, oddiy jadval (bo'sh grafik
       «buzilgan» ko'rinardi).

   Nima uchun o'z SVG si, kutubxona emas: offline dastur, grafik kutubxonasi
   ~100 KB qo'shadi, bu yerda esa kerak bo'lgan narsa — ikki chiziq va nuqtalar.
   ───────────────────────────────────────────────────────────────────────────── */

import React, { useMemo } from 'react';
import { formatDateShort } from '../utils/format';
import { Activity } from 'lucide-react';

import { useLanguage, tr } from '../context/LanguageContext';
interface Props {
    /** VitalSign yozuvlari: kind, value, measuredAt */
    vitals: any[];
}

const TEMP = { min: 35.5, max: 40.5, color: '#D5281B' };
const PULSE = { min: 40, max: 140, color: '#005EB8' };
const TEMP_TICKS = [36, 37, 38, 39, 40];

type Pt = { t: number; v: number; at: string };
const hhmm = (iso: string) => {
    const d = new Date(iso);
    return isFinite(d.getTime()) ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
};

export const VitalsChart: React.FC<Props> = ({ vitals }) => {
    const { t } = useLanguage();
    const series = useMemo(() => {
        const out: Record<string, Pt[]> = { Temp: [], Pulse: [], BpSys: [], BpDia: [] };
        for (const v of vitals) {
            if (!out[v.kind]) continue;
            const tm = new Date(v.measuredAt).getTime();
            if (!isFinite(tm)) continue;
            out[v.kind].push({ t: tm, v: Number(v.value), at: v.measuredAt });
        }
        for (const k of Object.keys(out)) out[k].sort((a, b) => a.t - b.t);
        return out;
    }, [vitals]);

    /* Bir vaqtdagi o'lchovlar bitta qatorda (jadval va bosim uchun) */
    const rows = useMemo(() => {
        const byTime = new Map<number, { at: string; temp?: number; pulse?: number; sys?: number; dia?: number }>();
        const put = (k: 'temp' | 'pulse' | 'sys' | 'dia', p: Pt) => {
            const key = Math.round(p.t / 60000);
            const r = byTime.get(key) || { at: p.at };
            r[k] = p.v; byTime.set(key, r);
        };
        series.Temp.forEach(p => put('temp', p));
        series.Pulse.forEach(p => put('pulse', p));
        series.BpSys.forEach(p => put('sys', p));
        series.BpDia.forEach(p => put('dia', p));
        return [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
    }, [series]);

    if (rows.length === 0) {
        return (
            <div className="text-center py-6 border border-dashed border-line rounded-lg">
                <Activity className="w-6 h-6 mx-auto text-faint mb-1" />
                <p className="text-xs text-faint">{t('vitalschart.olchov_yoq_obxodda_harorat')}</p>
            </div>
        );
    }

    const lineCount = series.Temp.length + series.Pulse.length;
    /* Kam o'lchov — jadval: grafik bo'sh va «tekis» ko'rinardi */
    if (series.Temp.length < 3 && series.Pulse.length < 3) {
        return (
            <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="vitals-table">
                    <thead>
                        <tr className="text-left text-[12px] text-muted">
                            <th className="py-1.5 pr-3 font-medium">{t('ui.sana')}</th>
                            <th className="py-1.5 pr-3 font-medium">{tr('ui.harorat')}</th>
                            <th className="py-1.5 pr-3 font-medium">{tr('inp.pulsePh')}</th>
                            <th className="py-1.5 font-medium">{t('vitals.bp')}</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-line-soft tabular-nums">
                        {rows.slice(-6).reverse().map((r, i) => (
                            <tr key={i}>
                                <td className="py-1.5 pr-3 text-muted whitespace-nowrap">{formatDateShort(r.at)} {hhmm(r.at)}</td>
                                <td className={`py-1.5 pr-3 font-semibold ${r.temp != null && r.temp >= 37.5 ? 'text-red-600 dark:text-red-400' : 'text-ink'}`}>
                                    {r.temp != null ? `${r.temp}°` : '—'}
                                </td>
                                <td className="py-1.5 pr-3 text-ink">{r.pulse ?? '—'}</td>
                                <td className="py-1.5 text-ink">{r.sys != null ? `${r.sys}${r.dia != null ? `/${r.dia}` : ''}` : '—'}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        );
    }

    /* Grafik — foiz koordinatalari: chiziqlar SVG da, yozuvlar HTML da (cho'zilmasin) */
    const all = [...series.Temp, ...series.Pulse];
    const from = Math.min(...all.map(p => p.t));
    const to = Math.max(...all.map(p => p.t));
    const span = Math.max(1, to - from);
    const X = (tm: number) => 4 + ((tm - from) / span) * 92;              // % (chetlarda joy)
    const Yt = (v: number) => 100 - ((Math.max(TEMP.min, Math.min(TEMP.max, v)) - TEMP.min) / (TEMP.max - TEMP.min)) * 100;
    const Yp = (v: number) => 100 - ((Math.max(PULSE.min, Math.min(PULSE.max, v)) - PULSE.min) / (PULSE.max - PULSE.min)) * 100;
    const path = (pts: Pt[], y: (v: number) => number) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(2)},${y(p.v).toFixed(2)}`).join(' ');
    const days = [...new Set(all.map(p => new Date(p.t).toDateString()))]
        .map(d => { const tm = new Date(d).getTime(); return { tm: Math.max(from, tm), label: formatDateShort(new Date(d).toISOString()) }; });
    const lastPulse = series.Pulse[series.Pulse.length - 1];
    const lastBp = rows.filter(r => r.sys != null).slice(-1)[0];

    return (
        <div data-testid="vitals-chart">
            <div className="flex gap-2">
                {/* Harorat shkalasi */}
                <div className="relative w-8 h-40 shrink-0 text-[11px] text-muted tabular-nums">
                    {TEMP_TICKS.map(v => (
                        <span key={v} className="absolute right-0 -translate-y-1/2" style={{ top: `${Yt(v)}%` }}>{v}°</span>
                    ))}
                </div>
                <div className="relative flex-1 h-40 min-w-[360px] rounded-lg border border-line-soft">
                    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
                        {/* 38° dan yuqori — isitma tasmasi */}
                        <rect x="0" y="0" width="100" height={Yt(38)} fill="rgba(213,40,27,0.06)" />
                        {TEMP_TICKS.map(v => (
                            <line key={v} x1="0" x2="100" y1={Yt(v)} y2={Yt(v)} stroke={v === 37 ? '#768692' : 'rgba(118,134,146,0.18)'}
                                strokeWidth={v === 37 ? 0.6 : 0.4} strokeDasharray={v === 37 ? '2 1.5' : undefined} vectorEffect="non-scaling-stroke" />
                        ))}
                        {series.Pulse.length > 1 && (
                            <path d={path(series.Pulse, Yp)} fill="none" stroke={PULSE.color} strokeOpacity="0.55" strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
                        )}
                        {series.Temp.length > 1 && (
                            <path d={path(series.Temp, Yt)} fill="none" stroke={TEMP.color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
                        )}
                    </svg>
                    {/* Nuqtalar va qiymatlar — HTML da, cho'zilmaydi */}
                    {series.Pulse.map((p, i) => (
                        <span key={`p${i}`} className="absolute w-1.5 h-1.5 -ml-[3px] -mt-[3px] rounded-full" style={{ left: `${X(p.t)}%`, top: `${Yp(p.v)}%`, backgroundColor: PULSE.color, opacity: 0.6 }} />
                    ))}
                    {series.Temp.map((p, i) => (
                        <span key={`t${i}`} className="absolute" style={{ left: `${X(p.t)}%`, top: `${Yt(p.v)}%` }}>
                            <span className="absolute w-2.5 h-2.5 -ml-[5px] -mt-[5px] rounded-full ring-2 ring-surface" style={{ backgroundColor: TEMP.color }} />
                            <span className={`absolute -translate-x-1/2 -mt-5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${p.v >= 38 ? 'text-red-600 dark:text-red-400' : 'text-ink'}`}>{p.v}</span>
                        </span>
                    ))}
                </div>
            </div>
            {/* Kunlar */}
            <div className="relative h-5 ml-10 min-w-[360px] text-[11px] text-muted">
                {days.map((d, i) => (
                    <span key={i} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${X(d.tm)}%` }}>{d.label}</span>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1 text-xs text-muted">
                <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 rounded" style={{ backgroundColor: TEMP.color }} />{tr('ui.harorat')}</span>
                {lastPulse && (
                    <span className="flex items-center gap-1.5">
                        <span className="w-3 h-0.5 rounded opacity-60" style={{ backgroundColor: PULSE.color }} />
                        {tr('inp.pulsePh')}: <b className="tabular-nums text-ink">{lastPulse.v}</b>
                    </span>
                )}
                {lastBp && <span>{t('vitals.bp')}: <b className="tabular-nums text-ink">{lastBp.sys}{lastBp.dia != null ? `/${lastBp.dia}` : ''}</b></span>}
                <span className="text-faint">{lineCount} {t('ui.olchov')}</span>
            </div>
        </div>
    );
};
