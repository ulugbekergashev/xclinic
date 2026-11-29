import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, Ban, Check, Loader2, Undo2 } from 'lucide-react';
import { Modal } from '../Common';
import { Transaction } from '../../types';
import { api } from '../../services/api';
import { toast } from '../../services/toast';
import { useLanguage, fill } from '../../context/LanguageContext';
import { formatNumber } from '../../utils/format';
import { getPaymentMethodLabel, txMethodLabel, clinicPaymentTypes } from '../../utils/paymentMethods';
import { todayISO } from '../../utils/dateUtils';

/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOVNI TUZATISH oynasi (2026-11-28).

   Egasi: «to'lovni noto'g'ri qilsam, o'zgartirib bo'lmaydi». Kassadagi qalam
   va axlat qutisi xizmat to'lovlarida doim o'chiq edi (faqat sichqoncha
   ustida izoh), «Qaytarish» esa faqat egada, har qatorni alohida va doim
   naqd bilan qaytarardi.

   Endi bitta oyna, ikki savol — kassir o'zi tanlaydi:
     · «To'lov usuli noto'g'ri» — Naqd ↔ Karta ↔ Click …: usul plitkasi va
       «Saqlash». Xizmat to'langanligicha qoladi.
     · «Summa, bemor yoki xizmat noto'g'ri / ikki marta» — chek bekor
       qilinadi, xizmat to'lanmagan bo'lib qaytadi va darhol qaytadan to'g'ri
       to'lash mumkin (yoki, ikki marta bosilgan bo'lsa, xizmat ham o'chadi).

   Sabab — ixtiyoriy tugmalar (majburiy qadam qo'shilmadi), lekin jurnalga va
   egaga ketadigan xabarga yoziladi. Qoidalar serverda (paymentCorrection.ts).
   ───────────────────────────────────────────────────────────────────────────── */

type Mode = 'method' | 'void';
const VOID_REASONS = ['fix.r.amount', 'fix.r.patient', 'fix.r.service', 'fix.r.double', 'fix.r.notPaid'] as const;

interface Props {
    tx: Transaction | null;
    onClose: () => void;
    /** Ro'yxatlarni yangilash: qaysi amal va qaysi chek */
    onChanged: (kind: Mode, txId: string) => void;
    /** Bekor qilingandan keyin «Qaytadan to'lash» — bemorning to'lanmagan qatorlari */
    onRepay?: (patientName: string, patientId?: string) => void;
    /** Klinika to'lov turlari (Sozlamalar → Umumiy) */
    clinic?: { paymentMethods?: string | null } | null;
}

export const PaymentFixModal: React.FC<Props> = ({ tx, onClose, onChanged, onRepay, clinic }) => {
    const { t } = useLanguage();
    const [mode, setMode] = useState<Mode | null>(null);
    const [method, setMethod] = useState<string>('');
    const [reasonKey, setReasonKey] = useState<string>('');
    const [cancelLines, setCancelLines] = useState(false);
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<{ unpaid: number } | null>(null);

    const isToday = useMemo(() => !!tx && String(tx.date || '').slice(0, 10) === todayISO(), [tx]);
    const fromBalance = tx?.type === 'Balance';
    /* Tugmalar — klinika yoqqan turlar; tanlangani — tur id si */
    const types = useMemo(() => clinicPaymentTypes(clinic), [clinic]);
    const picked = types.find(x => x.id === method) || null;
    /** Chekning hozirgi turi: aniq nom bo'yicha; nomsiz eski chek — toifaning asosiy tugmasi */
    const isCurrent = (x: { id: string; label: string; base: string }) => !!tx && (tx.methodLabel
        ? x.label === tx.methodLabel
        : x.base === tx.type && ['cash', 'card', 'click', 'transfer', 'insurance'].includes(x.id));

    if (!tx) return null;

    const close = () => {
        setMode(null); setMethod(''); setReasonKey(''); setCancelLines(false); setDone(null);
        onClose();
    };
    const reason = reasonKey ? t(reasonKey as any) : '';

    const saveMethod = async () => {
        if (!picked || isCurrent(picked) || busy) return;
        setBusy(true);
        try {
            await api.transactions.fixMethod(tx.id, picked.base, reason || undefined, picked.label);
            toast.success(fill(t('fix.methodDone'), picked.label));
            onChanged('method', tx.id);
            close();
        } catch (e: any) {
            toast.error(e?.message || t('fix.failed'));
        } finally {
            setBusy(false);
        }
    };

    const doVoid = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const r = await api.transactions.voidPayment(tx.id, { reason: reason || undefined, cancelLines });
            onChanged('void', tx.id);
            setDone({ unpaid: r?.unpaidLines?.length || 0 });
        } catch (e: any) {
            toast.error(e?.message || t('fix.failed'));
        } finally {
            setBusy(false);
        }
    };

    const choice = (id: Mode, Icon: React.ComponentType<{ className?: string }>, title: string, hint: string, disabled?: string) => (
        <button type="button" disabled={!!disabled} aria-pressed={mode === id}
            onClick={() => { setMode(id); setMethod(''); }}
            className={`w-full text-left flex items-start gap-3 p-3.5 rounded-xl border transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${mode === id
                ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-900/20'
                : 'border-line hover:border-primary-300 bg-surface'}`}>
            <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${id === 'void' ? 'text-red-600 dark:text-red-400' : 'text-primary-600 dark:text-primary-400'}`} />
            <span className="min-w-0">
                <span className="block text-sm font-semibold text-ink">{title}</span>
                <span className="block text-[13px] text-muted mt-0.5">{disabled || hint}</span>
            </span>
        </button>
    );

    return (
        <Modal isOpen={!!tx} onClose={close} title={t('fix.title')}>
            <div data-testid="payment-fix" className="space-y-4">
                {/* Qaysi chek */}
                <div className="rounded-xl bg-elevated/70 px-4 py-3">
                    <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-semibold text-ink truncate">{tx.patientName}</p>
                        <p className="text-base font-bold text-ink tabular-nums whitespace-nowrap">{formatNumber(tx.amount)} <span className="text-xs font-medium text-muted">{t('pcard.som')}</span></p>
                    </div>
                    <p className="mt-0.5 text-[13px] text-muted truncate">
                        {[txMethodLabel(tx), tx.service, tx.receivedByName].filter(Boolean).join(' · ')}
                    </p>
                </div>

                {done ? (
                    <div role="status" className="space-y-3">
                        <p className="flex items-start gap-2 text-sm text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 rounded-xl px-3.5 py-3">
                            <Check className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                            {done.unpaid > 0 ? t('fix.voidDoneRepay') : t('fix.voidDone')}
                        </p>
                        <div className="flex justify-end gap-2">
                            <button type="button" onClick={close}
                                className="h-10 px-4 rounded-xl border border-line text-sm font-medium text-ink hover:bg-elevated">
                                {t('common.close')}
                            </button>
                            {done.unpaid > 0 && onRepay && (
                                <button type="button" onClick={() => { const p = { n: tx.patientName, id: tx.patientId }; close(); onRepay(p.n, p.id); }}
                                    className="h-10 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-sm font-semibold">
                                    {t('fix.repay')}
                                </button>
                            )}
                        </div>
                    </div>
                ) : (
                    <>
                        <div role="group" aria-label={t('fix.what')} className="space-y-2">
                            <p className="text-[13px] font-medium text-muted">{t('fix.what')}</p>
                            {choice('method', ArrowRightLeft, t('fix.methodTitle'), t('fix.methodHint'), fromBalance ? t('fix.balanceNo') : undefined)}
                            {choice('void', Ban, t('fix.voidTitle'), t('fix.voidHint'), isToday ? undefined : t('fix.notToday'))}
                        </div>

                        {mode === 'method' && (
                            <div className="space-y-3">
                                <div role="group" aria-label={t('advance.method')} className="flex flex-wrap gap-2">
                                    {types.map(x => {
                                        const m = x.id;
                                        const current = isCurrent(x);
                                        const on = method === m;
                                        return (
                                            <button key={m} type="button" disabled={current} aria-pressed={on} onClick={() => setMethod(m)}
                                                className={`px-3.5 h-11 rounded-xl text-sm font-semibold border transition-colors disabled:opacity-50 disabled:cursor-default ${on
                                                    ? 'bg-primary-600 text-white border-primary-600'
                                                    : 'bg-surface text-ink border-line hover:border-primary-400'}`}>
                                                {x.label}{current ? ` · ${t('fix.now')}` : ''}
                                            </button>
                                        );
                                    })}
                                </div>
                                {tx.type === 'Cash' && picked && picked.base !== 'Cash' && (
                                    <p className="text-[13px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
                                        <AlertTriangle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
                                        {fill(t('fix.cashOut'), formatNumber(tx.amount))}
                                    </p>
                                )}
                            </div>
                        )}

                        {mode === 'void' && (
                            <div className="space-y-3">
                                <div>
                                    <p className="text-[13px] font-medium text-muted mb-1.5">{t('fix.reason')}</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {VOID_REASONS.map(k => (
                                            <button key={k} type="button" aria-pressed={reasonKey === k}
                                                onClick={() => {
                                                    const next = reasonKey === k ? '' : k;
                                                    setReasonKey(next);
                                                    /* Ikki marta bosilgan yoki umuman to'lanmagan — xizmat ham ortiqcha */
                                                    setCancelLines(next === 'fix.r.double' || next === 'fix.r.notPaid');
                                                }}
                                                className={`h-8 px-3 rounded-lg text-[13px] font-medium border transition-colors ${reasonKey === k
                                                    ? 'bg-ink text-surface border-ink'
                                                    : 'bg-surface text-muted border-line hover:text-ink'}`}>
                                                {t(k as any)}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                                <label className="flex items-start gap-2.5 text-sm text-ink cursor-pointer">
                                    <input type="checkbox" checked={cancelLines} onChange={e => setCancelLines(e.target.checked)}
                                        className="mt-0.5 w-4 h-4 rounded border-line text-primary-600" />
                                    <span>
                                        {t('fix.cancelLines')}
                                        <span className="block text-[12px] text-muted">{t('fix.cancelLinesHint')}</span>
                                    </span>
                                </label>
                                {tx.type !== 'Cash' && tx.type !== 'Balance' && (
                                    <p className="text-[13px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
                                        <AlertTriangle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
                                        {t('fix.terminalNote')}
                                    </p>
                                )}
                            </div>
                        )}

                        <div className="flex justify-end gap-2 pt-1">
                            <button type="button" onClick={close}
                                className="h-10 px-4 rounded-xl border border-line text-sm font-medium text-ink hover:bg-elevated">
                                {t('common.close')}
                            </button>
                            {mode === 'method' && (
                                <button type="button" onClick={saveMethod} disabled={!picked || busy}
                                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white text-sm font-semibold">
                                    {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Check className="w-4 h-4" aria-hidden="true" />}
                                    {picked ? fill(t('fix.saveMethod'), picked.label) : t('fix.pickMethod')}
                                </button>
                            )}
                            {mode === 'void' && (
                                <button type="button" onClick={doVoid} disabled={busy}
                                    className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-semibold">
                                    {busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Undo2 className="w-4 h-4" aria-hidden="true" />}
                                    {t('fix.voidBtn')}
                                </button>
                            )}
                        </div>
                    </>
                )}
            </div>
        </Modal>
    );
};

/** Bu xodim shu chekni hozir tuzata oladimi — server qoidasi bilan bir xil
 *  (o'z xatosi 15 daqiqa ichida; keyin — ruxsat yoki ega). Kun yopilganini
 *  server tekshiradi va tushunarli xato qaytaradi. */
export const QUICK_FIX_MINUTES = 15;
export function canFixPayment(tx: Transaction, opts: { owner: boolean; canEdit: boolean; canTake: boolean; me?: string }, now = Date.now()): boolean {
    if (tx.type === 'Refund' || tx.status !== 'Paid') return false;
    if (opts.owner || opts.canEdit) return true;
    if (!opts.canTake || !tx.createdAt) return false;
    /* Tezkor tuzatish — faqat o'z cheki (server id bo'yicha ham tekshiradi) */
    if (tx.receivedByName && opts.me && tx.receivedByName.trim() !== opts.me.trim()) return false;
    const fresh = (now - new Date(tx.createdAt).getTime()) / 60000 <= QUICK_FIX_MINUTES;
    return fresh && String(tx.date || '').slice(0, 10) === todayISO();
}
