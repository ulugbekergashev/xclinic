import React, { useEffect, useMemo, useRef } from 'react';
import { ArrowUp, ArrowDown, Minus, Barcode, Printer, ShieldCheck, Trash2, X } from 'lucide-react';
import { LabOrder, LabOrderItem, LabResultRow } from '../../types';
import { useLanguage, fill } from '../../context/LanguageContext';
import { SendDocButton } from '../SendDocButton';
import { confirmAction } from '../../services/confirm';

/* ─────────────────────────────────────────────────────────────────────────────
   NATIJALAR OYNASI — laborant raqam kiritadi, boshqalar ko'radi va chop etadi.

   2026-11-29 (laborant maslahati bo'yicha):
     · Enter keyingi maydonga o'tkazadi, oxirgisida saqlaydi — qo'l
       klaviaturadan ketmaydi (ilgari faqat Tab ishlardi);
     · baho YOZISH PAYTIDA ko'rinadi (ilgari faqat saqlangandan keyin, va
       tahrir qilinganda eski baho yangi raqam yonida qolardi);
     · birinchi bo'sh maydonga o'zi turadi;
     · saqlanmagan raqam bor bo'lsa, yopishdan oldin so'raydi;
     · natija kiritish huquqi bo'lmasa — maydonlar faqat o'qish uchun va
       «Saqlash» yo'q (ilgari registrator bosib, server 403 qaytarardi);
     · tasdiq talab qilinsa, tasdiqlanmagan natija chop ham etilmaydi
       (ilgari Telegram yopiq edi-yu, qog'oz chiqib ketardi).
   ───────────────────────────────────────────────────────────────────────────── */

export type LabResultsView = LabOrder & {
    items: LabOrderItem[];
    patientSex?: string | null;
    patientAge?: number | null;
};

interface Props {
    order: LabResultsView;
    draft: Record<string, string>;
    setDraft: React.Dispatch<React.SetStateAction<Record<string, string>>>;
    saving: boolean;
    verifying: boolean;
    error: string;
    canEnter: boolean;
    canDelete: boolean;
    canVerify: boolean;
    onClose: () => void;
    onSave: () => void;
    onVerify: () => void;
    onDelete: () => void;
    onLabel: () => void;
    onPrint: () => void;
}

const FLAG_ICON: Record<string, React.ElementType> = { High: ArrowUp, Low: ArrowDown, Normal: Minus };
const FLAG_CLS: Record<string, string> = {
    High: 'text-red-600 dark:text-red-400',
    Low: 'text-blue-600 dark:text-blue-400',
    Normal: 'text-faint',
};

/** Norma matni: "120–150" yoki matnli norma */
const refText = (p: LabResultRow) => {
    if (p.refText) return p.refText;
    if (p.refLow != null && p.refHigh != null) return `${p.refLow}–${p.refHigh}`;
    if (p.refHigh != null) return `< ${p.refHigh}`;
    if (p.refLow != null) return `> ${p.refLow}`;
    return '—';
};

/** Baho kiritilayotgan raqamdan — server `flagFor` bilan bir xil qoida.
 *  Raqam emas yoki norma raqamli emas — saqlangan baho (o'zgarmagan bo'lsa). */
const liveFlag = (value: string, p: LabResultRow): string | null => {
    const raw = String(value ?? '').trim();
    if (!raw) return null;
    const n = Number(raw.replace(',', '.'));
    if (isNaN(n) || (p.refLow == null && p.refHigh == null)) {
        return raw === String(p.value ?? '').trim() ? (p.flag || null) : null;
    }
    if (p.refLow != null && n < p.refLow) return 'Low';
    if (p.refHigh != null && n > p.refHigh) return 'High';
    return 'Normal';
};

export const LabResultsModal: React.FC<Props> = ({
    order, draft, setDraft, saving, verifying, error, canEnter, canDelete, canVerify,
    onClose, onSave, onVerify, onDelete, onLabel, onPrint,
}) => {
    const { t } = useLanguage();
    const inputs = useRef<(HTMLInputElement | null)[]>([]);

    const rows = useMemo(() => order.items.flatMap(item =>
        (item.parameters || []).map(p => ({ item, p, key: `${item.id}:${p.parameterId}` }))), [order]);

    const savedOf = (key: string) => {
        const row = rows.find(r => r.key === key);
        return String(row?.p.value ?? '').trim();
    };
    const dirty = canEnter && Object.entries(draft).some(([k, v]) => String(v ?? '').trim() !== savedOf(k));

    const hasSavedResults = rows.some(r => String(r.p.value ?? '').trim() !== '');
    const allSaved = rows.length > 0 && rows.every(r => String(r.p.value ?? '').trim() !== '');
    const verifyBlocks = !!order.verifyRequired && !order.verifiedAt;

    // Birinchi bo'sh maydon — laborant darhol yozishni boshlaydi
    useEffect(() => {
        if (!canEnter) return;
        const first = rows.findIndex(r => !String(draft[r.key] ?? '').trim());
        inputs.current[first >= 0 ? first : 0]?.focus();
        // faqat oyna ochilganda yoki boshqa yo'llanmaga o'tilganda
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [order.id]);

    const close = async () => {
        if (dirty && !await confirmAction({ title: t('lab.unsavedClose'), confirmLabel: t('common.close') })) return;
        onClose();
    };

    const onKey = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const next = inputs.current[index + 1];
        if (next) next.focus();
        else if (!saving) onSave();
    };

    let index = -1;
    return (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={close}>
            <div role="dialog" aria-modal="true" aria-labelledby="lab-results-title"
                className="bg-surface sm:rounded-xl w-full max-w-4xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="px-5 py-4 border-b border-line flex items-center gap-3">
                    <div className="min-w-0">
                        <h3 id="lab-results-title" className="font-semibold text-ink truncate">{order.patientName}</h3>
                        <p className="text-xs text-muted">
                            {order.patientSex === 'Male' ? t('ui.erkak') : order.patientSex === 'Female' ? t('ui.ayol') : t('laborders.jins_korsatilmagan')}
                            {order.patientAge != null ? ` ${fill(t('laborders.x_yosh'), order.patientAge)}` : ''}
                            {' '}{t('laborders.normalar_shu_bemorga_moslangan')}
                        </p>
                        {(order.sampleCode || order.verifyRequired) && (
                            <p className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                                {order.sampleCode && <span className="text-faint tabular-nums">№ {order.sampleCode}</span>}
                                {order.verifiedAt ? (
                                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                        <ShieldCheck className="w-3.5 h-3.5" />
                                        {fill(t('lab.verify.done'), order.verifiedByName || '—')}
                                    </span>
                                ) : order.verifyRequired && order.status === 'Completed' ? (
                                    <span className="font-semibold text-amber-700 dark:text-amber-400">{t('lab.verify.waitingHint')}</span>
                                ) : null}
                            </p>
                        )}
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                        <button type="button" aria-label={t('lab.label.print')} title={t('lab.label.print')} onClick={onLabel}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
                            <Barcode className="w-5 h-5" />
                        </button>
                        <button type="button" aria-label={t('common.print')} onClick={onPrint}
                            disabled={!hasSavedResults || verifyBlocks}
                            title={!hasSavedResults ? t('laborders.print_no_results') : verifyBlocks ? t('lab.verify.sendBlocked') : t('common.print')}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-faint hover:text-ink hover:bg-elevated disabled:opacity-40 disabled:cursor-not-allowed">
                            <Printer className="w-5 h-5" />
                        </button>
                        <SendDocButton kind="lab" id={order.id} patientId={order.patientId} size="md"
                            disabled={!hasSavedResults || verifyBlocks}
                            disabledReason={!hasSavedResults ? t('laborders.print_no_results') : t('lab.verify.sendBlocked')} />
                        <button type="button" onClick={close} aria-label={t('common.close')}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                <div className="p-5 overflow-y-auto flex-1 space-y-6">
                    {order.items.map(item => (
                        <div key={item.id}>
                            <h4 className="font-semibold text-ink mb-2">{item.testName}</h4>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="text-left text-xs text-muted border-b border-line">
                                            <th className="pb-2 pr-3 font-medium">{t('lab.parameter')}</th>
                                            <th className="pb-2 pr-3 font-medium w-32">{t('lab.result')}</th>
                                            <th className="pb-2 pr-3 font-medium w-20">{t('lab.unit')}</th>
                                            <th className="pb-2 pr-3 font-medium w-28">{t('lab.reference')}</th>
                                            <th className="pb-2 font-medium w-24">{t('lab.flag')}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-line/60">
                                        {(item.parameters || []).map(p => {
                                            index += 1;
                                            const i = index;
                                            const key = `${item.id}:${p.parameterId}`;
                                            const value = draft[key] ?? '';
                                            const flag = liveFlag(value, p);
                                            const FlagIcon = flag ? FLAG_ICON[flag] : null;
                                            const off = flag === 'High' || flag === 'Low';
                                            return (
                                                <tr key={p.parameterId}>
                                                    <td className="py-2 pr-3 text-ink">{p.name}</td>
                                                    <td className="py-2 pr-3">
                                                        <input
                                                            ref={el => { inputs.current[i] = el; }}
                                                            value={value}
                                                            readOnly={!canEnter}
                                                            /* Normasi raqam bo'lmagan ko'rsatkich — «manfiy», «topilmadi» */
                                                            inputMode={p.refLow == null && p.refHigh == null ? 'text' : 'decimal'}
                                                            aria-label={`${item.testName} — ${p.name}`}
                                                            onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                                                            onKeyDown={e => onKey(e, i)}
                                                            className={`w-full h-9 px-2 border rounded-lg bg-surface text-sm tabular-nums focus:ring-2 focus:ring-primary-500 read-only:bg-elevated read-only:focus:ring-0 ${off
                                                                ? 'border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 font-semibold'
                                                                : 'border-line text-ink'}`}
                                                        />
                                                    </td>
                                                    <td className="py-2 pr-3 text-muted">{p.unit || '—'}</td>
                                                    <td className="py-2 pr-3 text-muted tabular-nums">{refText(p)}</td>
                                                    <td className="py-2">
                                                        {flag && FlagIcon ? (
                                                            <span className={`inline-flex items-center gap-1 text-xs font-medium ${FLAG_CLS[flag]}`}>
                                                                <FlagIcon className="w-3.5 h-3.5" />
                                                                {flag === 'High' ? t('laborders.yuqori') : flag === 'Low' ? t('laborders.past') : t('lab.reference')}
                                                            </span>
                                                        ) : <span className="text-xs text-faint">—</span>}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    ))}
                    {canEnter && rows.length > 0 && <p className="text-xs text-faint">{t('lab.enterHint')}</p>}
                </div>

                {/* Xato oynaning o'zida — sahifadagi banner oyna ostida qolardi */}
                {error && (
                    <p role="alert" className="mx-5 mt-3 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                )}
                <div className="px-5 py-4 border-t border-line flex flex-wrap items-center justify-end gap-2">
                    {canDelete && (
                        <button type="button" onClick={onDelete}
                            className="mr-auto inline-flex items-center gap-1.5 h-10 px-3 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg">
                            <Trash2 className="w-4 h-4" /> {t('laborders.deleteOrder')}
                        </button>
                    )}
                    {canVerify && order.verifyRequired && allSaved && !order.verifiedAt && (
                        <button type="button" onClick={onVerify} disabled={verifying || saving}
                            className="inline-flex items-center gap-1.5 h-10 px-4 border border-emerald-600 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-900/20 rounded-lg text-sm font-medium hover:bg-emerald-100 disabled:opacity-50">
                            <ShieldCheck className="w-4 h-4" /> {t('lab.verify.action')}
                        </button>
                    )}
                    {/* Hammasi saqlandi — keyingi qadam bemorga qog'oz berish (2026-12-21) */}
                    {allSaved && !dirty && !verifyBlocks && (
                        <button type="button" onClick={onPrint}
                            className="order-last inline-flex items-center gap-1.5 h-10 px-4 bg-emerald-600 text-white rounded-lg text-sm font-semibold hover:bg-emerald-700">
                            <Printer className="w-4 h-4" /> {t('lab.printResult')}
                        </button>
                    )}
                    {canEnter && (
                        <button type="button" onClick={onSave} disabled={saving}
                            className={allSaved && !dirty && !verifyBlocks
                                ? 'h-10 px-4 border border-line bg-surface text-ink rounded-lg text-sm font-medium hover:bg-elevated disabled:opacity-50'
                                : 'h-10 px-4 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50'}>
                            {saving ? t('ui.saqlanmoqda_2') : t('laborders.natijalarni_saqlash')}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

export default LabResultsModal;
