import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal, Button } from './Common';
import { useLanguage, fill } from '../context/LanguageContext';
import { formatMoney } from '../utils/format';

/* ─────────────────────────────────────────────────────────────────────────────
   SHIFOKOR ULUSHINI BERISH — NAQD + CLICK (klinika, 2026-12-22).

   «Berish bossa — Murtozoyevga berdi deb yopib yuboribdi. Qaysidir qismini
   Click qilib beramiz, qaysidir qismini naqd.» Ilgari ulush doim NAQD deb
   yozilardi va kassa yashigi Click bilan berilgan pulga ham kamayardi.

   Summa serverda hisoblanadi (`payableNow`), bu yerda faqat bo'linadi: bittasi
   yozilsa, ikkinchisi qolganiga to'ladi. Kassa yashigidan faqat naqd qismi
   ayriladi — Click xarajati yashikka tegmaydi (server, «Kassada qoldi»).
   ───────────────────────────────────────────────────────────────────────────── */

export interface PayoutPart { method: 'Cash' | 'Click'; amount: number }

interface Props {
    isOpen: boolean;
    name: string;
    total: number;
    busy: boolean;
    onClose: () => void;
    onConfirm: (parts: PayoutPart[]) => void;
}

const digits = (s: string) => s.replace(/\D/g, '');

/** Bitta maydon yozildi — ikkinchisi qolganiga to'ladi, summa jamidan oshmaydi */
export function splitRest(raw: string, total: number): { typed: string; rest: string } {
    const d = digits(raw);
    if (!d) return { typed: '', rest: String(total) };
    const n = Math.min(Number(d), total);
    return { typed: String(n), rest: String(total - n) };
}

export function payoutParts(cash: string, click: string): PayoutPart[] {
    return ([
        { method: 'Cash', amount: Number(cash) || 0 },
        { method: 'Click', amount: Number(click) || 0 },
    ] as PayoutPart[]).filter(p => p.amount > 0);
}

const inputCls = 'w-full h-11 rounded-xl border border-line bg-elevated px-3.5 text-sm text-ink tabular-nums outline-none focus:border-primary-500/50 focus:ring-4 focus:ring-primary-500/10';

export function SharePayoutDialog({ isOpen, name, total, busy, onClose, onConfirm }: Props) {
    const { t } = useLanguage();
    const [cash, setCash] = useState('');
    const [click, setClick] = useState('');

    useEffect(() => {
        if (!isOpen) return;
        setCash(String(total));
        setClick('0');
    }, [isOpen, total]);

    const parts = payoutParts(cash, click);
    const sum = parts.reduce((s, p) => s + p.amount, 0);
    const ready = total > 0 && sum === total && !busy;

    const onCash = (v: string) => { const r = splitRest(v, total); setCash(r.typed); setClick(r.rest); };
    const onClick = (v: string) => { const r = splitRest(v, total); setClick(r.typed); setCash(r.rest); };

    return (
        <Modal isOpen={isOpen} onClose={busy ? () => { } : onClose}
            title={fill(t('doctorshares.giveConfirm'), name, formatMoney(total))} className="max-w-md">
            <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (ready) onConfirm(parts); }}>
                <p className="text-sm text-muted">{t('payout.hint')}</p>
                <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                        <span className="block text-xs font-semibold text-muted mb-1.5">{t('ui.naqd')}</span>
                        <input type="text" inputMode="numeric" value={cash} disabled={busy}
                            onChange={e => onCash(e.target.value)} onFocus={e => e.target.select()}
                            aria-label={t('ui.naqd')} className={inputCls} />
                    </label>
                    <label className="block">
                        <span className="block text-xs font-semibold text-muted mb-1.5">Click / Payme</span>
                        <input type="text" inputMode="numeric" value={click} disabled={busy}
                            onChange={e => onClick(e.target.value)} onFocus={e => e.target.select()}
                            aria-label="Click / Payme" className={inputCls} />
                    </label>
                </div>
                <p className="text-[13px] text-muted" aria-live="polite">
                    {parts.length > 1
                        ? `${t('ui.naqd')}: ${formatMoney(parts[0].amount)} + Click: ${formatMoney(parts[1].amount)}`
                        : parts[0]?.method === 'Click' ? t('payout.allClick') : t('payout.allCash')}
                    {' · '}{t('payout.cashOnly')}
                </p>
                <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
                    <Button type="submit" disabled={!ready}>
                        {busy && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                        {t('doctorshares.give')}
                    </Button>
                </div>
            </form>
        </Modal>
    );
}
