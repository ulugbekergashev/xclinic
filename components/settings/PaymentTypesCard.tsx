/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOV TURLARI — Sozlamalar → Umumiy (2026-11-28, faqat ega).

   DentaCRM'dagi ro'yxat (egasi yoqtirgan): ikki ustunli kartochkalar,
   katakcha + rangli nuqta + nom, Naqd qulflangan, «Standartga qaytarish».
   Qo'shimcha — o'z nomi bilan tur qo'shish (masalan «Apelsin» → Onlayn).

   Kassadagi tugmalar shu ro'yxatdan. Hisob o'zgarmaydi: har tur besh
   toifadan biriga tegishli (`shared/paymentTypes.ts`).
   ───────────────────────────────────────────────────────────────────────────── */
import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Plus, Wallet, X } from 'lucide-react';
import { Card, Button } from '../Common';
import { Clinic } from '../../types';
import { api } from '../../services/api';
import { toast } from '../../services/toast';
import { useLanguage } from '../../context/LanguageContext';
import { getPaymentMethodColor } from '../../utils/paymentMethods';
import {
    PAYMENT_PRESETS, PAYMENT_BASES, DEFAULT_PAYMENT_ON, MAX_CUSTOM_TYPES, MAX_LABEL,
    normalizePaymentTypes, PaymentBase, PaymentType,
} from '../../shared/paymentTypes';

interface Props {
    clinic: Clinic | null | undefined;
    onSaved?: () => void;
}

export function PaymentTypesCard({ clinic, onSaved }: Props) {
    const { t } = useLanguage();
    const initial = useMemo(() => normalizePaymentTypes(clinic?.paymentMethods ?? null), [clinic?.paymentMethods]);
    const [on, setOn] = useState<string[]>(initial.on);
    const [custom, setCustom] = useState<PaymentType[]>(initial.custom);
    const [name, setName] = useState('');
    const [base, setBase] = useState<PaymentBase>('Click');
    const [saving, setSaving] = useState(false);

    useEffect(() => { setOn(initial.on); setCustom(initial.custom); }, [initial]);

    const toggle = (id: string) => {
        if (id === 'cash') return;
        setOn(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };
    const addCustom = () => {
        const label = name.trim().slice(0, MAX_LABEL);
        if (!label || custom.length >= MAX_CUSTOM_TYPES) return;
        const id = `c${Date.now().toString(36)}`;
        setCustom(prev => [...prev, { id, label, base, custom: true }]);
        setOn(prev => [...prev, id]);
        setName('');
    };
    const removeCustom = (id: string) => {
        setCustom(prev => prev.filter(c => c.id !== id));
        setOn(prev => prev.filter(x => x !== id));
    };

    const save = async () => {
        if (!clinic?.id) return;
        setSaving(true);
        try {
            await api.patientDocs.setPaymentTypes(clinic.id, {
                on, custom: custom.map(c => ({ id: c.id, label: c.label, base: c.base })),
            });
            toast.success(t('ptypes.saved'));
            onSaved?.();
        } catch (e: any) {
            toast.error(e?.data?.error || e?.message || t('ptypes.failed'));
        } finally { setSaving(false); }
    };

    const item = (x: PaymentType) => {
        const checked = on.includes(x.id);
        const locked = x.id === 'cash';
        return (
            <label key={x.id}
                className={`flex items-center gap-3 px-3.5 h-12 rounded-xl border cursor-pointer transition-colors ${checked
                    ? 'border-primary-300 bg-primary-50/60 dark:border-primary-800 dark:bg-primary-900/20'
                    : 'border-line bg-surface hover:border-primary-300'} ${locked ? 'cursor-default' : ''}`}>
                <input type="checkbox" checked={checked} disabled={locked} onChange={() => toggle(x.id)}
                    className="w-4 h-4 rounded border-line text-primary-600 shrink-0" />
                <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: getPaymentMethodColor(x.base) }} />
                <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink truncate">{x.label}</span>
                    {(() => {
                        /* Toifa nomi tur nomi bilan bir xil bo'lsa («Sug'urta») — takrorlanmaydi */
                        const sub = locked ? t('ptypes.cashLocked') : t(`ptypes.base.${x.base}` as any);
                        return sub !== x.label && <span className="block text-[11px] text-faint truncate">{sub}</span>;
                    })()}
                </span>
                {locked && <Lock className="w-3.5 h-3.5 text-faint shrink-0" aria-hidden="true" />}
                {x.custom && (
                    <button type="button" onClick={(e) => { e.preventDefault(); removeCustom(x.id); }}
                        aria-label={`${t('ptypes.remove')}: ${x.label}`}
                        className="w-7 h-7 grid place-items-center rounded-lg text-faint hover:text-red-600 hover:bg-elevated shrink-0">
                        <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                )}
            </label>
        );
    };

    return (
        <Card className="p-6 space-y-4">
            <div>
                <p className="flex items-center gap-2 text-sm font-bold text-ink">
                    <Wallet className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" /> {t('ptypes.title')}
                </p>
                <p className="text-xs text-muted mt-0.5">{t('ptypes.hint')}</p>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
                {PAYMENT_PRESETS.map(item)}
                {custom.map(item)}
            </div>

            {custom.length < MAX_CUSTOM_TYPES && (
                <div className="flex flex-wrap items-end gap-2">
                    <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                        {t('ptypes.customName')}
                        <input value={name} onChange={e => setName(e.target.value)} maxLength={MAX_LABEL}
                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }}
                            placeholder="Apelsin"
                            className="h-10 w-48 px-3 rounded-xl border border-line bg-surface text-sm text-ink focus:ring-2 focus:ring-primary-500" />
                    </label>
                    <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                        {t('ptypes.customBase')}
                        <select value={base} onChange={e => setBase(e.target.value as PaymentBase)}
                            className="h-10 px-3 rounded-xl border border-line bg-surface text-sm text-ink">
                            {PAYMENT_BASES.filter(b => b !== 'Cash').map(b => (
                                <option key={b} value={b}>{t(`ptypes.base.${b}` as any)}</option>
                            ))}
                        </select>
                    </label>
                    <button type="button" onClick={addCustom} disabled={!name.trim()}
                        className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-line text-sm font-semibold text-ink hover:bg-elevated disabled:opacity-40">
                        <Plus className="w-4 h-4" aria-hidden="true" /> {t('ptypes.add')}
                    </button>
                </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button type="button" onClick={save} disabled={saving}>{t('ptypes.save')}</Button>
                <button type="button" onClick={() => { setOn([...DEFAULT_PAYMENT_ON]); setCustom([]); }}
                    className="h-10 px-3 text-sm font-medium text-muted hover:text-ink underline underline-offset-2">
                    {t('ptypes.reset')}
                </button>
            </div>
        </Card>
    );
}
