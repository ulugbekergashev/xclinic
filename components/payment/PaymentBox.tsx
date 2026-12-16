import React from 'react';
import { Plus, X } from 'lucide-react';
import { useLanguage, fill } from '../../context/LanguageContext';
import { formatMoney } from '../../utils/format';
import { PaymentType } from '../../utils/paymentMethods';
import { BoxState, BoxResult, BALANCE_TYPE, parseSom } from '../../shared/paymentTypes';

/* ─────────────────────────────────────────────────────────────────────────────
   YAGONA TO'LOV BLOKI (2026-11-29).

   Egasi: «nimaga bir xil emas to'lov tizimi? … dentacrmni ko'r degandim».
   Yangi xizmat oynasi (ServicePaymentModal) va qarz oynasi (ChargePaymentModal)
   ikki xil edi: boshqa tugma rangi, boshqa so'zlar, biriga chegirma, biriga
   «Yarmi/Hammasi». Endi ikkalasining pastki qismi — SHU blok, DentaCRM'dagi
   tartibda:
     1. Chegirma — Foiz / Summa (ruxsatdagi chegaragacha);
     2. To'lanayotgan summa ↔ qolgan qarz (Yarmi / Hammasi);
     3. Qanday olindi — klinika turlari, avans bo'lsa «Avansdan»;
        «+ Boshqa usul qo'shish» — asosiysiga qolgani tushadi;
     4. Naqd bo'lsa — «Berdi» va «Qaytim».
   Hisob — `shared/paymentTypes.ts` (computeBox), sinovlari bilan.
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    types: PaymentType[];
    value: BoxState;
    onChange: (v: BoxState) => void;
    result: BoxResult;
    gross: number;
    /** «Pul → Chegirma», % (ega — 100). 0 — chegirma qatori yo'q. */
    discountLimit: number;
    /** Bemorning avansi — bo'lsa «Avansdan» tugmasi chiqadi */
    balance?: number;
    disabled?: boolean;
}

const label = 'block text-xs font-semibold text-muted mb-1.5';
const input = 'h-10 rounded-xl border border-line bg-surface px-3 text-sm tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-emerald-500/40 focus:border-emerald-500 disabled:opacity-60';
export const payChip = (on: boolean) => `h-10 px-3.5 rounded-xl text-sm font-semibold border transition-colors disabled:opacity-50 ${on
    ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
    : 'bg-surface text-ink border-line hover:border-emerald-500'}`;

export const PaymentBox: React.FC<Props> = ({ types, value, onChange, result, gross, discountLimit, balance = 0, disabled }) => {
    const { t } = useLanguage();
    const set = (patch: Partial<BoxState>) => onChange({ ...value, ...patch });
    const all = balance > 0 ? [...types, BALANCE_TYPE] : types;
    const labelOf = (x: PaymentType) => (x.id === 'balance' ? `${t('pay.fromAdvance')} · ${formatMoney(balance)}` : x.label);
    const given = parseSom(value.given);
    const change = given - result.cashPart;
    const presets = [5, 10, 15, 20].filter(p => p <= discountLimit);
    const pickMain = (id: string) => set({
        typeId: id,
        /* Qo'shimcha usul asosiysi bilan bir xil bo'lib qolmasin */
        extras: value.extras.map(e => e.typeId === id ? { ...e, typeId: all.find(y => y.id !== id)?.id || e.typeId } : e),
    });

    return (
        <div className="space-y-4">
            {/* 1. Chegirma */}
            {discountLimit > 0 && (
                <div>
                    <p className={label}>
                        {t('pay.discount')}
                        {discountLimit < 100 && <span className="font-normal text-faint"> · {fill(t('pay.discountMax'), discountLimit)}</span>}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                        <div role="group" aria-label={t('pay.discountMode')} className="inline-flex rounded-xl border border-line overflow-hidden">
                            {(['pct', 'sum'] as const).map(m => (
                                <button key={m} type="button" aria-pressed={value.discount.mode === m} disabled={disabled}
                                    onClick={() => set({ discount: { mode: m, value: '' }, paid: null })}
                                    className={`h-10 px-3 text-sm font-semibold ${value.discount.mode === m ? 'bg-ink text-surface' : 'bg-surface text-muted hover:text-ink'}`}>
                                    {m === 'pct' ? t('pay.pct') : t('pay.sum')}
                                </button>
                            ))}
                        </div>
                        <input type="text" inputMode="numeric" value={value.discount.value} disabled={disabled || gross <= 0}
                            onChange={e => set({ discount: { ...value.discount, value: e.target.value.replace(/[^\d\s.,]/g, '') }, paid: null })}
                            aria-label={t('pay.discountValue')} placeholder="0" className={`${input} w-28`} />
                        {value.discount.mode === 'pct' && presets.map(p => (
                            <button key={p} type="button" disabled={disabled || gross <= 0}
                                onClick={() => set({ discount: { mode: 'pct', value: String(p) }, paid: null })}
                                className={`h-10 px-3 rounded-xl text-sm font-semibold border ${parseSom(value.discount.value) === p
                                    ? 'bg-ink text-surface border-ink' : 'bg-surface text-muted border-line hover:text-ink'}`}>
                                {p}%
                            </button>
                        ))}
                    </div>
                    {result.discount > 0 && (
                        <p className="mt-1.5 text-[13px] font-medium text-amber-800 dark:text-amber-300 tabular-nums">
                            {fill(t('pay.discountIs'), formatMoney(result.discount))}
                        </p>
                    )}
                </div>
            )}

            {/* 2. To'lanayotgan summa ↔ qolgan qarz */}
            <div>
                <label htmlFor="pay-amount" className={label}>{t('cpay.amountLabel')}</label>
                <div className="flex flex-wrap items-center gap-2">
                    <input id="pay-amount" inputMode="numeric" disabled={disabled}
                        value={formatMoney(result.paid)}
                        onChange={e => set({ paid: e.target.value.replace(/\D/g, '') })}
                        onFocus={e => e.currentTarget.select()}
                        className="w-44 h-12 px-3 text-xl font-black text-right tabular-nums border border-line rounded-xl bg-surface text-ink focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 disabled:opacity-60" />
                    <button type="button" disabled={disabled} onClick={() => set({ paid: String(Math.round(result.net / 2)) })} className={payChip(false)}>{t('cpay.half')}</button>
                    <button type="button" disabled={disabled} onClick={() => set({ paid: null })} className={payChip(false)}>{t('cpay.all')}</button>
                </div>
                <p className={`mt-1.5 text-sm font-semibold ${result.problem === 'over' ? 'text-red-600 dark:text-red-400'
                    : result.debt > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'}`}>
                    {result.problem === 'over' ? fill(t('cpay.over'), formatMoney(result.net))
                        : result.debt > 0 ? fill(t('cpay.leftAfter'), formatMoney(result.debt))
                            : t('cpay.closedAll')}
                </p>
            </div>

            {/* 3. Qanday olindi */}
            <div>
                <p className={label}>{t('advance.method')}</p>
                <div role="group" aria-label={t('advance.method')} className="flex flex-wrap gap-2">
                    {all.map(x => (
                        <button key={x.id} type="button" aria-pressed={value.typeId === x.id} disabled={disabled}
                            onClick={() => pickMain(x.id)} className={payChip(value.typeId === x.id)}>
                            {labelOf(x)}
                        </button>
                    ))}
                </div>
                {value.extras.map((p, i) => (
                    <div key={i} className="mt-2 flex flex-wrap items-center gap-2">
                        <select value={p.typeId} aria-label={t('pay.secondMethod')} disabled={disabled}
                            onChange={e => set({ extras: value.extras.map((x, j) => (j === i ? { ...x, typeId: e.target.value } : x)) })}
                            className="h-10 px-2 rounded-xl border border-line bg-surface text-sm text-ink">
                            {all.filter(x => x.id !== value.typeId).map(x => <option key={x.id} value={x.id}>{labelOf(x)}</option>)}
                        </select>
                        <input inputMode="numeric" value={p.amount} placeholder={t('pay.amount')} aria-label={t('pay.secondAmount')} disabled={disabled}
                            onChange={e => set({ extras: value.extras.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d\s]/g, '') } : x)) })}
                            className={`${input} w-36 text-right`} />
                        <button type="button" onClick={() => set({ extras: value.extras.filter((_, j) => j !== i) })}
                            aria-label={t('pay.removeSplit')} disabled={disabled}
                            className="w-9 h-9 grid place-items-center rounded-lg text-faint hover:text-red-600 hover:bg-elevated">
                            <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                    </div>
                ))}
                {value.extras.length > 0 && result.parts.length > 0 && (
                    <p className={`mt-1.5 text-[13px] ${result.problem === 'splitTooBig' ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-muted'}`}>
                        {result.parts.map(p => `${p.label}: ${formatMoney(p.amount)}`).join(' + ')}
                    </p>
                )}
                {value.extras.length < 2 && all.length > 1 && (
                    <button type="button" disabled={disabled || result.net <= 0}
                        onClick={() => set({ extras: [...value.extras, { typeId: all.find(x => x.id !== value.typeId && !value.extras.some(y => y.typeId === x.id))?.id || all[0].id, amount: '' }] })}
                        className="mt-2 inline-flex items-center gap-1 text-[13px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline disabled:opacity-40">
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" /> {t('cpay.addMethod')}
                    </button>
                )}
                {result.problem === 'balanceShort' && (
                    <p className="mt-1.5 text-[13px] font-semibold text-red-600 dark:text-red-400">{fill(t('pay.balanceShort'), formatMoney(balance))}</p>
                )}
            </div>

            {/* 4. Naqd — berdi / qaytim */}
            {result.cashPart > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                    <label className="flex items-center gap-2 text-sm text-muted">
                        {t('pay.given')}
                        <input type="text" inputMode="numeric" value={value.given} disabled={disabled}
                            onChange={e => set({ given: e.target.value.replace(/[^\d\s]/g, '') })}
                            aria-label={t('pay.given')} placeholder={formatMoney(result.cashPart)} className={`${input} w-36 text-right`} />
                    </label>
                    {given > 0 && (change >= 0 ? (
                        <p role="status" className="text-base text-ink">
                            {t('pay.change')}: <b className="text-2xl font-black tabular-nums text-emerald-700 dark:text-emerald-300">{formatMoney(change)}</b>
                        </p>
                    ) : (
                        <p role="status" className="text-sm font-semibold text-red-600 dark:text-red-400 tabular-nums">{fill(t('pay.short'), formatMoney(-change))}</p>
                    ))}
                </div>
            )}
        </div>
    );
};

/** Ikkala oynaning pastki qatori: jami va BITTA yashil tugma */
export const PayFooter: React.FC<{
    result: BoxResult; gross: number; busy: boolean; canSubmit: boolean;
    onCancel: () => void; onSubmit: () => void; icon: React.ReactNode;
}> = ({ result, gross, busy, canSubmit, onCancel, onSubmit, icon }) => {
    const { t } = useLanguage();
    return (
        <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-muted">
                    {t('payment.total')}
                    {result.discount > 0 && <span className="ml-1.5 line-through text-faint tabular-nums">{formatMoney(gross)}</span>}
                </p>
                <p data-testid="pay-net" className={`text-2xl font-black tabular-nums leading-tight ${result.paid > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-faint'}`}>
                    {formatMoney(result.paid)}
                </p>
                {result.paid > 0 && (
                    <p className="text-[13px] font-semibold text-ink truncate">
                        {result.parts.map(p => result.parts.length > 1 ? `${p.label} ${formatMoney(p.amount)}` : p.label).join(' + ')}
                    </p>
                )}
            </div>
            <button type="button" onClick={onCancel} disabled={busy}
                className="h-12 px-4 rounded-xl border border-line text-sm font-semibold text-ink hover:bg-elevated disabled:opacity-50">
                {t('common.cancel')}
            </button>
            <button type="button" onClick={onSubmit} disabled={busy || !canSubmit}
                className="inline-flex items-center gap-2 h-12 px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-600/50 text-white text-base font-bold shadow-sm">
                {/* Bitta yozuv ikkala oynada: summa bilan («60 000 qabul qilish») — kassir nimani olayotganini ko'radi */}
                {icon}{result.paid > 0 ? fill(t('cpay.accept'), formatMoney(result.paid)) : t('payment.accept')}
            </button>
        </div>
    );
};
