/* Saytdan qabulga yozilish — Sozlamalar → Integratsiyalar (faqat ega, 2026-11-26).
   Yoqish, «avtomatik tasdiqlash» va bemorga beriladigan havola. Havola
   masofaviy kirish (Tarmoq) manzilidan olinadi — u o'chiq bo'lsa, shuni aytadi.

   BOT VA SAYT QOIDALARI (2026-12-25, migratsiya 0059, Maruf): «stomatologlar
   qolsin, qolganini olib tashlang» va «10:30, 12:30 emas — butun soat».
   Ega o'zi tanlaydi: qaysi shifokorlar ko'rinadi va vaqt qadami. Bu bo'lim
   sayt o'chiq bo'lsa ham ko'rinadi — Telegram bot ham shunga bo'ysunadi. */

import React, { useEffect, useState } from 'react';
import { Globe, Copy } from 'lucide-react';
import { Card } from '../Common';
import { api, OnlineBookingSettings, OnlineBookingPatch } from '../../services/api';
import { toast } from '../../services/toast';
import { useLanguage, fill } from '../../context/LanguageContext';

const STEPS = [15, 20, 30, 60];

/** Qadam bo'yicha namuna: 10:00, 11:00, 12:00 … */
const stepExample = (step: number) =>
    [0, 1, 2].map(i => { const m = 10 * 60 + i * step; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }).join(', ');

export function OnlineBookingCard() {
    const { t } = useLanguage();
    const [state, setState] = useState<OnlineBookingSettings | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => { api.onlineBooking.getSettings().then(setState).catch(() => setState(null)); }, []);
    if (!state) return null;

    const save = async (patch: OnlineBookingPatch, optimistic: Partial<OnlineBookingSettings>) => {
        const prev = state;
        setState({ ...state, ...optimistic });
        setBusy(true);
        try {
            const r = await api.onlineBooking.saveSettings(patch);
            if (r && Array.isArray((r as any).doctors)) setState({ ...prev, ...(r as any) });
            toast.success(t('ui.saqlandi'));
        } catch (e: any) {
            setState(prev);
            toast.error(e?.data?.error || e?.message || t('ui.saqlab_bolmadi'));
        } finally { setBusy(false); }
    };
    const toggleDoctor = (id: string, shown: boolean) =>
        save({ doctorId: id, shown }, { doctors: state.doctors.map(d => (d.id === id ? { ...d, shown } : d)) });
    const copy = async () => {
        if (!state.url) return;
        try { await navigator.clipboard.writeText(state.url); toast.success(t('booking.copied')); }
        catch { toast.info(state.url); }
    };
    const shownCount = state.doctors.filter(d => d.shown).length;

    return (
        <Card className="p-6 space-y-4">
            <div className="flex items-start gap-3">
                <Globe className="w-5 h-5 mt-0.5 text-primary-600 dark:text-primary-400" />
                <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink">{t('booking.settingsTitle')}</p>
                    <p className="text-xs text-muted mt-0.5">{t('booking.settingsHint')}</p>
                </div>
                <label className="relative shrink-0 cursor-pointer mt-1">
                    <input type="checkbox" className="sr-only peer" checked={state.enabled} disabled={busy}
                        aria-label={t('booking.settingsTitle')} onChange={e => save({ enabled: e.target.checked }, { enabled: e.target.checked })} />
                    <span className={`block w-10 h-6 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500/40 ${state.enabled ? 'bg-success-500' : 'bg-line'}`}>
                        <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${state.enabled ? 'translate-x-4' : ''}`} />
                    </span>
                </label>
            </div>
            {state.enabled && (
                <>
                    <label className="flex items-start gap-3 cursor-pointer">
                        <input type="checkbox" checked={state.autoConfirm} disabled={busy} onChange={e => save({ autoConfirm: e.target.checked }, { autoConfirm: e.target.checked })}
                            className="mt-0.5 w-5 h-5 text-primary-600 border-line rounded focus:ring-primary-500" />
                        <span>
                            <span className="block text-sm font-medium text-ink">{t('booking.autoConfirm')}</span>
                            <span className="block text-xs text-muted">{t('booking.autoConfirmHint')}</span>
                        </span>
                    </label>
                    {state.url ? (
                        <div className="flex items-center gap-2">
                            <code className="min-w-0 flex-1 truncate px-3 py-2 rounded-lg bg-elevated text-xs text-ink">{state.url}</code>
                            <button type="button" onClick={copy} className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-line text-xs font-semibold text-ink hover:border-primary-400">
                                <Copy className="w-3.5 h-3.5" /> {t('booking.copy')}
                            </button>
                        </div>
                    ) : (
                        <p className="text-xs text-warning-700 dark:text-warning-300">{t('booking.needsRemote')}</p>
                    )}
                </>
            )}

            <section aria-labelledby="booking-rules" className="border-t border-line-soft pt-4 space-y-5">
                <div>
                    <p id="booking-rules" className="text-sm font-bold text-ink">{t('booking.rulesTitle')}</p>
                    <p className="text-xs text-muted mt-0.5">{t('booking.rulesHint')}</p>
                </div>

                <div className="space-y-2">
                    <p className="text-sm font-medium text-ink">{t('booking.stepTitle')}</p>
                    <div role="radiogroup" aria-label={t('booking.stepTitle')} className="inline-flex flex-wrap gap-1.5">
                        {STEPS.map(s => {
                            const on = state.slotMinutes === s;
                            return (
                                <button key={s} type="button" role="radio" aria-checked={on} disabled={busy}
                                    onClick={() => !on && save({ slotMinutes: s }, { slotMinutes: s })}
                                    className={`h-9 px-3.5 rounded-lg border text-sm font-medium transition-colors ${on
                                        ? 'bg-primary-600 border-primary-600 text-white'
                                        : 'border-line text-ink hover:border-primary-400'}`}>
                                    {s === 60 ? t('booking.step60') : fill(t('booking.stepMin'), s)}
                                </button>
                            );
                        })}
                    </div>
                    <p className="text-xs text-faint">{fill(t('booking.stepExample'), stepExample(state.slotMinutes))}</p>
                </div>

                <fieldset className="space-y-2">
                    <legend className="text-sm font-medium text-ink">
                        {t('booking.doctorsTitle')} <span className="text-muted font-normal">· {shownCount}/{state.doctors.length}</span>
                    </legend>
                    <p className="text-xs text-muted">{t('booking.doctorsHint')}</p>
                    {state.doctors.length === 0 ? (
                        <p className="text-xs text-faint">{t('booking.noDoctors')}</p>
                    ) : (
                        <ul className="grid sm:grid-cols-2 gap-1.5">
                            {state.doctors.map(d => (
                                <li key={d.id}>
                                    <label className={`flex items-center gap-3 px-3 py-2 rounded-lg border cursor-pointer transition-colors ${d.shown ? 'border-line bg-surface' : 'border-line-soft bg-elevated/60'}`}>
                                        <input type="checkbox" checked={d.shown} disabled={busy} onChange={e => toggleDoctor(d.id, e.target.checked)}
                                            className="w-5 h-5 text-primary-600 border-line rounded focus:ring-primary-500" />
                                        <span className="min-w-0">
                                            <span className={`block text-sm truncate ${d.shown ? 'text-ink font-medium' : 'text-muted line-through'}`}>{d.name}</span>
                                            {d.specialty && <span className="block text-xs text-faint truncate">{d.specialty}</span>}
                                        </span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    )}
                </fieldset>
            </section>
        </Card>
    );
}
