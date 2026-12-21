import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Trash2 } from 'lucide-react';
import { Modal } from '../Common';
import { Transaction } from '../../types';
import { api } from '../../services/api';
import { toast } from '../../services/toast';
import { confirmAction } from '../../services/confirm';
import { useLanguage, tr } from '../../context/LanguageContext';
import { formatDate, formatNumber } from '../../utils/format';
import { txMethodLabel, clinicPaymentTypes } from '../../utils/paymentMethods';
import { todayISO } from '../../utils/dateUtils';
import { payChip } from '../payment/PaymentBox';

/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOVNI TUZATISH — DentaCRM'dagi kabi (2026-11-29).

   Egasi: «to'lov qilgandan keyin edit ham yo'q … dentacrmni ko'r degandim».
   DentaCRM'da kassa qatori va bemor to'lovlarida «To'lovni tuzatish» — bitta
   oyna: SUMMA va TO'LOV USULI darhol, kun yopilgan bo'lsa sariq ogohlantirish.
   Bizdagi oldingi «Nima noto'g'ri?» savoli va summani faqat bekor qilib
   o'zgartirish — ortiqcha qadam edi.

   Endi: Summa · To'lov usuli · Sabab (ixtiyoriy) · [To'lovni o'chirish] [Saqlash].
   Server (`/api/transactions/:id/edit`) xizmat qatorlarini o'zi to'g'rilaydi:
   summa kamaysa — qarz qoladi, ko'paysa — qarzdan yopiladi.

   O'CHIRISH — o'tgan kunniki ham (2026-12-21, klinika: «to'lovlarda to'lovni
   o'chirib bo'lmayapti kassada»). Tasdiq oynasi qaysi kunning kassasi qancha
   kamayishini aytadi; ruxsat va yopilgan kunni server tekshiradi. Kassa
   qatoridagi axlat qutisi ham aynan shu yo'ldan o'tadi (`deletePayment`).
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    tx: Transaction | null;
    onClose: () => void;
    /** Ro'yxatlarni yangilash: qaysi amal va qaysi chek */
    onChanged: (kind: 'method' | 'void', txId: string) => void;
    /** O'chirilgandan keyin «Qaytadan to'lash» — bemorning to'lanmagan qatorlari */
    onRepay?: (patientName: string, patientId?: string) => void;
    /** Klinika to'lov turlari (Sozlamalar → Umumiy) */
    clinic?: { paymentMethods?: string | null } | null;
    /** Shu chek kunining kassasi yopilganmi — ogohlantirish uchun */
    dayClosed?: boolean;
    /** «To'lovni o'chirish» ko'rinsinmi (ruxsat bo'lmasa server baribir rad etadi) */
    allowDelete?: boolean;
}

/**
 * To'lovni o'chirish: tasdiq → server → (kerak bo'lsa) qaytarish bo'yicha ikkinchi savol.
 * `null` — odam fikridan qaytdi. Xatoni chaqiruvchi ko'rsatadi.
 */
export async function deletePayment(
    tx: Transaction, opts: { reason?: string; dayClosed?: boolean } = {},
): Promise<{ unpaidLines?: string[] } | null> {
    const day = String(tx.date || '').slice(0, 10);
    const isPast = day !== todayISO();
    const body = [
        isPast
            ? tr('edit.deletePast').replace('{0}', formatDate(day)).replace('{1}', formatNumber(Math.round(tx.amount || 0)))
            : tr('edit.deleteConfirm'),
        opts.dayClosed ? tr('edit.closedDay') : '',
    ].filter(Boolean).join(' ');
    if (!(await confirmAction({ title: tr('edit.delete'), body, confirmLabel: tr('edit.delete'), danger: true }))) return null;
    /* Bemorsiz (kassada tanlab to'langan) xizmat qarz bo'lib qolmasin — o'zi ham o'chadi */
    const payload = { reason: opts.reason?.trim() || undefined, cancelLines: !tx.patientId };
    try {
        return await api.transactions.voidPayment(tx.id, payload);
    } catch (e: any) {
        /* Shu xizmatdan o'sha kuni pul qaytarilgan — qaytarish ham birga o'chadi, avval so'raymiz */
        if (e?.data?.code !== 'NEEDS_REFUND_CONFIRM') throw e;
        const ok = await confirmAction({
            title: tr('edit.delete'),
            body: tr('fix.withRefund').replace('{0}', formatNumber(Number(e.data.refunded) || 0)),
            confirmLabel: tr('edit.delete'), danger: true,
        });
        if (!ok) return null;
        return await api.transactions.voidPayment(tx.id, { ...payload, withRefunds: true });
    }
}

const digits = (v: string) => Number(String(v).replace(/\D/g, '')) || 0;

export const PaymentFixModal: React.FC<Props> = ({ tx, onClose, onChanged, onRepay, clinic, dayClosed, allowDelete = true }) => {
    const { t } = useLanguage();
    const types = useMemo(() => clinicPaymentTypes(clinic), [clinic]);
    const [amount, setAmount] = useState('');
    const [typeId, setTypeId] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    /* Chekning hozirgi turi: aniq nom bo'yicha; nomsiz eski chek — toifaning asosiy tugmasi */
    const currentTypeId = useMemo(() => {
        if (!tx) return '';
        const byLabel = tx.methodLabel ? types.find(x => x.label === tx.methodLabel) : null;
        return byLabel?.id || types.find(x => x.base === tx.type && ['cash', 'card', 'click', 'transfer', 'insurance'].includes(x.id))?.id
            || types.find(x => x.base === tx.type)?.id || '';
    }, [tx, types]);

    useEffect(() => {
        if (!tx) return;
        setAmount(String(Math.round(tx.amount || 0)));
        setTypeId(currentTypeId);
        setReason(''); setError('');
    }, [tx, currentTypeId]);

    if (!tx) return null;
    const fromBalance = tx.type === 'Balance';
    const picked = types.find(x => x.id === typeId) || null;
    const newAmount = digits(amount);
    const amountChanged = newAmount > 0 && newAmount !== Math.round(tx.amount || 0);
    const methodChanged = !fromBalance && !!picked && typeId !== currentTypeId;
    const canSave = !busy && newAmount > 0 && (amountChanged || methodChanged);

    const save = async () => {
        if (!canSave) return;
        setBusy(true); setError('');
        try {
            await api.transactions.edit(tx.id, {
                ...(amountChanged ? { amount: newAmount } : {}),
                ...(methodChanged ? { method: picked!.base, label: picked!.label } : {}),
                ...(reason.trim() ? { reason: reason.trim() } : {}),
            });
            toast.success(t('edit.saved'));
            onChanged('method', tx.id);
            onClose();
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('fix.failed'));
        } finally { setBusy(false); }
    };

    const remove = async () => {
        if (busy) return;
        setBusy(true); setError('');
        try {
            const r = await deletePayment(tx, { reason, dayClosed });
            if (!r) return;
            toast.success(t('edit.deleted'));
            onChanged('void', tx.id);
            const repay = (r.unpaidLines?.length || 0) > 0 && !!tx.patientId && onRepay;
            const who = { n: tx.patientName, id: tx.patientId };
            onClose();
            if (repay) onRepay!(who.n, who.id);
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('fix.failed'));
        } finally { setBusy(false); }
    };

    const fieldLabel = 'block text-xs font-semibold text-muted mb-1.5';

    return (
        <Modal isOpen={!!tx} onClose={onClose} title={t('edit.title')} className="max-w-md">
            <div data-testid="payment-fix" className="space-y-4">
                <div className="rounded-xl bg-elevated/70 px-4 py-3">
                    <p className="text-sm font-semibold text-ink truncate">{tx.patientName}</p>
                    <p className="mt-0.5 text-[12px] text-muted truncate">
                        {[tx.service, String(tx.date || '').slice(0, 10), txMethodLabel(tx), tx.receivedByName].filter(Boolean).join(' · ')}
                    </p>
                </div>

                <div>
                    <label htmlFor="edit-amount" className={fieldLabel}>{t('edit.amount')}</label>
                    <input id="edit-amount" inputMode="numeric" autoFocus value={amount ? formatNumber(digits(amount)) : ''}
                        onChange={e => { setAmount(e.target.value.replace(/\D/g, '')); setError(''); }}
                        onFocus={e => e.currentTarget.select()}
                        className="w-48 h-12 px-3 text-xl font-black text-right tabular-nums border border-line rounded-xl bg-surface text-ink focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500" />
                </div>

                <div>
                    <p className={fieldLabel}>{t('edit.method')}</p>
                    {fromBalance ? (
                        <p className="text-sm text-muted">{t('fix.balanceNo')}</p>
                    ) : (
                        <div role="group" aria-label={t('edit.method')} className="flex flex-wrap gap-2">
                            {types.map(x => (
                                <button key={x.id} type="button" aria-pressed={typeId === x.id} onClick={() => setTypeId(x.id)}
                                    className={payChip(typeId === x.id)}>
                                    {x.label}
                                </button>
                            ))}
                        </div>
                    )}
                    {tx.type === 'Cash' && methodChanged && picked?.base !== 'Cash' && (
                        <p className="mt-1.5 text-[13px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
                            <AlertTriangle className="w-4 h-4 mt-px shrink-0" aria-hidden="true" />
                            {t('fix.cashOut').replace('{0}', formatNumber(newAmount))}
                        </p>
                    )}
                </div>

                <label className="block">
                    <span className={fieldLabel}>{t('edit.reason')}</span>
                    <input value={reason} onChange={e => setReason(e.target.value)} maxLength={200}
                        className="w-full h-10 px-3 rounded-xl border border-line bg-surface text-sm text-ink focus:ring-2 focus:ring-emerald-500" />
                </label>

                {dayClosed && (
                    <p className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20 p-3 text-xs text-amber-800 dark:text-amber-300">
                        {t('edit.closedDay')}
                    </p>
                )}
                {error && <p role="alert" className="text-sm font-medium text-red-600 dark:text-red-400">{error}</p>}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                    {allowDelete && (
                        <button type="button" onClick={remove} disabled={busy}
                            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl text-sm font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50">
                            <Trash2 className="w-4 h-4" aria-hidden="true" /> {t('edit.delete')}
                        </button>
                    )}
                    <div className="ml-auto flex gap-2">
                        <button type="button" onClick={onClose} disabled={busy}
                            className="h-10 px-4 rounded-xl border border-line text-sm font-medium text-ink hover:bg-elevated">
                            {t('common.cancel')}
                        </button>
                        <button type="button" onClick={save} disabled={!canSave}
                            className="inline-flex items-center gap-2 h-10 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-600/50 text-white text-sm font-bold">
                            {busy && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}{t('edit.save')}
                        </button>
                    </div>
                </div>
            </div>
        </Modal>
    );
};

/** Bu xodim shu chekni hozir tuzata oladimi — server qoidasi bilan bir xil
 *  (o'z cheki 15 daqiqa ichida; keyin — ruxsat yoki ega). Kun yopilganini
 *  server tekshiradi va tushunarli xato qaytaradi. */
export const QUICK_FIX_MINUTES = 15;
type FixRights = { owner: boolean; canEdit: boolean; canDelete?: boolean; canTake: boolean; me?: string };
export function canFixPayment(tx: Transaction, opts: FixRights, now = Date.now()): boolean {
    if (tx.type === 'Refund' || tx.status !== 'Paid') return false;
    if (opts.owner || opts.canEdit) return true;
    return isOwnFreshReceipt(tx, opts, now);
}

/** O'chira oladimi — «To'lovni o'chirish» ruxsati, ega yoki o'zining yangi cheki */
export function canDeletePayment(tx: Transaction, opts: FixRights, now = Date.now()): boolean {
    if (tx.type === 'Refund' || tx.status !== 'Paid') return false;
    return opts.owner || !!opts.canDelete || isOwnFreshReceipt(tx, opts, now);
}

function isOwnFreshReceipt(tx: Transaction, opts: FixRights, now: number): boolean {
    if (!opts.canTake || !tx.createdAt) return false;
    /* Tezkor tuzatish — faqat o'z cheki (server id bo'yicha ham tekshiradi) */
    if (tx.receivedByName && opts.me && tx.receivedByName.trim() !== opts.me.trim()) return false;
    const fresh = (now - new Date(tx.createdAt).getTime()) / 60000 <= QUICK_FIX_MINUTES;
    return fresh && String(tx.date || '').slice(0, 10) === todayISO();
}
