import React, { useMemo } from 'react';
import { Plus, X } from 'lucide-react';
import { useLanguage, fill } from '../../context/LanguageContext';
import { formatMoney } from '../../utils/format';
import { PaymentType } from '../../utils/paymentMethods';

/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOV USULI, BO'LIB TO'LASH, CHEGIRMA, QAYTIM (2026-11-28).

   DentaCRM va kassa tizimlaridan olingan eng yaxshisi — lekin YANGI MAJBURIY
   QADAMSIZ: oddiy to'lov ilgarigidek «xizmat → usul → qabul qilish».
     · usul — klinika yoqqan turlar (Sozlamalar → To'lov turlari), tanlangani
       to'q rangda (ilgari xira ramka edi va kassir ko'rmay qolardi);
     · «+ Boshqa usul» — naqd + karta: ikkinchisiga summa yoziladi, birinchisiga
       qoldiq o'zi tushadi;
     · «+ Chegirma» — % yoki so'm, tez tugmalar; ruxsatlardagi chegaradan oshmaydi
       (server ham shuni tekshiradi);
     · naqd bo'lsa — «Berdi» va katta «Qaytim».
   ───────────────────────────────────────────────────────────────────────────── */

export { EMPTY_PAY, discountOf, partsOf } from '../../shared/paymentTypes';
export type { PayState, PayPart } from '../../shared/paymentTypes';
import { PayState, discountOf, partsOf, parseSom as num } from '../../shared/paymentTypes';

interface Props {
    types: PaymentType[];
    value: PayState;
    onChange: (v: PayState) => void;
    gross: number;
    /** «Pul → Chegirma» chegarasi, %. 0 — tugma ko'rinmaydi. */
    discountLimit: number;
    /** Qatorlarga taqsimlab bo'ladigan eng katta chegirma (so'm) */
    maxDiscount?: number;
    disabled?: boolean;
}

export const PayMethodPanel: React.FC<Props> = ({ types, value, onChange, gross, discountLimit, maxDiscount = Infinity, disabled }) => {
    const { t } = useLanguage();
    const set = (patch: Partial<PayState>) => onChange({ ...value, ...patch });
    const discount = discountOf(gross, value.discount, discountLimit, maxDiscount);
    const net = gross - discount;
    const parts = useMemo(() => partsOf(net, value, types), [net, value, types]);
    const cashPart = parts.filter(p => p.method === 'Cash').reduce((s, p) => s + p.amount, 0);
    const given = num(value.given);
    const change = given - cashPart;
    const presets = [5, 10, 15, 20].filter(p => p <= discountLimit);

    const tile = (x: PaymentType, on: boolean, onClick: () => void, small = false) => (
        <button key={x.id} type="button" onClick={onClick} aria-pressed={on} disabled={disabled}
            className={`${small ? 'h-9 px-3 text-[13px]' : 'h-11 px-3.5 text-sm'} rounded-xl font-semibold border transition-colors disabled:opacity-50 ${on
                ? 'bg-primary-600 text-white border-primary-600 shadow-sm'
                : 'bg-surface text-ink border-line hover:border-primary-400'}`}>
            {x.label}
        </button>
    );
    const linkBtn = 'inline-flex items-center gap-1 text-[13px] font-semibold text-primary-700 dark:text-primary-300 hover:underline disabled:opacity-40';
    const input = 'h-10 rounded-xl border border-line bg-surface px-3 text-sm tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-primary-500/40';

    return (
        <div className="space-y-3">
            <div>
                <p className="text-xs font-semibold text-muted mb-1.5">{t('advance.method')}</p>
                <div role="group" aria-label={t('advance.method')} className="flex flex-wrap gap-2">
                    {types.map(x => tile(x, value.typeId === x.id, () => set({
                        typeId: x.id,
                        /* Ikkinchi usul asosiysi bilan bir xil bo'lib qolmasin */
                        ...(value.split?.typeId === x.id
                            ? { split: { ...value.split, typeId: types.find(y => y.id !== x.id)?.id || '' } } : {}),
                    })))}
                </div>
            </div>

            {/* Ikkinchi usul */}
            {value.split ? (
                <div data-testid="pay-split" className="rounded-xl border border-line p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-muted">{t('pay.secondMethod')}</p>
                        <button type="button" onClick={() => set({ split: null })} disabled={disabled}
                            aria-label={t('pay.removeSplit')} className="w-7 h-7 grid place-items-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
                            <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {types.filter(x => x.id !== value.typeId).map(x =>
                            tile(x, value.split!.typeId === x.id, () => set({ split: { ...value.split!, typeId: x.id } }), true))}
                    </div>
                    <label className="flex items-center gap-2 text-sm text-muted">
                        {t('pay.amount')}
                        <input type="text" inputMode="numeric" value={value.split.amount} disabled={disabled}
                            onChange={e => set({ split: { ...value.split!, amount: e.target.value } })}
                            aria-label={t('pay.secondAmount')} className={`${input} w-36`} />
                    </label>
                    {parts.length > 1 && (
                        <p className="text-[13px] text-muted">
                            {parts.map(p => `${p.label}: ${formatMoney(p.amount)}`).join(' + ')}
                        </p>
                    )}
                </div>
            ) : null}

            {/* Chegirma */}
            {value.discount && discountLimit > 0 && (
                <div data-testid="pay-discount" className="rounded-xl border border-line p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-muted">
                            {t('pay.discount')}{discountLimit < 100 && <span className="font-normal text-faint"> · {fill(t('pay.discountMax'), discountLimit)}</span>}
                        </p>
                        <button type="button" onClick={() => set({ discount: null })} disabled={disabled}
                            aria-label={t('pay.removeDiscount')} className="w-7 h-7 grid place-items-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
                            <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        {presets.map(p => (
                            <button key={p} type="button" disabled={disabled}
                                aria-pressed={value.discount!.mode === 'pct' && num(value.discount!.value) === p}
                                onClick={() => set({ discount: { mode: 'pct', value: String(p) } })}
                                className={`h-9 px-3 rounded-lg text-[13px] font-semibold border ${value.discount!.mode === 'pct' && num(value.discount!.value) === p
                                    ? 'bg-ink text-surface border-ink' : 'bg-surface text-ink border-line hover:border-primary-400'}`}>
                                {p}%
                            </button>
                        ))}
                        <div role="group" aria-label={t('pay.discountMode')} className="inline-flex rounded-lg bg-elevated/70 p-0.5 ml-1">
                            {(['pct', 'sum'] as const).map(m => (
                                <button key={m} type="button" aria-pressed={value.discount!.mode === m} disabled={disabled}
                                    onClick={() => set({ discount: { mode: m, value: '' } })}
                                    className={`h-8 px-2.5 rounded-md text-[13px] ${value.discount!.mode === m ? 'bg-surface shadow-sm font-semibold text-ink' : 'text-muted'}`}>
                                    {m === 'pct' ? '%' : t('ui.som')}
                                </button>
                            ))}
                        </div>
                        <input type="text" inputMode="numeric" value={value.discount.value} disabled={disabled}
                            onChange={e => set({ discount: { ...value.discount!, value: e.target.value } })}
                            aria-label={t('pay.discountValue')} className={`${input} w-28`} />
                    </div>
                    {discount > 0 && (
                        <p className="text-[13px] font-medium text-emerald-700 dark:text-emerald-300 tabular-nums">
                            {fill(t('pay.discountIs'), formatMoney(discount))}
                        </p>
                    )}
                </div>
            )}

            {(!value.split || (!value.discount && discountLimit > 0)) && (
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {!value.split && types.length > 1 && (
                        <button type="button" className={linkBtn} disabled={disabled || gross <= 0}
                            onClick={() => set({ split: { typeId: types.find(x => x.id !== value.typeId)?.id || '', amount: '' } })}>
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('pay.addSplit')}
                        </button>
                    )}
                    {!value.discount && discountLimit > 0 && (
                        <button type="button" className={linkBtn} disabled={disabled || gross <= 0}
                            onClick={() => set({ discount: { mode: 'pct', value: '' } })}>
                            <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('pay.addDiscount')}
                        </button>
                    )}
                </div>
            )}

            {/* Naqd — berdi / qaytim */}
            {cashPart > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm text-muted">
                        {t('pay.given')}
                        <input type="text" inputMode="numeric" value={value.given} disabled={disabled}
                            onChange={e => set({ given: e.target.value })}
                            aria-label={t('pay.given')} placeholder={formatMoney(cashPart)} className={`${input} w-36`} />
                    </label>
                    {given > 0 && (
                        change >= 0 ? (
                            <p role="status" className="text-base text-ink">
                                {t('pay.change')}: <b className="text-2xl font-black tabular-nums text-emerald-700 dark:text-emerald-300">{formatMoney(change)}</b>
                            </p>
                        ) : (
                            <p role="status" className="text-sm font-semibold text-red-600 dark:text-red-400 tabular-nums">
                                {fill(t('pay.short'), formatMoney(-change))}
                            </p>
                        )
                    )}
                </div>
            )}
        </div>
    );
};
