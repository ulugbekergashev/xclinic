import React, { useState } from 'react';
import { Service } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { formatNumber } from '../../utils/format';
import { ADULT_TEETH_ROWS, CHILD_TEETH_ROWS } from '../../shared/teeth';

/* TISH XARITASI — stomatologiya qabulida xizmat bosilganda ochiladi
   (klinika so'rovi 2026-12-16: «qancha tishga qilsa, shuncha narxi
   ko'paysin»). Tishlar belgilanadi, pastda «3 × 150 000 = 450 000».
   Tish tanlanmasa — xizmat bir marta qo'shiladi (konsultatsiya kabi).
   Raqamlar FDI bo'yicha, bemorga qarab: chap tomonda bemorning o'ng jag'i. */

const toothCls = (on: boolean) =>
    `h-9 min-w-0 rounded-md border text-[12px] font-bold tabular-nums transition-colors ${on
        ? 'border-primary-600 bg-primary-600 text-white'
        : 'border-line bg-surface text-ink hover:border-primary-400'}`;

export const ToothPicker: React.FC<{
    service: Service; busy: boolean;
    onAdd: (teeth: number[]) => void;
    onCancel: () => void;
}> = ({ service, busy, onAdd, onCancel }) => {
    const { t } = useLanguage();
    const [child, setChild] = useState(false);
    const [picked, setPicked] = useState<number[]>([]);
    const toggle = (n: number) => setPicked(p => p.includes(n) ? p.filter(x => x !== n) : [...p, n]);
    const rows = child ? CHILD_TEETH_ROWS : ADULT_TEETH_ROWS;
    const count = picked.length;
    const total = service.price * Math.max(1, count);

    return (
        <div className="rounded-xl border border-primary-200 dark:border-primary-800 bg-primary-50/40 dark:bg-primary-900/10 p-3 space-y-3">
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold text-ink truncate">{service.name}</p>
                    <p className="text-xs text-muted">{t('teeth.hint')}</p>
                </div>
                <div role="group" aria-label={t('teeth.kind')} className="flex shrink-0 rounded-lg border border-line overflow-hidden text-xs font-semibold">
                    {[false, true].map(isChild => (
                        <button key={String(isChild)} type="button" aria-pressed={child === isChild}
                            onClick={() => { setChild(isChild); setPicked([]); }}
                            className={`px-2.5 h-8 ${child === isChild ? 'bg-primary-600 text-white' : 'bg-surface text-muted'}`}>
                            {isChild ? t('teeth.child') : t('teeth.adult')}
                        </button>
                    ))}
                </div>
            </div>

            <div className="overflow-x-auto -mx-1 px-1">
                <div className="min-w-[520px] space-y-1.5">
                    {rows.map((row, ri) => (
                        <div key={ri} role="group" aria-label={ri === 0 ? t('teeth.upper') : t('teeth.lower')}
                            className="grid gap-1" style={{ gridTemplateColumns: `repeat(${row.length}, minmax(0, 1fr))` }}>
                            {row.map((n, i) => (
                                <button key={n} type="button" aria-pressed={picked.includes(n)} onClick={() => toggle(n)}
                                    className={`${toothCls(picked.includes(n))} ${i === row.length / 2 ? 'ml-1.5' : ''}`}>
                                    {n}
                                </button>
                            ))}
                        </div>
                    ))}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-ink tabular-nums mr-auto">
                    {count > 0
                        ? <>{count} × {formatNumber(service.price)} = <b>{formatNumber(total)} {t('ui.som')}</b></>
                        : <span className="text-muted">{t('teeth.none')}</span>}
                </p>
                <button type="button" onClick={onCancel} className="px-3 py-2 text-sm font-medium text-muted hover:text-ink">
                    {t('common.cancel')}
                </button>
                <button type="button" disabled={busy}
                    onClick={() => onAdd([...picked].sort((a, b) => a - b))}
                    className="px-4 py-2 bg-primary-600 text-white rounded-xl text-sm font-bold hover:bg-primary-700 disabled:opacity-50">
                    {count > 0 ? `${t('teeth.add')} · ${formatNumber(total)}` : t('teeth.addOnce')}
                </button>
            </div>
        </div>
    );
};
