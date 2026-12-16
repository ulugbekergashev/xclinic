import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, RefreshCw } from 'lucide-react';
import { api, type SmsReminderState } from '../../services/api';
import { toast } from '../../services/toast';
import { useLanguage, fill } from '../../context/LanguageContext';
import { Toggle, Pill, TokenText, eskizStatusBadge, inputCls, labelCls, IconButton } from './shared';

/* QABUL ESLATMASI SMS ORQALI — BITTA TUGMA (2026-12-16).
   Ilgari SMS eslatma uchun uch joyga kirish kerak edi: Eskiz → Shablonlar →
   Qoidalar. Endi shu karta: yoqiladi, soat tanlanadi, Eskiz holati ko'rinadi.
   Ichida oddiy shablon va «Qabuldan oldin» qoidasi (backend/smsReminder.ts) —
   Qoidalar ro'yxatida ham turadi. */

const HOURS = [1, 2, 3, 6, 12, 24];

interface Props {
    clinicId?: string;
    /** Eskiz login saqlangandan keyin kartani qayta o'qish uchun */
    eskizVersion: number;
}

export const SmsReminderCard: React.FC<Props> = ({ clinicId, eskizVersion }) => {
    const { t } = useLanguage();
    const [state, setState] = useState<SmsReminderState | null>(null);
    const [saving, setSaving] = useState(false);
    const [syncing, setSyncing] = useState(false);

    const load = useCallback(async () => {
        if (!clinicId) return;
        try {
            setState(await api.sms.getReminder(clinicId));
        } catch (err: any) {
            toast.error(err?.data?.error || err?.message || t('ui.saqlab_bolmadi'));
        }
    }, [clinicId, t]);

    useEffect(() => { load(); }, [load, eskizVersion]);

    const save = async (next: { enabled: boolean; hours: number }) => {
        if (!clinicId || saving) return;
        setSaving(true);
        try {
            setState(await api.sms.saveReminder(clinicId, next));
            toast.success(t('ui.saqlandi'));
        } catch (err: any) {
            toast.error(err?.data?.error || err?.message || t('ui.saqlab_bolmadi'));
        } finally {
            setSaving(false);
        }
    };

    const syncStatus = async () => {
        if (!state?.templateId || syncing) return;
        setSyncing(true);
        try {
            const tpl: any = await api.messageTemplates.syncEskizStatus(state.templateId);
            setState(s => s ? { ...s, eskizStatus: tpl?.eskizStatus ?? s.eskizStatus } : s);
        } catch (err: any) {
            toast.error(err?.data?.error || err?.message || t('ui.saqlab_bolmadi'));
        } finally {
            setSyncing(false);
        }
    };

    if (!state) return null;
    const badge = eskizStatusBadge(state.eskizStatus);
    const canTurnOn = state.connected || state.enabled;

    return (
        <section className="card p-5" aria-labelledby="mcs-smsrem" data-testid="sms-reminder">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="w-9 h-9 rounded-lg bg-primary-500/12 text-primary-600 dark:text-primary-300 flex items-center justify-center shrink-0">
                    <BellRing className="w-[18px] h-[18px]" />
                </span>
                <div className="min-w-0 flex-1">
                    <h2 id="mcs-smsrem" className="text-base font-semibold text-ink">{t('smsrem.title')}</h2>
                    <p className="text-sm text-muted mt-0.5">{t('smsrem.hint')}</p>
                    {!state.connected && <p className="text-xs text-warning-700 dark:text-warning-300 mt-1">{t('smsrem.needEskiz')}</p>}
                </div>
                <div className="mt-1">
                    <Toggle on={state.enabled} label={t('smsrem.title')} disabled={saving || !canTurnOn}
                        onChange={() => save({ enabled: !state.enabled, hours: state.hours })} />
                </div>
            </div>

            {state.enabled && (
                <div className="mt-4 sm:pl-12 grid grid-cols-1 sm:grid-cols-[12rem_minmax(0,1fr)] gap-4">
                    <div>
                        <label htmlFor="smsrem-hours" className={labelCls}>{t('smsrem.hours')}</label>
                        <select id="smsrem-hours" className={inputCls} value={state.hours} disabled={saving}
                            onChange={e => save({ enabled: true, hours: Number(e.target.value) })}>
                            {HOURS.map(h => <option key={h} value={h}>{fill(t('smsrem.hoursN'), h)}</option>)}
                        </select>
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2 mb-1.5">
                            <span className={labelCls + ' mb-0'}>{t('smsrem.text')}</span>
                            {badge
                                ? <Pill tone={badge.tone}>{badge.label}</Pill>
                                : <Pill tone="warning">{t('smsrem.waitingEskiz')}</Pill>}
                            {state.templateId && (
                                <IconButton label={t('smsrem.checkStatus')} onClick={syncStatus} disabled={syncing}>
                                    <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                                </IconButton>
                            )}
                        </div>
                        <TokenText text={state.text} className="block text-sm text-ink leading-relaxed rounded-xl bg-elevated px-3 py-2.5" />
                        <p className="text-xs text-muted mt-1.5">{t('smsrem.textHint')}</p>
                    </div>
                </div>
            )}
        </section>
    );
};
