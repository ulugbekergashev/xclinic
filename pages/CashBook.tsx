import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { useLanguage, fill } from '../context/LanguageContext';
import { formatFullName } from '../utils/format';
import {
    Wallet, Banknote, CreditCard,
    TrendingDown, CalendarDays, AlertCircle, Coins, Lock, LockOpen, Check,
    Loader2, Printer, Trash2, ArrowDownToLine, Undo2, ListOrdered, Pencil, History, ChevronDown, Search,
} from 'lucide-react';
import { Card, Button, Modal, Input, Select } from '../components/Common';
import { ServicePaymentModal } from '../components/ServicePaymentModal';
import { ChargePaymentModal } from '../components/ChargePaymentModal';
import { PayQueue, PayGroup } from '../components/PayQueue';
import { KassaToolbar } from '../components/cashbook/KassaToolbar';
import { KpiStrip } from '../components/report/shared';
import {
    Transaction, Expense, ExpenseCategory, Doctor, Clinic, Patient, Appointment,
    CashRegisterDay, CashMovement, CashMovementType, CashAuditLog, PaymentMethod,
    EXPENSE_CATEGORY_LABELS, CASH_MOVEMENT_LABELS, VisitCharge, PendingPatient, Department, Service, UserRole,
} from '../types';
import { ReceiptModal } from '../components/ReceiptModal';
import { PaymentFixModal, canFixPayment } from '../components/finance/PaymentFixModal';
import {
    buildCashBookDay,
    buildCashBookMonth,
    computeOpeningCash,
    getClosureStatus,
    getShiftWindows,
    formatDateLabel,
    shiftDate,
    shiftMonth,
    CashBookTotals,
} from '../utils/cashbook';
import { exportCashBookDay, exportCashBookMonth } from '../utils/cashbookExport';
import { PAYMENT_METHODS, EXPENSE_PAYMENT_METHODS, INCOMING_PAYMENT_METHODS, getPaymentMethodLabel } from '../utils/paymentMethods';
import { formatDateToISO, dayKey } from '../utils/dateUtils';
import { api } from '../services/api';
import { permsFor } from '../utils/accessControl';

// Kassada kundalik chiqimlar yoziladi. Oylik va shifokor ulushi ataylab yo'q —
// ular oyda bir marta, murakkab hisob-kitob bilan Hisobot tabida rasmiylashtiriladi.
const KASSA_EXPENSE_CATEGORIES: ExpenseCategory[] = ['Other', 'Inventory', 'Lab', 'Rent', 'Utilities'];
/** Registrator yozadigan mayda naqd xarajat toifalari — server bilan bir xil */
const RECEPTION_EXPENSE_CATEGORIES: ExpenseCategory[] = ['Other', 'Inventory', 'Utilities'];

export interface CashCloseArgs {
    date: string;
    shift?: number;
    openingCash?: number;
    countedCash: number;
    expectedCash: number;
    countedCard?: number | null;
    expectedCard?: number | null;
    countedClick?: number | null;
    expectedClick?: number | null;
    note?: string;
}

interface CashBookProps {
    transactions: Transaction[];
    expenses: Expense[];
    doctors: Doctor[];
    currentClinic?: Clinic | null;
    onPatientClick?: (patientId: string) => void;
    closures?: CashRegisterDay[];
    /** Yopilgan kunni qayta ochish — faqat klinika admini */
    canReopen?: boolean;
    onCloseDay?: (payload: CashCloseArgs) => Promise<any>;
    onReopenDay?: (date: string, shift?: number) => Promise<void>;
    /** `FinanceHub` ichida ochilganda — o'z sarlavhasini ko'rsatmaydi */
    embedded?: boolean;
    // Kassaga pul kiritish / chiqarish
    patients?: Patient[];
    appointments?: Appointment[];
    /* `Service` — YAGONA HAQIQAT MANBAI (`types.ts`). Bu yerda uning
       qisqartirilgan nusxasi yozilgan edi va undan `id` tushib qolgandi:
       natijada to'lov oynasi xizmatni katalogga bog'lay olmasdi, ya'ni
       shifokor ulushi va xizmat bo'yicha hisobot ishlamasdi. Turning
       nusxasi har doim asl bilan ajralib ketadi — shuning uchun asl turi. */
    services?: Service[];
    clinicId?: string;
    onAddTransaction?: (tx: Omit<Transaction, 'id' | 'clinicId'>) => Promise<any>;
    /** Buyurtma berilganda avtomatik yaratilgan to'lanmagan hisob qatorlari */
    charges?: VisitCharge[];
    onChargesChanged?: () => void;
    onAddExpense?: (expense: Omit<Expense, 'id'>) => Promise<any>;
    onUpdateExpense?: (id: string, data: Partial<Expense>) => Promise<void>;
    onDeleteExpense?: (id: string) => Promise<void>;
    movements?: CashMovement[];
    onAddCashMovement?: (data: Omit<CashMovement, 'id' | 'clinicId' | 'createdAt' | 'createdByName'>) => Promise<any>;
    onDeleteCashMovement?: (id: string) => Promise<void>;
    onUpdateTransaction?: (id: string, data: Partial<Transaction>) => Promise<void>;
    onDeleteTransaction?: (id: string) => Promise<void>;
    /** Xarajatni bo'limga bog'lash uchun (hisobotda kesim shundan chiqadi) */
    departments?: Department[];
    /** Chegirma va qaytarish huquqi rolga bog'liq — server ham tekshiradi */
    userRole?: string;
    currentUserName?: string;
    addToast?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

const num = (v: number) => Math.round(v).toLocaleString('uz-UZ').replace(/,/g, ' ');

// ── Yakun plitkasi ───────────────────────────────────────────────────────────
const Tile: React.FC<{
    label: string;
    value: number;
    icon: React.ElementType;
    tone?: 'default' | 'cash' | 'card' | 'expense' | 'drawer';
    hint?: string;
}> = ({ label, value, icon: Icon, tone = 'default', hint }) => {
    const tones: Record<string, string> = {
        default: 'text-ink',
        cash: 'text-emerald-600 dark:text-emerald-400',
        card: 'text-blue-600 dark:text-blue-400',
        expense: 'text-red-600 dark:text-red-400',
        drawer: 'text-amber-600 dark:text-amber-400',
    };
    const bgs: Record<string, string> = {
        default: 'bg-elevated',
        cash: 'bg-emerald-50 dark:bg-emerald-900/20',
        card: 'bg-blue-50 dark:bg-blue-900/20',
        expense: 'bg-red-50 dark:bg-red-900/20',
        drawer: 'bg-amber-50 dark:bg-amber-900/20',
    };
    return (
        <Card className="p-4">
            <div className="flex items-start justify-between mb-2">
                <div className={`p-1.5 rounded-lg ${bgs[tone]}`}>
                    <Icon className={`w-4 h-4 ${tones[tone]}`} />
                </div>
            </div>
            <p className="text-[11px] font-medium text-faint uppercase tracking-wide">{label}</p>
            <h2 className={`text-lg font-black mt-0.5 ${tones[tone]}`}>{num(value)}</h2>
            <p className="text-[10px] text-faint mt-0.5">{hint || 'UZS'}</p>
        </Card>
    );
};

/* Kunning olti raqami (2026-11-22: kun ko'rinishiga qaytdi, DentaCRM dagidek).
   Kunda oxirgi plitka — «To'lov kutmoqda»: kim hali to'lamagani. Ilgari u
   «Qarzga yozildi» edi va eski `Transaction.status` dan sanalardi — bu qarz
   ta'rifi ancha oldin olib tashlangan, ya'ni raqam doim 0 chiqardi. */
const SummaryTiles: React.FC<{
    totals: CashBookTotals; drawer?: number;
    waiting?: { amount: number; people: number };
}> = ({ totals, drawer, waiting }) => {
    const { t } = useLanguage();
    return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Tile label={t('finance.cash.totalRevenue')} value={totals.gross} icon={Coins} hint={fill(t('cashbook.x_ta_tolov'), totals.paymentCount)} />
        <Tile label={t('finance.cash.cash')} value={totals.cashIn} icon={Banknote} tone="cash" />
        <Tile label={t('finance.cash.cashless')} value={totals.nonCashIn} icon={CreditCard} tone="card" hint={t('cashbook.karta_click_otkazma')} />
        <Tile label={t('finance.cash.expense')} value={totals.expenseTotal} icon={TrendingDown} tone="expense" hint={fill(t('cashbook.naqd_x'), num(totals.cashExpense))} />
        <Tile label={t('finance.cash.leftInDrawer')} value={drawer ?? totals.drawer} icon={Wallet} tone="drawer" hint={t('cashbook.naqd_yashik')} />
        {waiting
            ? <Tile label={t('cashbook.waitingTile')} value={waiting.amount} icon={AlertCircle} tone="drawer" hint={fill(t('cashbook.waitingPeople'), waiting.people)} />
            : <Tile label={t('finance.cash.creditGiven')} value={totals.unpaid} icon={AlertCircle} hint={t('visit.unpaidShort')} />}
    </div>
);
};

// ── To'lov usullari qatori ───────────────────────────────────────────────────
const MethodStrip: React.FC<{ totals: CashBookTotals }> = ({ totals }) => {
    const { t } = useLanguage();
    const shown = PAYMENT_METHODS.filter(m => (totals.byMethod[m.key] || 0) !== 0);
    if (shown.length === 0) return null;
    return (
        <Card className="p-4">
            <div className="flex flex-wrap gap-x-8 gap-y-3">
                {shown.map(m => (
                    <div key={m.key} className="flex items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: m.color }} />
                        <div>
                            <p className="text-[11px] text-faint leading-tight">{m.label}</p>
                            <p className="text-sm font-bold text-ink leading-tight">
                                {num(totals.byMethod[m.key])}
                            </p>
                        </div>
                    </div>
                ))}
                {totals.fromBalance > 0 && (
                    <div className="flex items-center gap-2.5 pl-4 border-l border-dashed border-line">
                        <div>
                            <p className="text-[11px] text-faint leading-tight">{t('finance.cash.fromAdvance')}</p>
                            <p className="text-sm font-bold text-muted leading-tight">
                                {num(totals.fromBalance)} <span className="text-[10px] font-normal">{t('cashbook.kassaga_kirmagan')}</span>
                            </p>
                        </div>
                    </div>
                )}
            </div>
        </Card>
    );
};

// ── Oylik jadvaldagi yopilish nishoni ────────────────────────────────────────
const ClosureChip: React.FC<{
    status?: ReturnType<typeof getClosureStatus>;
    hasActivity: boolean;
}> = ({ status, hasActivity }) => {
    const { t } = useLanguage();
    if (!status?.closed) {
        if (!hasActivity) return <span className="text-faint">·</span>;
        return <span className="text-[10px] font-bold text-faint uppercase">{t('card.openVisitBadge')}</span>;
    }
    if (status.changedAfterClose) {
        return (
            <span title={t('cashbook.yopilgandan_keyin_ozgargan')} className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-400">
                <AlertCircle className="w-3 h-3" /> {t('cashbook.ozgardi')}
            </span>
        );
    }
    const exact = Math.abs(status.closure?.difference || 0) < 1;
    return exact ? (
        <span title={t('cashbook.kassa_togri_keldi')} className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
            <Check className="w-3 h-3" /> yopildi
        </span>
    ) : (
        <span title={t('finance.cash.closedWithDiff')} className="inline-flex items-center gap-1 text-[10px] font-bold text-red-600 dark:text-red-400">
            <Lock className="w-3 h-3" /> {(status.closure!.difference > 0 ? '+' : '')}{num(status.closure!.difference)}
        </span>
    );
};

// ── Naqd yashik hisobi: gorizontal oqim ──────────────────────────────────────
// Ilgari bu tor ustun edi va ekranning o'ng yarmi bo'sh turardi. Endi qadamlar
// yonma-yon, natija esa o'ngda alohida blokda — kengligi to'liq ishlatiladi.
const FlowStep: React.FC<{
    label: string;
    value: number;
    sign?: '+' | '−';
    tone?: 'neutral' | 'in' | 'out' | 'move';
    hint?: string;
}> = ({ label, value, sign, tone = 'neutral', hint }) => {
    const colors: Record<string, string> = {
        neutral: 'text-ink',
        in: 'text-emerald-600 dark:text-emerald-400',
        out: 'text-red-600 dark:text-red-400',
        move: 'text-indigo-600 dark:text-indigo-400',
    };
    return (
        <div className="min-w-[120px]">
            <p className="text-[11px] text-faint leading-tight">{label}</p>
            <p className={`text-lg font-black tabular-nums leading-tight mt-0.5 ${colors[tone]}`}>
                {sign === '−' ? '−' : sign === '+' ? '+' : ''}{num(value)}
            </p>
            {hint && <p className="text-[10px] text-faint leading-tight mt-0.5">{hint}</p>}
        </div>
    );
};

const Operator: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className="hidden lg:block text-xl font-light text-faint select-none px-1">
        {children}
    </span>
);

const CashFlowPanel: React.FC<{
    day: ReturnType<typeof buildCashBookDay>;
    closure: ReturnType<typeof getClosureStatus>;
    /** Yashiqdagi kutilgan naqd - SERVER raqami. Berilmasa ekran hisobi. */
    drawer?: number;
    onClose?: () => void;
}> = ({ day, closure, drawer, onClose }) => {
    /* `totals` deb nomlandi (S4.1): `t` — tarjima funksiyasining odatiy
       nomi va u bilan to'qnashardi. FinanceReport da aynan shu joy
       avtomatik ko'chirishda jimgina buzilgan edi. */
    const { t } = useLanguage();
    const totals = day.totals;
    // Nol qadamlar ko'rsatilmaydi — "−0" chirkin va ma'nosiz
    const steps: React.ReactNode[] = [];
    const push = (node: React.ReactNode, op: string) => {
        if (steps.length) steps.push(<Operator key={`op-${steps.length}`}>{op}</Operator>);
        steps.push(node);
    };

    push(
        <FlowStep
            key="opening"
            label={t('finance.cash.atDayStart')}
            value={totals.openingCash}
            hint={day.openingAnchorDate ? `${formatDateLabel(day.openingAnchorDate)} yopilishidan` : t('cashbook.hali_yopilmagan')}
        />, ''
    );
    if (totals.cashIn) push(<FlowStep key="in" label={t('finance.cash.cashIn')} value={totals.cashIn} sign="+" tone="in" />, '+');
    if (totals.cashInManual) push(<FlowStep key="manual" label={t('finance.cash.putIn')} value={totals.cashInManual} sign="+" tone="in" />, '+');
    if (totals.cashExpense) push(<FlowStep key="exp" label={t('finance.cash.cashOut')} value={totals.cashExpense} sign="−" tone="out" />, '−');
    if (totals.refundCash) push(<FlowStep key="ref" label={t('finance.cash.returned')} value={totals.refundCash} sign="−" tone="out" />, '−');
    if (totals.encashment) push(<FlowStep key="enc" label={t('finance.cash.collection')} value={totals.encashment} sign="−" tone="move" />, '−');

    const quiet = !totals.cashIn && !totals.cashExpense && !totals.encashment && !totals.refundCash && !totals.cashInManual;
    const diff = closure.currentDifference;
    const exact = Math.abs(diff) < 1;

    return (
        <Card className="p-5">
            <div className="flex flex-col xl:flex-row xl:items-stretch gap-5">
                {/* Chap: oqim */}
                <div className="flex-1 min-w-0">
                    <h2 className="text-xs font-bold text-faint uppercase tracking-widest mb-4">{t('finance.cash.drawerCount')}</h2>
                    {quiet ? (
                        <div className="flex items-baseline gap-3">
                            <FlowStep
                                label={t('finance.cash.atDayStart')}
                                value={totals.openingCash}
                                hint={day.openingAnchorDate ? `${formatDateLabel(day.openingAnchorDate)} yopilishidan` : undefined}
                            />
                            <p className="text-sm text-faint">{t('finance.cash.noCashMoves')}</p>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-start gap-x-4 gap-y-4">
                            {steps}
                        </div>
                    )}

                    {(totals.nonCashIn > 0 || totals.nonCashExpense > 0) && (
                        <div className="mt-5 pt-4 border-t border-dashed border-line">
                            <p className="text-[11px] text-faint uppercase tracking-wide mb-2 flex items-center gap-1.5">
                                <CreditCard className="w-3.5 h-3.5" />
                                {t('cashbook.naqdsiz_hisob_raqam_yashikda')}
                            </p>
                            <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
                                <FlowStep label={t('finance.cash.received')} value={totals.nonCashIn} sign="+" tone="in" />
                                {totals.nonCashExpense > 0 && (
                                    <>
                                        <Operator>−</Operator>
                                        <FlowStep label={t('finance.cash.issued')} value={totals.nonCashExpense} sign="−" tone="out" />
                                    </>
                                )}
                                <Operator>=</Operator>
                                <FlowStep label={t('cashbook.hisobga_qoshildi')} value={totals.nonCashIn - totals.nonCashExpense} />
                            </div>
                        </div>
                    )}
                    {!day.openingAnchorDate && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-2">
                            {t('cashbook.hali_birorta_kun_yopilmagan')}
                        </p>
                    )}
                </div>

                {/* O'ng: natija va amal */}
                <div className="xl:w-72 shrink-0 xl:border-l xl:pl-5 border-line flex flex-col justify-between gap-3">
                    <div>
                        <p className="text-[11px] text-faint uppercase tracking-wide">{t('finance.cash.shouldBeInDrawer')}</p>
                        <p className="text-3xl font-black tabular-nums text-amber-600 dark:text-amber-400 leading-tight mt-1">
                            {num(drawer ?? totals.drawer)}
                        </p>
                        <p className="text-[10px] text-faint">UZS</p>

                        {closure.closed && closure.closure && (
                            <div className="mt-3 pt-3 border-t border-dashed border-line space-y-1">
                                <div className="flex justify-between text-xs text-muted">
                                    <span>{t('finance.cash.countedByCashier')}</span>
                                    <span className="font-semibold tabular-nums">{num(closure.closure.countedCash)}</span>
                                </div>
                                <div className="flex justify-between text-sm">
                                    <span className="font-bold text-muted">{t('ui.farq')}</span>
                                    <span className={`font-black tabular-nums ${exact
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-red-600 dark:text-red-400'}`}>
                                        {diff > 0 ? '+' : ''}{num(diff)}
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>

                    {!closure.closed && onClose && (
                        <Button onClick={onClose} className="w-full">
                            <Lock className="w-4 h-4 mr-2" />{t('finance.cash.closeDay')}</Button>
                    )}
                    {closure.closed && (
                        <p className="text-[11px] text-faint flex items-center gap-1.5">
                            <Check className="w-3.5 h-3.5 text-emerald-500" />{t('finance.cash.dayClosed')}</p>
                    )}
                </div>
            </div>
        </Card>
    );
};

// ── Yopishda naqdsiz usulni solishtirish qatori ──────────────────────────────
const ReconRow: React.FC<{
    label: string;
    expected: number;
    value: string;
    onChange: (v: string) => void;
    counted: number | null;
}> = ({ label, expected, value, onChange, counted }) => {
    const diff = counted === null ? null : counted - expected;
    return (
        <div className="flex items-center gap-3">
            <div className="flex-1 min-w-0">
                <p className="text-sm text-muted truncate">{label}</p>
                <p className="text-[11px] text-faint">tizimda: {num(expected)}</p>
            </div>
            <input
                type="number"
                value={value}
                onChange={e => onChange(e.target.value)}
                onWheel={e => e.currentTarget.blur()}
                placeholder="—"
                className="w-32 px-3 py-2 bg-surface border border-line rounded-xl text-sm text-right tabular-nums outline-none focus:ring-2 focus:ring-primary-500/20"
            />
            <span className={`w-24 text-right text-sm font-bold tabular-nums ${diff === null ? 'text-faint'
                : Math.abs(diff) < 1 ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'}`}>
                {diff === null ? '—' : `${diff > 0 ? '+' : ''}${num(diff)}`}
            </span>
        </div>
    );
};

// ── Yopilgan kun banneri ─────────────────────────────────────────────────────
const ClosureBanner: React.FC<{
    status: ReturnType<typeof getClosureStatus>;
    currentDrawer: number;
    canReopen: boolean;
    onReopen: () => void;
    onRecount: () => void;
}> = ({ status, currentDrawer, canReopen, onReopen, onRecount }) => {
    const { t } = useLanguage();
    const c = status.closure!;
    const diff = status.changedAfterClose ? status.currentDifference : c.difference;
    const exact = Math.abs(diff) < 1;

    const tone = status.changedAfterClose
        ? 'border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20'
        : exact
            ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
            : 'border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-900/20';

    return (
        <div className={`rounded-2xl border p-4 ${tone}`}>
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                    <div className="mt-0.5">
                        {exact && !status.changedAfterClose
                            ? <Check className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                            : <AlertCircle className={`w-5 h-5 ${status.changedAfterClose ? 'text-amber-600 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}`} />}
                    </div>
                    <div>
                        <p className="text-sm font-bold text-ink">
                            {status.changedAfterClose
                                ? t('cashbook.kun_yopilgan_lekin_keyin')
                                : exact ? t('cashbook.kun_yopilgan_kassa_togri') : t('cashbook.kun_yopilgan_farq_bor')}
                        </p>
                        <p className="text-xs text-muted mt-1">
                            {t('ui.sanalgan')} <b>{num(c.countedCash)}</b>
                            <span className="mx-1.5">·</span>{t('finance.cash.byLedger')}<b>{num(status.changedAfterClose ? currentDrawer : c.expectedCash)}</b>
                            <span className="mx-1.5">·</span>
                            {t('ui.farq')} <b className={exact ? '' : diff > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
                                {diff > 0 ? '+' : ''}{num(diff)}
                            </b>
                        </p>
                        {status.changedAfterClose && (
                            <p className="text-xs text-amber-700 dark:text-amber-400 mt-1">
                                {t('cashbook.yopilgandan_keyin_bu_kunga')}
                            </p>
                        )}
                        <p className="text-[11px] text-faint mt-1.5">
                            {c.closedByName || t('staff.xodim')} · {new Date(c.closedAt).toLocaleString('uz-UZ')}
                            {c.note ? ` · ${c.note}` : ''}
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={onRecount}>
                        <Lock className="w-3.5 h-3.5 mr-1.5" />{t('finance.cash.recount')}</Button>
                    {canReopen && (
                        <Button variant="ghost" size="sm" onClick={onReopen}>
                            <LockOpen className="w-3.5 h-3.5 mr-1.5" />{t('finance.cash.reopen')}</Button>
                    )}
                </div>
            </div>
        </div>
    );
};

export const CashBook: React.FC<CashBookProps> = ({
    transactions, expenses, doctors, currentClinic, onPatientClick,
    closures = [], canReopen = false, onCloseDay, onReopenDay, embedded = false,
    patients = [], appointments = [], services = [], clinicId = '', onAddTransaction, onAddExpense, onUpdateExpense, onDeleteExpense,
    charges = [], onChargesChanged,
    movements = [], onAddCashMovement, onDeleteCashMovement,
    onUpdateTransaction, onDeleteTransaction,
    userRole, currentUserName, addToast, departments = [],
}) => {
    const { t } = useLanguage();
    /* «Bugun» YARIM TUNDA ALMASHADI (2026-11-22 audit). Ilgari `date` bir
       marta olinardi: kassa ochiq qolib 00:00 dan o'tsa, sahifa kechagi kunda
       qotib turardi — navbat yo'qolar, yangi to'lovlar esa ko'rinmaydigan
       kunga tushardi. Endi har daqiqada tekshiriladi va kassir boshqa kunni
       ataylab ochmagan bo'lsa, sahifa yangi kunga o'zi o'tadi. */
    const [clockTick, setClockTick] = useState(0);
    useEffect(() => {
        const id = setInterval(() => setClockTick(n => n + 1), 60_000);
        return () => clearInterval(id);
    }, []);
    const today = useMemo(() => formatDateToISO(new Date()), [clockTick]);
    const [view, setView] = useState<'day' | 'month'>('day');
    const [date, setDate] = useState(today);
    const [month, setMonth] = useState(today.slice(0, 7));
    /** Kassir boshqa kunni o'zi tanladimi — tanlamagan bo'lsa «bugun» ortidan boradi */
    const [datePinned, setDatePinned] = useState(false);
    useEffect(() => {
        if (!datePinned && date !== today) { setDate(today); setMonth(today.slice(0, 7)); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [today]);
    const [selectedShift, setSelectedShift] = useState<number | null>(null);
    const [isCloseOpen, setIsCloseOpen] = useState(false);
    const [countedInput, setCountedInput] = useState('');
    /** Kun yopilishida rahbarga topshirilgan naqd */
    const [handedInput, setHandedInput] = useState('');
    const [closeNote, setCloseNote] = useState('');
    const [closeSaving, setCloseSaving] = useState(false);

    // Kassaga to'lov qabul qilish / xarajat yozish
    /* Avans oynasi. Bemor yuqoridagi qidiruvdan yoki qatordan tanlanadi. */
    const [isAdvanceOpen, setIsAdvanceOpen] = useState(false);
    const [advancePatient, setAdvancePatient] = useState<Patient | null>(null);
    const [isExpenseOpen, setIsExpenseOpen] = useState(false);
    /* Tuzatilayotgan xarajat. `null` — yangi yoziladi. Ilgari xarajatni
       yozgandan keyin unga TEGIB BO'LMASDI: adashib 500 000 yozilsa
       kassa kun oxirigacha noto'g'ri turardi va kassir farqni
       inkassatsiya bilan «to'g'rilardi». */
    const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
    const [expenseSaving, setExpenseSaving] = useState(false);
    const [expenseDeleting, setExpenseDeleting] = useState(false);
    const [expenseForm, setExpenseForm] = useState({
        category: 'Other' as ExpenseCategory,
        title: '',
        amount: '',
        method: 'Cash' as PaymentMethod,
        note: '',
        departmentId: '',
    });

    // Chek / o'chirish / kassa harakati
    const [receiptTx, setReceiptTx] = useState<Transaction | null>(null);
    const [deletingRow, setDeletingRow] = useState<{ id: string; patientName: string; amount: number } | null>(null);
    const [deleting, setDeleting] = useState(false);
    const [movementType, setMovementType] = useState<CashMovementType | null>(null);
    const [movementForm, setMovementForm] = useState({ amount: '', note: '', patientId: '' });
    const [movementSaving, setMovementSaving] = useState(false);

    // Yopish: terminal va Click ixtiyoriy
    const [countedCardInput, setCountedCardInput] = useState('');
    const [countedClickInput, setCountedClickInput] = useState('');

    /* HOZIR KLINIKADA turgan bemorlar. Kassir oynasida odam turadi, umumiy
       ro'yxatda esa butun klinikaning qarzi — o'tgan oyning qarzdorlari
       ham. Kassir odamni o'sha ro'yxatdan izlashi kerak edi (GAP-ANALYSIS,
       1-sahna, 2-band). Bu ro'yxat faqat bugungi ochiq qabullarni beradi. */
    const [hereNow, setHereNow] = useState<any[]>([]);
    const loadHereNow = useCallback(async () => {
        try { setHereNow(await api.charges.pending(true)); }
        catch { setHereNow([]); }
    }, []);
    useEffect(() => {
        if (view !== 'day' || date !== today) { setHereNow([]); return; }
        loadHereNow();
    }, [view, date, today, loadHereNow, charges]);

    // Bir bemorning bir necha qatorini bitta chek bilan to'lash
    const [payingPatient, setPayingPatient] = useState<{ name: string; patientId?: string } | null>(null);

    /* Kutilayotgan naqd — SERVER hisobi.
       Interfeys ham o'zi hisoblaydi (day.totals.drawer), lekin yopilishda
       yozib qoladigan raqam serverdan. Ikkisi farq qilsa — buni kassirga
       ko'rsatamiz, jimgina yashirmaymiz. */
    /* Tur `api.reports`/`api.cashRegister.expected` dagi bilan MOS
       bo'lishi kerak. Bu yerda uning NUSXASI yozilgan va u eskirib
       qolgan: server `openCharges` ni ham qaytaradi (kunning
       yopilmagan xizmat qatorlari) va u pastda ishlatiladi, lekin
       e'londa yo'q edi. Typecheck buni ko'rmasdi, chunki React
       turlari umuman o'rnatilmagan edi. */
    const [serverExpected, setServerExpected] = useState<{
        openingCash: number; expectedCash: number;
        expectedCard: number; expectedClick: number;
        openCharges?: { count: number; patients: number; due: number };
        sources: Record<string, any>;
    } | null>(null);
    const [expectedLoading, setExpectedLoading] = useState(false);
    const [expectedError, setExpectedError] = useState('');

    // To'lovni tuzatish
    const [editingTx, setEditingTx] = useState<Transaction | null>(null);
    const [editForm, setEditForm] = useState({ amount: '', type: 'Cash' as PaymentMethod });
    const [editSaving, setEditSaving] = useState(false);

    // O'zgarishlar izi
    const [auditOpen, setAuditOpen] = useState(false);
    const [auditLogs, setAuditLogs] = useState<CashAuditLog[]>([]);
    const [auditLoading, setAuditLoading] = useState(false);

    // Smena chegarasi yopish bilan aniqlanadi. Klinikada bitta smena bo'lsa
    // (sukut bo'yicha) oyna umuman ishlatilmaydi — kun butunligicha ko'rinadi.
    const shiftsPerDay = Math.max(1, currentClinic?.cashShiftsPerDay || 1);
    const multiShift = shiftsPerDay > 1;

    const shiftWindows = useMemo(
        () => getShiftWindows(date, closures, shiftsPerDay),
        [date, closures, shiftsPerDay]
    );

    // Sukut bo'yicha ochiq smena, hammasi yopilgan bo'lsa oxirgisi
    const defaultShift = (shiftWindows.find(w => w.isOpen) || shiftWindows[shiftWindows.length - 1])?.shift || 1;
    const activeShift = multiShift ? (selectedShift ?? defaultShift) : 1;
    const activeWindow = multiShift ? shiftWindows.find(w => w.shift === activeShift) : undefined;


    /* ─── OYNA TASHQARISIDAGI KUN (FIX-PLAN 10.3) ─────────────────────────
       `App.tsx` kirishda oxirgi 45 kunni yuklaydi. Kassa kitobida esa
       istalgan kun yoki oy tanlanadi — undan eskisi tanlansa propdagi
       ro'yxatda o'sha kun UMUMAN yo'q va kassa "o'sha kuni hech narsa
       bo'lmagan" deb ko'rsatardi. Bu jimgina yolg'on, eng yomon turi.

       Shuning uchun tanlov oyna tashqarisiga chiqsa — server so'raladi. */
    const WINDOW_START = React.useMemo(
        () => formatDateToISO(new Date(Date.now() - 45 * 86400000)), []);
    const [rangeTx, setRangeTx] = React.useState<Transaction[] | null>(null);

    React.useEffect(() => {
        const need = (view === 'month' ? month + '-01' : date) < WINDOW_START;
        if (!need || !currentClinic?.id) { setRangeTx(null); return; }
        let alive = true;
        const from = view === 'month' ? month + '-01' : date;
        const to = view === 'month' ? month + '-31' : date;
        api.transactions.getAll(currentClinic.id, { from, to })
            .then(tx => { if (alive) setRangeTx(tx); })
            .catch(() => { if (alive) setRangeTx(null); });
        return () => { alive = false; };
    }, [date, month, view, currentClinic?.id, WINDOW_START]);

    const effectiveTx = rangeTx ?? transactions;

    /* Ochilish qoldig'i uchun — oxirgi yopilishdan beri bo'lgan HAMMA naqd
       harakati kerak, ya'ni ankeri o'tgan oyda bo'lishi mumkin. Shuning uchun
       prop ham, oraliq so'rovi ham birga olinadi (id bo'yicha takrorsiz). */
    const openingTx = useMemo(() => {
        if (!rangeTx) return transactions;
        const byId = new Map<string, Transaction>();
        for (const tx of [...transactions, ...rangeTx]) byId.set(tx.id, tx);
        return [...byId.values()];
    }, [transactions, rangeTx]);

    const day = useMemo(
        () => buildCashBookDay(date, effectiveTx, expenses, doctors, closures, movements, activeWindow),
        [date, effectiveTx, expenses, doctors, closures, movements, activeWindow]
    );

    const monthData = useMemo(
        () => buildCashBookMonth(month, effectiveTx, expenses, doctors, closures, movements),
        [month, effectiveTx, expenses, doctors, closures, movements]
    );

    const clinicName = currentClinic?.name;

    /* KASSADA QANCHA BO‘LISHI KERAK — BITTA RAQAM.

       Ilgari bu raqam IKKI joyda hisoblanardi: ekranda (`day.totals.drawer`,
       yuklab olingan cheklar bo‘yicha) va serverda (bazadagi hamma to‘lov
       bo‘yicha). Ekran cheklarning faqat bir qismini oladi, shuning uchun
       ikkalasi tez-tez farq qilardi — kassir kun bo‘yi bitta raqamni
       ko‘rib, yopish oynasida boshqasini uchratardi va «qaysinisi
       to‘g‘ri?» degan savol bilan qolardi.

       Endi ekranda ham server raqami turadi. Server javob bermasa
       (oflayn) ekran hisobiga qaytamiz — kassa ishlashdan to‘xtamasin. */
    const drawerNow = serverExpected ? serverExpected.expectedCash : day.totals.drawer;

    const closureStatus = useMemo(
        () => getClosureStatus(date, drawerNow, closures, multiShift ? activeShift : undefined),
        [date, drawerNow, closures, multiShift, activeShift]
    );

    // Oylik ko'rinishda har bir kunning yopilish holati
    const closureByDate = useMemo(() => {
        const map = new Map<string, ReturnType<typeof getClosureStatus>>();
        monthData.days.forEach(d => {
            // Oylik jadvalda drawer = kunning o'z oqimi. Yopilish esa ochilish qoldig'i
            // bilan solishtirilgan, shuning uchun to'liq qoldiqni qayta hisoblaymiz.
            const { opening } = computeOpeningCash(d.date, openingTx, expenses, closures, movements);
            map.set(d.date, getClosureStatus(d.date, opening + d.totals.netCashFlow, closures));
        });
        return map;
        /* Bog'liqliklar TO'LIQ: ilgari faqat kunlar va yopilishlar edi —
           to'lov, xarajat yoki inkassatsiya qo'shilganda oylik jadvaldagi
           holat eskicha qolardi. */
    }, [monthData.days, closures, openingTx, expenses, movements]);

    const handleExport = () => {
        if (view === 'day') {
            exportCashBookDay(day, doctors, clinicName, closureStatus);
        } else {
            const days = monthData.days
                .filter(d => d.hasActivity)
                /* Oylik Excel ekrandagi bilan BIR XIL manbadan: `effectiveTx`.
                   Ilgari 45 kunlik propdan olinardi — eski oy eksport qilinsa
                   kunlik varaqlar va to'lovlar bo'sh chiqardi. */
                .map(d => buildCashBookDay(d.date, effectiveTx, expenses, doctors, closures, movements));
            exportCashBookMonth(monthData, days, doctors, clinicName, closures);
        }
    };

    const openDay = (targetDate: string) => {
        setDate(targetDate);
        setDatePinned(targetDate !== today);
        setSelectedShift(null);
        setView('day');
    };

    const changeDate = (next: string) => {
        setDate(next);
        setDatePinned(next !== today);
        setSelectedShift(null);
    };

    /* «Oy» — ko'rilayotgan kunning oyi (ilgari doim joriy oy ochilardi:
       27.10 dan «Oy» bosilsa Noyabr chiqardi). */
    const changeView = (next: 'day' | 'month') => {
        if (next === 'month') setMonth(date.slice(0, 7));
        setView(next);
    };

    const openCloseModal = () => {
        // Qayta yopishda avvalgi sanalgan summalar boshlang'ich qiymat bo'ladi
        const c = closureStatus.closure;
        setCountedInput(c ? String(c.countedCash) : '');
        setCountedCardInput(c?.countedCard != null ? String(c.countedCard) : '');
        setCountedClickInput(c?.countedClick != null ? String(c.countedClick) : '');
        setCloseNote(c?.note || '');
        setHandedInput('');
        setIsCloseOpen(true);
        loadExpected();
    };

    /** Serverning kutilayotgan naqd hisobi — ekrandagi yagona manba. */
    /* Faqat OXIRGI so'rov javobi yoziladi (2026-11-22 audit): kun almashganda
       kechikkan eski javob yangi kunning raqami ustiga tushib qolardi. */
    const expectedReq = useRef(0);
    const loadExpected = useCallback(async () => {
        const my = ++expectedReq.current;
        setExpectedLoading(true);
        setExpectedError('');
        setServerExpected(prev => (prev && (prev as any).date && (prev as any).date !== date ? null : prev));
        try {
            const res = await api.cashShift.expected(date);
            if (my === expectedReq.current) setServerExpected(res);
        } catch (e: any) {
            if (my !== expectedReq.current) return;
            setServerExpected(null);
            setExpectedError(e?.message || t('cashbook.server_hisobi_olinmadi'));
        } finally {
            if (my === expectedReq.current) setExpectedLoading(false);
        }
    }, [date]);

    /* Kun ko‘rinishi ochilganda va pul harakati o‘zgarganda qayta so‘raladi:
       to‘lov qabul qilingandan keyin yashiq darhol yangi raqamni ko‘rsatsin.
       Oylik ko‘rinishda server hisobi yo‘q — u yerda ekran hisobi qoladi. */
    useEffect(() => {
        if (view !== 'day') return;
        loadExpected();
    }, [view, loadExpected, transactions, expenses, movements, closures]);

    /* ── Smenani ochish ──────────────────────────────────────────────────────
       Ochilgan smena — yopilmagan qator (isClosed === false). Kun boshida
       kassir "smenani ochaman" deb bosadi: kim turgani va boshlang'ich naqd
       yoziladi. Majburiy emas — eski xatti-harakat saqlanadi. */
    const openedShift = useMemo(
        () => closures.find(c => (c.date || '').split('T')[0] === date
            && (c.shift || 1) === activeShift && c.isClosed === false),
        [closures, date, activeShift]
    );
    const [openingShift, setOpeningShift] = useState(false);

    const handleOpenShift = async () => {
        setOpeningShift(true);
        try {
            await api.cashShift.open({ date, shift: multiShift ? activeShift : 1 });
            addToast?.('success', t('cashbook.smena_ochildi'));
            onChargesChanged?.();
        } catch (e: any) {
            addToast?.('error', e?.message || t('cashbook.smenani_ochib_bolmadi'));
        } finally {
            setOpeningShift(false);
        }
    };

    // Naqdsiz kutilgan summalar ham serverdan (bo'lmasa — ekran hisobidan)
    const expectedCard = serverExpected ? serverExpected.expectedCard : (day.totals.byMethod.Card || 0);
    const expectedClick = serverExpected ? serverExpected.expectedClick : (day.totals.byMethod.Click || 0);
    const parseOptional = (v: string): number | null => {
        if (v.trim() === '') return null;
        const n = Number(v.replace(/\s/g, ''));
        return isFinite(n) ? n : null;
    };
    const countedCardValue = parseOptional(countedCardInput);
    const countedClickValue = parseOptional(countedClickInput);

    const countedValue = Number(countedInput.replace(/\s/g, ''));
    const expectedForClose = drawerNow;
    /* «Kunni yopish» dagi hisob qadamlari: boshlang'ich + naqd tushum + kirim
       − xarajat − inkassatsiya − qaytarish = yashikda bo'lishi kerak. Server
       hisobi bo'lsa — uning o'z qismlari (jami ham o'sha yerdan). */
    const src = serverExpected?.sources || {};
    const hasSrc = typeof src.cashPayments === 'number';
    const closeSteps = ([
        { label: t('finance.cash.openingBalance'), value: hasSrc ? serverExpected!.openingCash : day.totals.openingCash, sign: 0 },
        { label: t('finance.cash.cashIn'), value: hasSrc ? src.cashPayments + (src.cashIn || 0) : day.totals.cashIn, sign: 1 },
        { label: t('finance.cash.cashOut'), value: hasSrc ? src.cashExpense || 0 : day.totals.cashExpense, sign: -1 },
        { label: t('finance.cash.collection'), value: hasSrc ? src.encashment || 0 : 0, sign: -1 },
        { label: t('finance.cash.refund'), value: hasSrc ? src.refundCash || 0 : 0, sign: -1 },
    ] as { label: string; value: number; sign: number }[]).filter((s, i) => i < 2 || s.value > 0);
    const previewDifference = isFinite(countedValue) ? countedValue - expectedForClose : 0;

    /* «RAHBARGA TOPSHIRILDI» (Moliya rejasi 2-vazifa; IDENT, Dentalpro va
       DentaCRM da shunday). Kun oxirida kassir pulni sanaydi va bir qismini
       (odatda hammasini) egaga beradi — qolgani ertangi kun boshiga o'tadi.
       Topshirilgani INKASSATSIYA bo'lib yoziladi, keyin kun «qolgani» bilan
       yopiladi: kutilgan summa ham, sanalgan ham bir xil kamayadi, ya'ni farq
       o'zgarmaydi. Ilgari buning uchun alohida «Inkassatsiya» qilib, keyin
       kunni yopish kerak edi — ikki oyna va bitta xato qilish imkoni. */
    const handedValue = Number(handedInput.replace(/\s/g, '')) || 0;
    const handedTooMuch = handedValue > 0 && isFinite(countedValue) && handedValue > countedValue;
    const leftInDrawer = isFinite(countedValue) ? Math.max(0, countedValue - handedValue) : 0;

    const handleCloseDay = async () => {
        if (!onCloseDay || !isFinite(countedValue) || countedInput.trim() === '' || handedTooMuch) return;
        setCloseSaving(true);
        try {
            if (handedValue > 0 && onAddCashMovement) {
                await onAddCashMovement({
                    date, type: 'Encashment', amount: handedValue, method: 'Cash',
                    note: t('cashbook.handoverNote'), patientId: null, transactionId: null,
                });
            }
            await onCloseDay({
                date,
                shift: activeShift,
                /* Kun boshi — server hisobidagi bilan bir xil (2026-11-22 audit):
                   kutilgan summani server o'z kun boshidan hisoblaydi, yozuvga
                   esa brauzerdagisi tushib, ikkalasi bir-biriga zid qolardi. */
                openingCash: serverExpected ? serverExpected.openingCash : day.totals.openingCash,
                // Topshirilgandan keyin yashikda qolgani — kutilgan summa ham shuncha kamaydi
                countedCash: countedValue - handedValue,
                // Serverda qayta hisoblanadi; bu yerda faqat eski shakl uchun
                expectedCash: expectedForClose - handedValue,
                countedCard: countedCardValue,
                expectedCard: countedCardValue === null ? null : expectedCard,
                countedClick: countedClickValue,
                expectedClick: countedClickValue === null ? null : expectedClick,
                note: closeNote.trim() || undefined,
            });
            setIsCloseOpen(false);
        } catch {
            // xatolik toast orqali ko'rsatiladi
        } finally {
            setCloseSaving(false);
        }
    };

    const handleReopen = async () => {
        if (!onReopenDay) return;
        await onReopenDay(date, multiShift ? activeShift : undefined).catch(() => { });
    };

    const openMovement = (type: CashMovementType) => {
        setMovementForm({ amount: '', note: '', patientId: '' });
        setMovementType(type);
    };

    const movementAmount = Number(movementForm.amount);
    const canSaveMovement = isFinite(movementAmount) && movementAmount > 0;

    const handleSaveMovement = async () => {
        if (!onAddCashMovement || !movementType || !canSaveMovement) return;
        setMovementSaving(true);
        try {
            await onAddCashMovement({
                date,
                type: movementType,
                amount: movementAmount,
                method: 'Cash',
                note: movementForm.note.trim() || null,
                patientId: movementForm.patientId || null,
                transactionId: null,
            });
            setMovementType(null);
        } catch {
            // xatolik toast orqali
        } finally {
            setMovementSaving(false);
        }
    };

    const openEdit = (tx: Transaction) => {
        setEditForm({ amount: String(tx.amount), type: (tx.type || 'Cash') as PaymentMethod });
        setEditingTx(tx);
    };

    const editAmount = Number(editForm.amount);
    const canSaveEdit = isFinite(editAmount) && editAmount > 0;

    const handleSaveEdit = async () => {
        if (!onUpdateTransaction || !editingTx || !canSaveEdit) return;
        setEditSaving(true);
        try {
            await onUpdateTransaction(editingTx.id, { amount: editAmount, type: editForm.type });
            setEditingTx(null);
        } catch {
            // xatolik toast orqali
        } finally {
            setEditSaving(false);
        }
    };

    const loadAudit = async () => {
        if (!clinicId) return;
        setAuditLoading(true);
        try {
            const logs = await api.cashAudit.getAll(clinicId, date);
            setAuditLogs(logs);
        } catch {
            setAuditLogs([]);
        } finally {
            setAuditLoading(false);
        }
    };

    const toggleAudit = () => {
        const next = !auditOpen;
        setAuditOpen(next);
        if (next) loadAudit();
    };

    const handleDeleteRow = async () => {
        if (!onDeleteTransaction || !deletingRow) return;
        setDeleting(true);
        try {
            await onDeleteTransaction(deletingRow.id);
            setDeletingRow(null);
        } catch {
            // xatolik toast orqali
        } finally {
            setDeleting(false);
        }
    };

    /* Kassirning kun oxiridagi asosiy savoli: kimdan pul olinmadi.

       YAGONA MANBA — hisob qatorlari (`VisitCharge`). Ilgari bu ro'yxat
       UCH manbadan yig'ilardi va uchalasi qarzni boshqacha ta'riflardi:

         1. `Transaction.status !== 'Paid'` — bemor kartasidagi to'lov
            oynasi yozadigan "qarz chek". O'sha oyna olib tashlandi;
         2. yakunlangan yozuvning izohidan REGEXP bilan ajratilgan summa
            (`calculateAppointmentTotal`) — denta7 merosi. Ustiga ustak
            yozuvning `Completed` holatini kod HECH QAYERDA qo'ymaydi,
            ya'ni bu manba jonli ma'lumotda hech qachon ishlamagan ham;
         3. to'lanmagan qatorlar — to'g'ri manba.

       Uchtasi bir ro'yxatda turgani uchun bitta qarz ikki marta
       ko'rinishi ham mumkin edi. */
    const unpaidItems = useMemo(() => charges
        .filter(c => c.status === 'Unpaid' && (c.visit?.date || dayKey(c.createdAt)) === date)
        .map(c => ({
            kind: 'charge' as const,
            id: c.id,
            patientName: c.patientName,
            patientId: c.patientId || undefined,
            doctorName: c.doctorName || '',
            doctorId: c.doctorId || undefined,
            service: c.name,
            amount: c.total - (c.paidAmount || 0),
        })), [date, charges]);

    const unpaidTotal = unpaidItems.reduce((sum, i) => sum + i.amount, 0);

    // Boshqa kunlardagi to'lanmagan qatorlar — bu ekran kunlik, lekin eski
    // qarz ko'zdan g'oyib bo'lmasligi kerak.
    const olderDue = useMemo(() => charges
        .filter(c => c.status === 'Unpaid' && (c.visit?.date || dayKey(c.createdAt)) !== date)
        .reduce((sum, c) => sum + (c.total - (c.paidAmount || 0)), 0), [charges, date]);

    /* Qatorni to'lash — endi oyna orqali: bemorning barcha qatorlari bir
       joyda, tanlab, qisman, bir necha usul bilan to'lanadi. Ilgari bu tugma
       to'g'ridan-to'g'ri hamma summani NAQD deb yozib qo'yardi. */
    // Qaytarishni faqat klinika admini qiladi — server ham shuni talab qiladi
    /* Hamma tugma «Xodimlar → Ruxsatlar» bo'yicha (server ham shunday) */
    const perms = permsFor(userRole, currentClinic);
    const canRefundCharges = perms.flag('money', 'refund');
    /* Xarajat — faqat ega. Server ham shunday (`permissions.ts`):
       registrator xarajat yozib kassa farqini yopib qo'ymasin. Ilgari
       tugma HAMMAGA ko'rinardi va bosilganda jimgina 403 qaytardi —
       registrator xarajatni yozdim deb o'ylab qolardi. */
    const canEditExpenses = perms.can('finance', 'expenses', 'edit');
    /* Yozish — registratorga ham: faqat MAYDA NAQD (suv, qog'oz, taksi).
       Tuzatish va o'chirish egada. Server ham shunday (2026-11-22). */
    const canAddExpense = perms.can('finance', 'expenses', 'create');
    /* Chekni tuzatish va o'chirish — faqat egada (server ham shunday,
       `permissions.ts`). Ilgari tugmalar registratorga ham ko'rinardi. */
    const canEditPayments = perms.flag('money', 'payEdit') || perms.flag('money', 'payDelete');
    /* To'lovni tuzatish: o'z xatosi 15 daqiqa ichida — to'lov oladigan har kim;
       keyin — ruxsat yoki ega (server ham shunday, paymentCorrection.ts) */
    const fixRights = {
        owner: userRole === 'CLINIC_ADMIN',
        canEdit: canEditPayments,
        canTake: perms.flag('money', 'payCreate'),
        me: currentUserName,
    };
    const [fixingTx, setFixingTx] = useState<Transaction | null>(null);

    /* TO'LOV NAVBATI — faqat bugun. Uch manba, bitta ro'yxat:

         1. server bergan «hozir klinikada» va «to'lov kutmoqda» guruhlari
            (qabuli bugun ochilgan yoki yopilgan bemorlar);
         2. bugungi boshqa to'lanmagan qatorlar — qabulsiz yozilganlar;
         3. statsionar hisoblari (koyka, dori) — ularda qabul yo'q, shuning
            uchun server ro'yxatiga tushmaydi; kuni ham muhim emas: koyka
            haqi har kuni qo'shiladi va bemor chiqishda hammasini to'laydi.

       O'tgan kun ochilganda navbat ko'rsatilmaydi: «oynada kim turibdi»
       savoli faqat bugunga tegishli. */
    const dayOf = (c: VisitCharge) => c.visit?.date || dayKey(c.createdAt);
    const restOf = (c: VisitCharge) => c.total - (c.paidAmount || 0);
    const payGroups = useMemo<PayGroup[] | null>(() => {
        if (view !== 'day' || date !== today) return null;
        /* Bir xil qatorlar chekda BITTA satr. Koyka haqi har kun uchun
           alohida qator bo'lib yoziladi («Koyka (2026-10-04)») — uch
           haftalik yotishda chek yigirma besh satrga cho'zilardi va jami
           ekrandan chiqib ketardi. Sana olib tashlanadi, soni yoziladi. */
        const lines = (list: VisitCharge[]) => {
            const byName = new Map<string, { id: string; base: string; count: number; amount: number }>();
            for (const c of list) {
                const base = c.name.replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, '');
                const row = byName.get(base) || { id: c.id, base, count: 0, amount: 0 };
                row.count += c.quantity || 1;
                row.amount += restOf(c);
                byName.set(base, row);
            }
            return [...byName.values()].map(r => ({ id: r.id, name: r.count > 1 ? `${r.base} × ${r.count}` : r.base, amount: r.amount }));
        };
        const out: PayGroup[] = [];
        const listed = new Set<string>();
        for (const g of hereNow as PendingPatient[]) {
            const state = g.state || (g.here ? 'here' : 'old');
            if (state === 'old') continue;
            for (const c of g.items || []) listed.add(c.id);
            out.push({
                key: `due:${g.patientId || g.patientName}`, zone: 'due',
                patientId: g.patientId || undefined, patientName: g.patientName,
                due: g.due, state, queueNumber: g.queueNumber,
                items: lines(g.items || []),
            });
        }
        const rest = new Map<string, { group: PayGroup; charges: VisitCharge[] }>();
        for (const c of charges) {
            /* Bo'lib to'lash rejasidagi qator — oyma-oy kartadan to'lanadi, navbatda emas */
            if (c.status !== 'Unpaid' || listed.has(c.id) || c.installmentPlanId) continue;
            const stay = !!c.admissionId;
            if (!stay && dayOf(c) !== today) continue;
            const key = `${stay ? 'stay' : 'due'}:${c.patientId || c.patientName}`;
            let r = rest.get(key);
            if (!r) {
                r = {
                    group: {
                        key: out.some(x => x.key === key) ? `${key}:rest` : key,
                        zone: stay ? 'stay' : 'due', patientId: c.patientId || undefined,
                        patientName: c.patientName, due: 0, state: stay ? 'stay' : 'other', items: [],
                    },
                    charges: [],
                };
                rest.set(key, r);
            }
            r.group.due += restOf(c);
            r.charges.push(c);
        }
        return [...out, ...[...rest.values()].map(r => ({ ...r.group, items: lines(r.charges) }))];
    }, [view, date, today, hereNow, charges]);

    /* Navbat ko'rsatilganda statsionar qatorlari allaqachon o'sha yerda —
       «boshqa kunlardan qolgan qarz» ga ikkinchi marta qo'shilmaydi. */
    const olderDueShown = payGroups
        ? charges.filter(c => c.status === 'Unpaid' && !c.admissionId && !c.installmentPlanId && dayOf(c) !== date).reduce((s, c) => s + restOf(c), 0)
        : olderDue;

    /* BOSHQA KUNLARDAN QOLGAN QARZ — ISMI BILAN (2026-11-22). Ilgari bu
       faqat bitta sariq yozuv edi («…qolgan qarz: N»): kim, qancha — yo'q,
       tugma ham yo'q. Eski qarzni yopish uchun kassir Bemorlar → qidiruv →
       karta orqali borardi. Endi har bemor — o'z qatori va «To'lash». */
    const olderGroups = useMemo<PayGroup[]>(() => {
        if (!payGroups) return [];
        const byPatient = new Map<string, PayGroup>();
        for (const c of charges) {
            if (c.status !== 'Unpaid' || c.admissionId || c.installmentPlanId || dayOf(c) === date) continue;
            const rest = restOf(c);
            if (rest <= 0) continue;
            const key = `old:${c.patientId || c.patientName}`;
            const g = byPatient.get(key) || {
                key, zone: 'due' as const, patientId: c.patientId || undefined, patientName: c.patientName,
                due: 0, state: 'other' as const, items: [],
            };
            g.due += rest;
            g.items = [...g.items, { id: c.id, name: `${c.name} (${formatDateLabel(dayOf(c))})`, amount: rest }];
            byPatient.set(key, g);
        }
        return [...byPatient.values()].sort((a, b) => b.due - a.due);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [payGroups, charges, date]);

    const openChargePayment = (patientName: string, patientId?: string) => {
        setPayingPatient({ name: patientName, patientId });
    };

    /* Oynadagi qatorlar — SNAPSHOT emas, tirik ro'yxatdan. Chegirma yoki
       qaytarishdan keyin ota-komponent ro'yxatni yangilaydi va oyna darhol
       yangi summani ko'rsatadi.

       Bemorning boshqa kunlardagi qarzi ham shu yerda: kassa varag'i kunlik,
       lekin bemor bir marta keladi va hammasini birga to'laydi. */
    const payingCharges = useMemo(() => {
        if (!payingPatient) return [];
        return charges.filter(c => payingPatient.patientId
            ? c.patientId === payingPatient.patientId
            : c.patientName === payingPatient.name);
    }, [charges, payingPatient]);


    const openExpenseModal = () => {
        setEditingExpense(null);
        setExpenseForm({ category: 'Other', title: '', amount: '', method: 'Cash', note: '', departmentId: '' });
        setIsExpenseOpen(true);
    };

    /* ─── QAYSI XARAJATGA QO'L TEGMAYDI ─────────────────────────────────
       Bir qismi xarajatlar QO'LDA emas, boshqa amaldan tug'iladi:
       laboratoriya buyurtmasi, ombor kirimi, oylik vedomosti. Ularni
       kassada tuzatish manbasi bilan aloqani uzadi — summa bu yerda
       o'zgaradi, buyurtmada esa eskisi qoladi. Ular manbasidan
       tuzatiladi. */
    const expenseSource = (e: Expense): string | null => {
        if (e.labOrderId) return t('cashbook.laboratoriya_buyurtmasi');
        if (e.inventoryItemId) return t('cashbook.ombor_kirimi');
        if (e.category === 'DoctorShare') return t('ui.shifokor_ulushi_2');
        if (e.category === 'Salary') return t('cashbook.oylik_vedomosti');
        return null;
    };

    const openExpenseEdit = (e: Expense) => {
        setEditingExpense(e);
        setExpenseForm({
            category: e.category,
            title: e.title,
            amount: String(e.amount),
            method: (e.method || 'Cash') as PaymentMethod,
            note: e.note || '',
            departmentId: e.departmentId || '',
        });
        setIsExpenseOpen(true);
    };

    const handleDeleteExpense = async () => {
        if (!editingExpense || !onDeleteExpense) return;
        if (!window.confirm(fill(t('cashbook.x_xarajati_ochirilsinmi_kassa'), editingExpense.title))) return;
        setExpenseDeleting(true);
        try {
            await onDeleteExpense(editingExpense.id);
            setIsExpenseOpen(false);
            setEditingExpense(null);
        } catch {
            // xatolik toast orqali
        } finally {
            setExpenseDeleting(false);
        }
    };

    const expenseAmount = Number(expenseForm.amount);
    const canSaveExpense = expenseForm.title.trim() !== '' && isFinite(expenseAmount) && expenseAmount > 0;
    /** Ayni damdagi naqd yashiq — xarajat oynasidagi ogohlantirish uchun. */
    const cashOnHand = drawerNow;

    const handleSaveExpense = async () => {
        if (!canSaveExpense) return;

        // Tuzatish
        if (editingExpense) {
            if (!onUpdateExpense) return;
            setExpenseSaving(true);
            try {
                await onUpdateExpense(editingExpense.id, {
                    amount: expenseAmount,
                    category: expenseForm.category,
                    title: expenseForm.title.trim(),
                    method: expenseForm.method,
                    note: expenseForm.note.trim() || null,
                    departmentId: expenseForm.departmentId || null,
                });
                setIsExpenseOpen(false);
                setEditingExpense(null);
            } catch {
                // xatolik toast orqali
            } finally {
                setExpenseSaving(false);
            }
            return;
        }

        if (!onAddExpense) return;
        setExpenseSaving(true);
        try {
            await onAddExpense({
                // Xarajat ko'rilayotgan kunga yoziladi — kechagi kunni yopayotganda ham to'g'ri joyga tushadi
                date,
                amount: expenseAmount,
                category: expenseForm.category,
                title: expenseForm.title.trim(),
                method: expenseForm.method,
                note: expenseForm.note.trim() || undefined,
                /* Bo'lim — "qaysi bo'lim foydali" hisoboti aynan shundan
                   quriladi. Bo'sh qoldirilsa xarajat "umumiy" bo'lib
                   qoladi va hisobotda alohida qatorda ko'rinadi. */
                departmentId: expenseForm.departmentId || undefined,
                clinicId,
            });
            setIsExpenseOpen(false);
        } catch {
            // xatolik toast orqali ko'rsatiladi
        } finally {
            setExpenseSaving(false);
        }
    };

    const doctorCols = view === 'day' ? day.doctorColumns : monthData.doctorColumns;

    /* QATORLAR SONI CHEKLANADI.

       Kun to'lovlari ro'yxati HAMMA qatorni chizardi. Oy oxiriga borib
       ularning soni mingdan oshadi va sahifa yordamchi daraxti ~35 000
       tugunga yetadi: kassa 20-30 soniyada ochiladi, brauzer esa qidiruv
       va bosishga sekin javob beradi. Bu o'lchangan holat, taxmin emas —
       avtomatik sinovlar aynan shu sababdan yiqila boshladi.

       50 ta — bir ekranga sig'adigandan ko'p. Kassirga kunning oxirgi
       to'lovlari kerak (ro'yxat teskari tartibda), qolganini u ataylab
       ochadi yoki Excelga chiqaradi. */
    const ROWS_STEP = 50;
    const [rowLimit, setRowLimit] = useState(ROWS_STEP);
    /* Kun yoki ko'rinish almashsa cheklov boshidan — aks holda yangi
       kunda ham oldingi kunning «ochilgan» holati qolib ketardi. */
    useEffect(() => { setRowLimit(ROWS_STEP); }, [date, view]);
    const shownRows = useMemo(() => day.rows.slice(0, rowLimit), [day.rows, rowLimit]);
    const hiddenRows = day.rows.length - shownRows.length;
    const totals = view === 'day' ? day.totals : monthData.totals;

    /* OLTINCHI PLITKA — HAR DOIM HISOB QATORLARIDAN (2026-11-22 audit).
       Ilgari bugun «To'lov kutmoqda» edi, boshqa kun va oyda esa «Qarzga
       yozildi» — eski `Transaction.status` dan (bu qarz ta'rifi ancha oldin
       olib tashlangan): o'tgan kunda tab «To'lanmagan 11» desa, plitka «0». */
    const waitingTile = (() => {
        if (view === 'day' && payGroups) {
            return {
                amount: payGroups.reduce((s, g) => s + g.due, 0),
                people: payGroups.length,
            };
        }
        const inScope = charges.filter(c => c.status === 'Unpaid' && !c.installmentPlanId
            && (view === 'day' ? dayOf(c) === date : dayOf(c).startsWith(month)));
        return {
            amount: inScope.reduce((s, c) => s + restOf(c), 0),
            people: new Set(inScope.map(c => c.patientId || c.patientName)).size,
        };
    })();

    /* Kassa qutisidagi tab. Boshqa kun ochilsa — yana «To'lov kutmoqda» dan. */
    const [kassaTab, setKassaTab] = useState<'waiting' | 'paid' | 'out'>('waiting');
    /** «To'lov kutmoqda» dagi ism bo'yicha qidiruv */
    const [queueQuery, setQueueQuery] = useState('');
    useEffect(() => { setKassaTab('waiting'); }, [date]);
    const waitingCount = payGroups ? payGroups.filter(g => g.zone === 'due').length + payGroups.filter(g => g.zone === 'stay').length : unpaidItems.length;
    /* Shu oyning o'tgan, harakati bor, lekin yopilmagan kunlari (oxirgi 5 tasi) */
    const unclosedDays = monthData.days
        .filter(d => d.hasActivity && d.date < today && !closureByDate.get(d.date)?.closed)
        .map(d => d.date).slice(-5);

    /* «To'lov kutmoqda» summasi — tab nomida (ilgari alohida plitka edi) */
    const kassaTabs: { id: 'waiting' | 'paid' | 'out'; label: string; count: number; tone: string; sum?: number }[] = [
        { id: 'waiting', label: payGroups ? t('cashbook.tabWaiting') : t('cashbook.tabUnpaid'), count: waitingCount,
          sum: waitingTile.amount,
          tone: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' },
        { id: 'paid', label: t('cashbook.tabPaid'), count: day.rows.length,
          tone: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' },
        { id: 'out', label: t('cashbook.tabOut'), count: day.expenses.length + day.movements.length,
          tone: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300' },
    ];

    return (
        <div className="space-y-5 animate-fade-in">
            {!embedded && (
                <div>
                    <h1 className="text-2xl font-bold text-ink">{t('cashbook.kassa')}</h1>
                    <p className="text-sm text-muted">{t('finance.cash.realMoneyHint')}</p>
                </div>
            )}

            {/* Tepada bitta asosiy tugma, qolgani «Boshqa amallar» ichida —
                `components/cashbook/KassaToolbar.tsx` dagi izohga qarang. */}
            <KassaToolbar
                date={date}
                today={today}
                onPay={onAddTransaction ? () => setIsAdvanceOpen(true) : undefined}
                onExpense={onAddExpense && canAddExpense ? openExpenseModal : undefined}
                onEncashment={onAddCashMovement ? () => openMovement('Encashment') : undefined}
                onExport={perms.can('finance', 'cashbook', 'export') ? handleExport : undefined}
                onDate={changeDate}
                onShiftDate={step => changeDate(shiftDate(date, step))}
            />

            {/* Smenalar — faqat klinikada kuniga bir necha smena bo'lsa */}
            {view === 'day' && multiShift && (
                <div className="flex items-center gap-1 bg-elevated p-1 rounded-xl w-fit">
                    {shiftWindows.map(w => {
                        const active = w.shift === activeShift;
                        return (
                            <button
                                key={w.shift}
                                onClick={() => setSelectedShift(w.shift)}
                                className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all ${active
                                    ? 'bg-surface text-primary-600 shadow-sm'
                                    : 'text-muted hover:text-muted'}`}
                            >
                                {w.shift}-{t('cashbook.smena')}
                                {w.isOpen
                                    ? <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title={t('card.openVisitBadge')} />
                                    : <Check className="w-3 h-3 text-emerald-500" />}
                            </button>
                        );
                    })}
                </div>
            )}

            {view === 'day' && closureStatus.closed && closureStatus.closure && (
                <ClosureBanner
                    status={closureStatus}
                    currentDrawer={drawerNow}
                    canReopen={canReopen && !!onReopenDay}
                    onReopen={handleReopen}
                    onRecount={openCloseModal}
                />
            )}

            {/* KUN — UCH RAQAM (2026-11-22, olti maslahatchi muhokamasi). Ilgari
                oltita edi: «Jami tushum», «Naqd», «Naqdsiz» bitta raqamni uch marta
                ko'rsatardi, «Kassada qoldi» pastdagi yashik hisobi bilan bir xil edi,
                «To'lov kutmoqda» esa tab nomida turadi. Qolgani — kassirning savoli:
                qancha tushdi (naqd va naqdsiz ostida), qancha chiqdi, yashikda qancha. */}
            {/* 2026-11-27 (ko'rinish): uchta baland kartochka bo'sh joy ko'p
                olardi — endi Hisobotdagi bitta KPI qatori, bir xil uslub. */}
            <KpiStrip items={[
                { key: 'in', label: t('cashbook.inTill'), value: totals.gross, unit: "so'm", tone: 'ok',
                  hint: fill(t('cashbook.inTillHint'), num(totals.cashIn), num(totals.nonCashIn)) },
                { key: 'out', label: t('finance.cash.expense'), value: totals.expenseTotal, unit: "so'm",
                  tone: totals.expenseTotal > 0 ? 'bad' : undefined,
                  hint: fill(t('cashbook.naqd_x'), num(totals.cashExpense)) },
                { key: 'drawer', label: t('cashbook.drawerTile'), value: drawerNow, unit: "so'm",
                  tone: drawerNow < 0 ? 'bad' : undefined, hint: t('cashbook.naqd_yashik') },
            ]} />

            {/* Yopilmagan kunlar — kassir unutib qo'ymasin. Bosilsa o'sha kun ochiladi.
                Oylik daftar o'rnida: kassirga oydan faqat shu savol kerak edi. */}
            {unclosedDays.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-900/15 text-sm text-amber-900 dark:text-amber-200">
                    <AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    <span className="font-semibold mr-1">{t('cashbook.unclosedDays')}</span>
                    {unclosedDays.map(d => (
                        <button key={d} type="button" onClick={() => openDay(d)}
                            className="h-7 px-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-surface text-xs font-semibold tabular-nums text-amber-900 dark:text-amber-200 hover:border-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/30 transition-colors">
                            {formatDateLabel(d)}
                        </button>
                    ))}
                </div>
            )}


            {view === 'day' ? (
                <>
                    <Card className="overflow-hidden">
                        <div role="tablist" aria-label={t('cashbook.kassa')}
                            className="flex gap-1 px-3 border-b border-line overflow-x-auto [scrollbar-width:none]">
                            {kassaTabs.map(tb => (
                                <button key={tb.id} type="button" role="tab" aria-selected={kassaTab === tb.id}
                                    onClick={() => setKassaTab(tb.id)}
                                    className={`shrink-0 inline-flex items-center gap-2 px-3 py-3.5 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition-colors ${kassaTab === tb.id
                                        ? 'border-primary-600 text-primary-700 dark:text-primary-300'
                                        : 'border-transparent text-muted hover:text-ink'}`}>
                                    {tb.label}
                                    {tb.count > 0 && (
                                        <span className={`min-w-[1.5rem] h-6 px-1.5 rounded-full text-xs font-bold grid place-items-center tabular-nums ${tb.tone}`}>{tb.count}</span>
                                    )}
                                    {!!tb.sum && tb.sum > 0 && (
                                        <span className="text-sm font-bold tabular-nums text-amber-700 dark:text-amber-300">{num(tb.sum)}</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    <div role="tabpanel" aria-label={kassaTabs.find(x => x.id === kassaTab)?.label}>

                    {/* ── To'lov kutmoqda (bugun) ── */}
                    {kassaTab === 'waiting' && payGroups && (<>
                        {/* Qidiruv — ism bilan, eski qarzlar ham (Moliya rejasi 1-vazifa) */}
                        <div className="px-5 pt-4">
                            <div className="relative max-w-md">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-faint" aria-hidden="true" />
                                <input type="search" value={queueQuery} onChange={e => setQueueQuery(e.target.value)}
                                    aria-label={t('cashbook.searchPatient')} placeholder={t('cashbook.searchPatient')}
                                    className="w-full h-10 pl-9 pr-3 rounded-xl border border-line bg-surface text-sm text-ink placeholder:text-faint focus:ring-2 focus:ring-primary-500 focus:border-primary-500" />
                            </div>
                        </div>
                        <PayQueue
                            bare
                            query={queueQuery}
                            groups={payGroups}
                            totals={totals}
                            drawer={drawerNow}
                            olderDue={olderDueShown}
                            olderGroups={olderGroups}
                            onPay={g => openChargePayment(g.patientName, g.patientId)}
                        />
                    </>)}

                    {/* ── Kunlik to'lovlar ro'yxati (chek, o'chirish) ── */}
                    {kassaTab === 'paid' && (<div>
                        {day.rows.length === 0 ? (
                            <p className="px-5 py-8 text-center text-sm text-muted">{t('finance.cash.noPayments')}</p>
                        ) : (
                            <>
                            <ul className="divide-y divide-line">
                                {shownRows.map(row => (
                                    <li key={row.id} className="px-5 py-3 flex items-center justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium text-ink truncate">
                                                {row.time && <span className="text-faint font-normal mr-2">{row.time}</span>}
                                                {row.patientName}
                                            </p>
                                            <p className="text-[11px] text-faint truncate">
                                                {/* «Belgilanmagan» kassirga hech narsa demaydi — shifokor yo'q bo'lsa yozilmaydi */}
                                                {[row.doctorName !== t('reception.unassigned') ? row.doctorName : '', row.service, (row.methodLabel || getPaymentMethodLabel(row.method)),
                                                    row.receivedByName ? `${t('cashbook.qabul_qildi')}: ${row.receivedByName}` : '']
                                                    .filter(Boolean).join(' · ')}
                                            </p>
                                        </div>
                                        <span className={`text-sm font-bold tabular-nums shrink-0 ${row.isMoneyIn
                                            ? 'text-ink'
                                            : 'text-faint line-through'}`}>
                                            {num(row.amount)}
                                        </span>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                onClick={() => setReceiptTx(transactions.find(t => t.id === row.id) || null)}
                                                title={t('finance.cash.receipt')}
                                                className="p-1.5 rounded-lg text-faint hover:text-primary-600 hover:bg-elevated transition-colors"
                                            >
                                                <Printer className="w-4 h-4" />
                                            </button>
                                            {/* «Tuzatish» (2026-11-28) — xizmatga bog'langan chek:
                                                usul yoki bekor qilish (PaymentFixModal). Ilgari bu
                                                yerda doim o'chiq qalam va axlat qutisi turardi va
                                                egasi ham xato to'lovni tuzata olmasdi. */}
                                            {(() => {
                                                const tx = transactions.find(x => x.id === row.id);
                                                if (!tx?.linkedToCharges || !canFixPayment(tx, fixRights)) return null;
                                                return (
                                                    <button type="button" onClick={() => setFixingTx(tx)}
                                                        className="h-8 px-2.5 rounded-lg text-[13px] font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-900/30">
                                                        {t('fix.button')}
                                                    </button>
                                                );
                                            })()}
                                            {/* Bog'lanmagan chek (avans, eski yozuvlar) — eski qalam/axlat */}
                                            {onUpdateTransaction && canEditPayments && !transactions.find(t => t.id === row.id)?.linkedToCharges && (
                                                <button
                                                    onClick={() => {
                                                        const tx = transactions.find(t => t.id === row.id);
                                                        if (tx) openEdit(tx);
                                                    }}
                                                    disabled={transactions.find(t => t.id === row.id)?.linkedToCharges}
                                                    title={transactions.find(t => t.id === row.id)?.linkedToCharges
                                                        ? t('cashbook.xizmat_qatorlariga_boglangan_chek')
                                                        : t('ui.tuzatish')}
                                                    className="p-1.5 rounded-lg text-faint hover:text-primary-600 hover:bg-elevated transition-colors disabled:opacity-30 disabled:hover:text-faint disabled:hover:bg-transparent disabled:cursor-not-allowed"
                                                >
                                                    <Pencil className="w-4 h-4" />
                                                </button>
                                            )}
                                            {/* Qaytarish — qator bo'yicha, jurnalga tushadi.
                                                Bu yo'l kerak, chunki hammasini to'lab bo'lgan
                                                bemorning "To'lanmagan" ro'yxatida qatori yo'q,
                                                ya'ni boshqa kirish nuqtasi qolmaydi. */}
                                            {canRefundCharges && row.patientId && row.method !== 'Refund' && (
                                                <button
                                                    onClick={() => openChargePayment(row.patientName, row.patientId)}
                                                    title={t('cashbook.qaytarish_yoki_qolgan_qatorlarni')}
                                                    className="p-1.5 rounded-lg text-faint hover:text-amber-600 hover:bg-elevated transition-colors"
                                                >
                                                    <Undo2 className="w-4 h-4" />
                                                </button>
                                            )}
                                            {onDeleteTransaction && canEditPayments && !transactions.find(t => t.id === row.id)?.linkedToCharges && (
                                                <button
                                                    onClick={() => setDeletingRow(row)}
                                                    disabled={transactions.find(t => t.id === row.id)?.linkedToCharges}
                                                    title={transactions.find(t => t.id === row.id)?.linkedToCharges
                                                        ? t('cashbook.xizmat_qatorlariga_boglangan_chek_2')
                                                        : t('ui.ochirish_2')}
                                                    className="p-1.5 rounded-lg text-faint hover:text-red-600 hover:bg-elevated transition-colors disabled:opacity-30 disabled:hover:text-faint disabled:hover:bg-transparent disabled:cursor-not-allowed"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            )}
                                        </div>
                                    </li>
                                ))}
                            </ul>
                            {hiddenRows > 0 && (
                                <div className="px-5 py-3 border-t border-line-soft text-center">
                                    <button type="button" onClick={() => setRowLimit(n => n + ROWS_STEP)}
                                        className="text-sm font-bold text-primary hover:underline">
                                        {t('finance.cash.showMore')} ({hiddenRows})
                                    </button>
                                </div>
                            )}
                            </>
                        )}
                    </div>)}


                    {/* ── To'lanmaganlar: kimdan pul olinmadi ──
                        Faqat O'TGAN kun uchun. Bugungi to'lanmaganlar —
                        yuqoridagi to'lov navbatining o'zi; ikkinchi ro'yxat
                        o'sha odamlarni qator-qator takrorlardi. */}
                    {kassaTab === 'waiting' && !payGroups && (
                    <div>
                        {unpaidItems.length > 0 && (
                            <div className="px-5 py-3 border-b border-line-soft flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold text-muted">{t('finance.cash.unpaid')}</span>
                                <span className="text-sm font-black text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
                                    {num(unpaidTotal)} UZS
                                </span>
                            </div>
                        )}
                        {olderDue > 0 && (
                            <div className="px-5 py-2 bg-amber-50 dark:bg-amber-900/20 border-b border-amber-200 dark:border-amber-800">
                                <p className="text-[11px] text-amber-800 dark:text-amber-200">{t('finance.cash.debtFromOtherDays')}<b className="tabular-nums">{num(olderDue)} UZS</b>
                                </p>
                            </div>
                        )}
                        {unpaidItems.length === 0 ? (
                            <div className="px-5 py-10 text-center">
                                <Check className="w-8 h-8 text-emerald-500 mx-auto mb-2" />
                                <p className="text-sm text-muted">{t('cashbook.dayEmptyOld')}</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-line">
                                {unpaidItems.map(item => (
                                    <li key={`${item.kind}-${item.id}`} className="px-5 py-3 flex items-center justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium text-ink truncate">
                                                {item.patientName}
                                            </p>
                                            <p className="text-[11px] text-faint truncate">
                                                <span className="text-primary-600 dark:text-primary-400 font-bold">{t('finance.cash.orderedByDoctor')}</span>
                                                {item.doctorName && <><span className="mx-1.5">.</span>{item.doctorName}</>}
                                                {item.service && <><span className="mx-1.5">.</span>{item.service}</>}
                                            </p>
                                        </div>
                                        <span className="text-sm font-bold tabular-nums shrink-0 text-amber-600 dark:text-amber-400">
                                            {item.amount ? num(item.amount) : '—'}
                                        </span>
                                        <button
                                            onClick={() => openChargePayment(item.patientName, item.patientId)}
                                            className="shrink-0 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors"
                                        >{t('finance.cash.pay')}</button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                    )}

                    {/* ── Xarajat va inkassatsiya ── */}
                    {kassaTab === 'out' && day.expenses.length === 0 && day.movements.length === 0 && (
                        <div className="px-5 py-10 text-center">
                            <p className="text-sm text-muted">{t('cashbook.noOut')}</p>
                            {onAddExpense && canAddExpense && (
                                <button type="button" onClick={openExpenseModal}
                                    className="mt-2 text-sm font-bold text-red-700 dark:text-red-300 hover:underline">
                                    {t('cashbook.xarajat_qoshish')}
                                </button>
                            )}
                        </div>
                    )}
                    {kassaTab === 'out' && day.expenses.length > 0 && (
                    <div>
                        <div className="px-5 py-3 border-b border-line-soft flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <TrendingDown className="w-4 h-4 text-faint" />
                                <h3 className="text-sm font-bold text-ink">{t('cashbook.xarajatlar')}</h3>
                                <span className="text-xs text-faint">({day.expenses.length} {t('ui.ta')})</span>
                            </div>
                            <span className="text-sm font-black text-red-600 dark:text-red-400 tabular-nums">
                                {num(day.totals.expenseTotal)} UZS
                            </span>
                        </div>
                        {day.expenses.length === 0 ? (
                            <div className="px-5 py-8 text-center">
                                <p className="text-sm text-muted">{t('finance.cash.noExpenses')}</p>
                                {onAddExpense && canAddExpense && (
                                    <button
                                        onClick={openExpenseModal}
                                        className="mt-2 text-xs font-bold text-primary-600 dark:text-primary-400 hover:underline"
                                    >
                                        {t('cashbook.xarajat_qoshish')}
                                    </button>
                                )}
                            </div>
                        ) : (
                            <ul className="divide-y divide-line">
                                {day.expenses.map(e => {
                                    const src = expenseSource(e);
                                    const editable = !src && !!onUpdateExpense && canEditExpenses && !closureStatus.closed;
                                    return (
                                    <li key={e.id} className="px-5 py-3 flex items-center justify-between gap-3">
                                        <div className="min-w-0 flex-1">
                                            <p className="text-sm font-medium text-ink truncate">{e.title}</p>
                                            <p className="text-[11px] text-faint truncate">
                                                {EXPENSE_CATEGORY_LABELS[e.category] || e.category}
                                                <span className="mx-1.5">·</span>
                                                {getPaymentMethodLabel(e.method)}
                                                {/* Avtomatik xarajat qayerdan kelgani ko'rinib tursin —
                                                    kassir uni qidirib yurmasin. */}
                                                {src && <><span className="mx-1.5">·</span><span className="text-faint">{src}</span></>}
                                                {/* Kim yozgani (registrator yozsa — «yozdi: …») va izoh */}
                                                {e.note && <><span className="mx-1.5">·</span>{e.note}</>}
                                            </p>
                                        </div>
                                        <span className="text-sm font-bold text-red-600 dark:text-red-400 tabular-nums shrink-0">
                                            −{num(e.amount)}
                                        </span>
                                        {editable ? (
                                            <button
                                                onClick={() => openExpenseEdit(e)}
                                                title={t('ui.tuzatish')}
                                                aria-label={fill(t('cashbook.x_tuzatish'), e.title)}
                                                className="shrink-0 p-1.5 rounded-lg text-faint hover:text-primary-600 hover:bg-elevated transition-colors"
                                            ><Pencil className="w-3.5 h-3.5" /></button>
                                        ) : (
                                            <span className="shrink-0 w-[26px]" />
                                        )}
                                    </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                    )}

                    {/* ── Kassa harakatlari — bo'lsagina ── */}
                    {kassaTab === 'out' && day.movements.length > 0 && (
                    <div className="border-t border-line">
                            <div className="px-5 py-3 border-b border-line-soft flex items-center gap-2">
                                <ArrowDownToLine className="w-4 h-4 text-faint" />
                                <h3 className="text-sm font-bold text-ink">{t('finance.cash.cashMoves')}</h3>
                                <span className="text-xs text-faint">({day.movements.length} {t('ui.ta')})</span>
                            </div>
                            {day.movements.length === 0 ? (
                                <div className="px-5 py-8 text-center">
                                    <p className="text-sm text-muted">{t('finance.cash.noCashInOut')}</p>
                                    {onAddCashMovement && (
                                        <div className="flex items-center justify-center gap-3 mt-3">
                                            <button
                                                onClick={() => openMovement('Encashment')}
                                                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                                            >
                                                {t('cashbook.inkassatsiya')}
                                            </button>
                                            <button
                                                onClick={() => openMovement('Refund')}
                                                className="text-xs font-bold text-muted hover:underline"
                                            >
                                                {t('cashbook.qaytarish')}
                                            </button>
                                        </div>
                                    )}
                                </div>
                            ) : (
                            <ul className="divide-y divide-line">
                                {day.movements.map(m => {
                                    const isOut = m.type === 'Encashment' || m.type === 'Refund';
                                    return (
                                        <li key={m.id} className="px-5 py-3 flex items-center justify-between gap-3">
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-ink">
                                                    {CASH_MOVEMENT_LABELS[m.type] || m.type}
                                                </p>
                                                <p className="text-[11px] text-faint truncate">
                                                    {getPaymentMethodLabel(m.method)}
                                                    {m.createdByName && <><span className="mx-1.5">·</span>{m.createdByName}</>}
                                                    {m.note && <><span className="mx-1.5">·</span>{m.note}</>}
                                                </p>
                                            </div>
                                            <span className={`text-sm font-bold tabular-nums shrink-0 ${isOut
                                                ? 'text-indigo-600 dark:text-indigo-400'
                                                : 'text-emerald-600 dark:text-emerald-400'}`}>
                                                {isOut ? '−' : '+'}{num(m.amount)}
                                            </span>
                                            {onDeleteCashMovement && (
                                                <button
                                                    onClick={() => onDeleteCashMovement(m.id).catch(() => { })}
                                                    title={t('ui.ochirish')}
                                                    className="p-1.5 rounded-lg text-faint hover:text-red-600 hover:bg-elevated transition-colors shrink-0"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                            )}
                    </div>
                    )}

                    </div>
                    </Card>

                    {/* ── Smena holati ──────────────────────────────────────
                        Kim kassada turgani. Majburiy emas: ochmasdan ham
                        ishlash mumkin, lekin ochilgan bo'lsa kunni yopishda
                        boshlang'ich naqd kimning so'zi ekani ma'lum bo'ladi. */}
                    {!closureStatus.closed && date === today && openedShift && (
                        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800">
                            <LockOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            <span className="text-sm text-emerald-900 dark:text-emerald-200">
                                {t('cashbook.smena_ochiq')}{openedShift.openedByName ? ` — ${openedShift.openedByName}` : ''}
                                {openedShift.openedAt ? ` · ${new Date(openedShift.openedAt).toLocaleTimeString('uz-UZ', { hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                            <span className="text-xs text-emerald-700 dark:text-emerald-300 ml-auto tabular-nums">
                                {t('cashbook.boshlangich_naqd')} {num(openedShift.openingCash || 0)}
                            </span>
                        </div>
                    )}

                    {/* ── Naqd yashik hisobi ── */}
                    {/* «Kunni yopish» — tepada, sana yonida (bitta joy). Bu yerda
                        faqat hisob: yashikda qancha bo'lishi kerak. */}
                    <CashFlowPanel
                        day={day}
                        closure={closureStatus}
                        drawer={drawerNow}
                        /* «Kunni yopish» — shu yerda, yashikda bo'lishi kerak bo'lgan summa yonida (bitta joy) */
                        onClose={onCloseDay ? openCloseModal : undefined}
                    />

                    {/* -- O'zgarishlar izi — faqat egaga -- */}
                    {canReopen && (
                    <Card className="overflow-hidden">
                        <button
                            onClick={toggleAudit}
                            className="w-full px-5 py-4 flex items-center gap-2 text-left hover:bg-elevated transition-colors"
                        >
                            <History className="w-4 h-4 text-faint" />
                            <h2 className="text-sm font-bold text-ink">{t('finance.cash.auditTrail')}</h2>
                            <span className="text-xs text-faint">{t('cashbook.kim_nimani_ochirgan_yoki')}</span>
                            <ChevronDown className={`w-4 h-4 text-faint ml-auto transition-transform ${auditOpen ? 'rotate-180' : ''}`} />
                        </button>
                        {auditOpen && (
                            <div className="border-t border-line-soft">
                                {auditLoading ? (
                                    <p className="px-5 py-6 text-center text-sm text-faint">{t('ui.yuklanmoqda_2')}</p>
                                ) : auditLogs.length === 0 ? (
                                    <p className="px-5 py-6 text-center text-sm text-muted">{t('finance.cash.noChanges')}</p>
                                ) : (
                                    <ul className="divide-y divide-line">
                                        {auditLogs.map(log => (
                                            <li key={log.id} className="px-5 py-3 flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-sm text-ink">{log.summary}</p>
                                                    <p className="text-[11px] text-faint">
                                                        {log.byName || t('staff.xodim')}
                                                        <span className="mx-1.5">.</span>
                                                        {new Date(log.createdAt).toLocaleString('uz-UZ')}
                                                    </p>
                                                </div>
                                                {log.afterClose && (
                                                    <span className="shrink-0 text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2 py-0.5 rounded-full">
                                                        {t('cashbook.yopilgandan_keyin')}
                                                    </span>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        )}
                    </Card>
                    )}

                </>
            ) : (
                /* ── Oylik daftar ── */
                <Card className="overflow-hidden">
                    <div className="px-5 py-4 border-b border-line-soft flex items-center gap-2">
                        <CalendarDays className="w-4 h-4 text-faint" />
                        <h2 className="text-sm font-bold text-ink">{t('finance.cash.dayBook')}</h2>
                        <span className="text-xs text-faint">{t('cashbook.kunni_bosing_osha_kun')}</span>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead className="bg-elevated">
                                <tr>
                                    <th className="px-4 py-3 text-left text-[11px] font-bold text-muted uppercase sticky left-0 bg-elevated z-10">{t('common.day')}</th>
                                    <th className="px-3 py-3 text-right text-[11px] font-bold text-muted uppercase">{t('finance.cash.cash')}</th>
                                    <th className="px-3 py-3 text-right text-[11px] font-bold text-muted uppercase">{t('finance.cash.cashless')}</th>
                                    <th className="px-3 py-3 text-right text-[11px] font-bold text-muted uppercase">{t('common.total')}</th>
                                    <th className="px-3 py-3 text-right text-[11px] font-bold text-muted uppercase">{t('finance.cash.expense')}</th>
                                    <th className="px-3 py-3 text-right text-[11px] font-bold text-muted uppercase whitespace-nowrap">{t('finance.cash.leftInDrawer')}</th>
                                    <th className="px-3 py-3 text-center text-[11px] font-bold text-muted uppercase whitespace-nowrap">{t('inventory.thStatus')}</th>
                                    {doctorCols.map(col => (
                                        <th key={col.id} className="px-3 py-3 text-right text-[11px] font-bold text-faint uppercase whitespace-nowrap min-w-[100px]">
                                            {col.name}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {monthData.days.map(d => (
                                    <tr
                                        key={d.date}
                                        onClick={() => openDay(d.date)}
                                        className={`cursor-pointer transition-colors hover:bg-primary-50 dark:hover:bg-primary-900/10 ${!d.hasActivity ? 'opacity-40' : ''
                                            } ${d.date === today ? 'bg-primary-50/50 dark:bg-primary-900/10' : ''}`}
                                    >
                                        <td className="px-4 py-2.5 font-semibold text-ink sticky left-0 bg-surface z-10 whitespace-nowrap">
                                            {String(d.day).padStart(2, '0')}
                                            {d.date === today && <span className="ml-2 text-[10px] text-primary-600 font-bold">{t('cashbook.bugun')}</span>}
                                        </td>
                                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                                            {d.totals.cashIn ? num(d.totals.cashIn) : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right tabular-nums text-blue-600 dark:text-blue-400">
                                            {d.totals.nonCashIn ? num(d.totals.nonCashIn) : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right tabular-nums font-bold text-ink">
                                            {d.totals.gross ? num(d.totals.gross) : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right tabular-nums text-red-600 dark:text-red-400">
                                            {d.totals.expenseTotal ? `−${num(d.totals.expenseTotal)}` : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-amber-600 dark:text-amber-400">
                                            {d.totals.drawer ? num(d.totals.drawer) : '—'}
                                        </td>
                                        <td className="px-3 py-2.5 text-center">
                                            <ClosureChip status={closureByDate.get(d.date)} hasActivity={d.hasActivity} />
                                        </td>
                                        {doctorCols.map(col => (
                                            <td key={col.id} className="px-3 py-2.5 text-right tabular-nums text-muted">
                                                {d.byDoctor[col.id] ? num(d.byDoctor[col.id]) : <span className="text-faint">·</span>}
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="bg-elevated border-t-2 border-line">
                                <tr>
                                    <td className="px-4 py-3 font-black text-ink sticky left-0 bg-elevated z-10">{t('cashbook.jami')}</td>
                                    <td className="px-3 py-3 text-right font-black tabular-nums text-emerald-600 dark:text-emerald-400">{num(monthData.totals.cashIn)}</td>
                                    <td className="px-3 py-3 text-right font-black tabular-nums text-blue-600 dark:text-blue-400">{num(monthData.totals.nonCashIn)}</td>
                                    <td className="px-3 py-3 text-right font-black tabular-nums text-ink">{num(monthData.totals.gross)}</td>
                                    <td className="px-3 py-3 text-right font-black tabular-nums text-red-600 dark:text-red-400">−{num(monthData.totals.expenseTotal)}</td>
                                    <td className="px-3 py-3 text-right font-black tabular-nums text-amber-600 dark:text-amber-400">{num(monthData.totals.drawer)}</td>
                                    <td className="px-3 py-3 text-center text-[11px] font-bold text-muted whitespace-nowrap">
                                        {monthData.days.filter(d => closureByDate.get(d.date)?.closed).length}
                                        {' / '}
                                        {monthData.days.filter(d => d.hasActivity).length} {t('ui.yopilgan')}
                                    </td>
                                    {doctorCols.map(col => {
                                        const total = monthData.days.reduce((s, d) => s + (d.byDoctor[col.id] || 0), 0);
                                        return (
                                            <td key={col.id} className="px-3 py-3 text-right font-black tabular-nums text-ink">
                                                {total ? num(total) : '—'}
                                            </td>
                                        );
                                    })}
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </Card>
            )}

            {/* ── Bemorning qatorlarini to'lash ── */}
            {payingPatient && (
                <ChargePaymentModal
                    isOpen={!!payingPatient}
                    onClose={() => setPayingPatient(null)}
                    patientName={payingPatient.name}
                    charges={payingCharges}
                    patientId={payingPatient.patientId}
                    receivedByName={currentUserName}
                    role={userRole}
                    clinic={currentClinic}
                    addToast={addToast}
                    onDone={() => { onChargesChanged?.(); loadHereNow(); }}
                />
            )}

            {/* ── Avans to'ldirish ──────────────────────────────────────
                Xizmat tanlanadi, qator yaratiladi va darhol to'lanadi —
                shifokor yaratgan qatorlar bilan bir xil yo'l. */}
            <ServicePaymentModal
                isOpen={isAdvanceOpen}
                onClose={() => { setIsAdvanceOpen(false); setAdvancePatient(null); }}
                patient={advancePatient}
                services={services}
                receivedByName={currentUserName}
                clinic={currentClinic}
                addToast={addToast}
                onDone={() => onChargesChanged?.()}
                discountLimit={perms.limit('money', 'discount')}
                onPayDebt={p => { setIsAdvanceOpen(false); setAdvancePatient(null); openChargePayment(`${p.lastName} ${p.firstName}`.trim(), p.id); }}
            />

            {/* ── Xarajat yozish ── */}
            <Modal
                isOpen={isExpenseOpen}
                onClose={() => { setIsExpenseOpen(false); setEditingExpense(null); }}
                title={`${editingExpense ? t('cashbook.xarajatni_tuzatish') : t('ui.xarajat')} — ${formatDateLabel(date)}`}
                className="max-w-md"
            >
                <div className="space-y-4">
                    <Select
                        label={t('finance.cash.category')}
                        value={expenseForm.category}
                        onChange={e => setExpenseForm(f => ({ ...f, category: e.target.value as ExpenseCategory }))}
                        options={(canEditExpenses ? KASSA_EXPENSE_CATEGORIES : RECEPTION_EXPENSE_CATEGORIES).map(c => ({ value: c, label: EXPENSE_CATEGORY_LABELS[c] }))}
                    />

                    {/* Bo'lim ixtiyoriy: "qaysi bo'lim foydali" hisoboti
                        shundan quriladi. Bo'sh qolsa — "umumiy xarajat". */}
                    {departments.length > 0 && (
                        <div>
                            <Select
                                label={t('ui.bolim')}
                                value={expenseForm.departmentId}
                                onChange={e => setExpenseForm(f => ({ ...f, departmentId: e.target.value }))}
                            >
                                <option value="">{t('finance.cash.noDepartment')}</option>
                                {departments.filter(d => d.isActive).map(d => (
                                    <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                            </Select>
                            <p className="text-[11px] text-faint mt-1">{t('finance.cash.deptExpenseHint')}</p>
                        </div>
                    )}

                    <Input
                        label={t('cashbook.nomi')}
                        value={expenseForm.title}
                        onChange={e => setExpenseForm(f => ({ ...f, title: e.target.value }))}
                        placeholder={t('finance.cash.expensePlaceholder')}
                        autoFocus
                    />

                    <Input
                        label={t('finance.cash.amountRequired')}
                        type="number"
                        value={expenseForm.amount}
                        onChange={e => setExpenseForm(f => ({ ...f, amount: e.target.value }))}
                        onWheel={e => e.currentTarget.blur()}
                        placeholder="0"
                    />

                    <div>
                        <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">{t('finance.cash.paidFrom')}</label>
                        <div className="flex gap-2 flex-wrap">
                            {(canEditExpenses ? EXPENSE_PAYMENT_METHODS : EXPENSE_PAYMENT_METHODS.filter(x => x === 'Cash')).map(m => (
                                <button
                                    key={m}
                                    type="button"
                                    onClick={() => setExpenseForm(f => ({ ...f, method: m }))}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${expenseForm.method === m
                                        ? 'bg-red-500 text-white border-red-500'
                                        : 'bg-surface text-muted border-line hover:border-red-400'}`}
                                >
                                    {getPaymentMethodLabel(m)}
                                </button>
                            ))}
                        </div>
                        <p className="text-[11px] text-faint mt-1.5">
                            {t('cashbook.naqd_tanlansa_kassadagi_pul')}
                        </p>
                        {/* NAQD YASHIQDA YETARLI PUL BORMI. Yashiqda jismonan
                            yo'q pulni chiqarib bo'lmaydi, lekin hech qanday
                            tekshiruv yo'q edi va «Kassada qoldi» manfiy
                            songa tushib ketardi (audit XC-13).

                            To'sib qo'ymaymiz: kun boshidagi qoldiq
                            kiritilmagan bo'lsa hisob haqiqatdan past
                            bo'lishi mumkin va xarajatni yozmaslik
                            yomonroq. Ogohlantiramiz. */}
                        {expenseForm.method === 'Cash' && expenseAmount > cashOnHand && (
                            <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">
                                {t('cashbook.kassadagi_naqd')} — {num(cashOnHand)} {t('cashbook.som_bu_xarajatdan_keyin')}{num(cashOnHand - expenseAmount)}{t('cashbook.kun_boshidagi_qoldiq_kiritilganini')}
                            </p>
                        )}
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">{t('finance.cash.noteOptional')}</label>
                        <textarea
                            value={expenseForm.note}
                            onChange={e => setExpenseForm(f => ({ ...f, note: e.target.value }))}
                            rows={2}
                            className="w-full px-3 py-2.5 bg-surface border border-line rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary-500/20 placeholder-faint"
                        />
                    </div>

                    <p className="text-[11px] text-faint">
                        {t('cashbook.oylik_va_shifokor_ulushi')}
                    </p>

                    <div className="flex gap-2">
                        {/* O'chirish faqat tuzatishda va faqat qo'lda yozilgan
                            xarajatda: avtomatiklar bu oynaga umuman
                            tushmaydi. */}
                        {editingExpense && onDeleteExpense && (
                            <button
                                onClick={handleDeleteExpense}
                                disabled={expenseDeleting || expenseSaving}
                                title={t('ui.ochirish')}
                                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg font-bold text-sm text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50 transition-all"
                            >
                                {expenseDeleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            </button>
                        )}
                        <Button variant="secondary" className="flex-1" onClick={() => { setIsExpenseOpen(false); setEditingExpense(null); }}>{t('ui.bekor')}</Button>
                        <button
                            onClick={handleSaveExpense}
                            disabled={expenseSaving || expenseDeleting || !canSaveExpense}
                            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-bold text-sm text-white bg-red-500 hover:bg-red-600 disabled:bg-red-500/50 disabled:cursor-not-allowed transition-all"
                        >
                            {expenseSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                            {expenseSaving ? t('ui.saqlanmoqda_2') : t('ui.saqlash')}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* ── Kassa harakati (inkassatsiya / qaytarish) ── */}
            <Modal
                isOpen={movementType !== null}
                onClose={() => setMovementType(null)}
                title={movementType ? `${CASH_MOVEMENT_LABELS[movementType]} — ${formatDateLabel(date)}` : ''}
                className="max-w-md"
            >
                <div className="space-y-4">
                    <div className="rounded-xl bg-elevated p-4 flex justify-between text-sm">
                        <span className="text-muted">{t('finance.cash.expectedNow')}</span>
                        <span className="font-black tabular-nums text-amber-600 dark:text-amber-400">
                            {num(drawerNow)}
                        </span>
                    </div>

                    <Input
                        label={t('finance.cash.amountRequired')}
                        type="number"
                        value={movementForm.amount}
                        onChange={e => setMovementForm(f => ({ ...f, amount: e.target.value }))}
                        onWheel={e => e.currentTarget.blur()}
                        placeholder="0"
                        autoFocus
                    />

                    {movementType === 'Encashment' && (
                        <button
                            type="button"
                            onClick={() => setMovementForm(f => ({ ...f, amount: String(Math.max(0, Math.round(drawerNow))) }))}
                            className="text-xs font-bold text-primary-600 dark:text-primary-400 hover:underline"
                        >
                            {t('cashbook.hammasini_olish')}{num(drawerNow)})
                        </button>
                    )}

                    {movementType === 'Refund' && patients.length > 0 && (
                        <Select
                            label={t('finance.cash.patientOptional')}
                            value={movementForm.patientId}
                            onChange={e => setMovementForm(f => ({ ...f, patientId: e.target.value }))}
                            options={[
                                { value: '', label: t('ui.tanlanmagan') },
                                ...patients.map(pt => ({ value: pt.id, label: `${formatFullName(pt)}` })),
                            ]}
                        />
                    )}

                    <div>
                        <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">{t('finance.cash.noteOptional')}</label>
                        <textarea
                            value={movementForm.note}
                            onChange={e => setMovementForm(f => ({ ...f, note: e.target.value }))}
                            rows={2}
                            placeholder={movementType === 'Encashment' ? 'Kimga topshirildi' : t('cashbook.nima_uchun_qaytarildi')}
                            className="w-full px-3 py-2.5 bg-surface border border-line rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary-500/20 placeholder-faint"
                        />
                    </div>

                    <p className="text-[11px] text-faint">
                        {t('cashbook.bu_xarajat_emas_kassadagi')}
                    </p>

                    <div className="flex gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => setMovementType(null)}>{t('ui.bekor')}</Button>
                        <button
                            onClick={handleSaveMovement}
                            disabled={movementSaving || !canSaveMovement}
                            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-bold text-sm text-white bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-600/50 disabled:cursor-not-allowed transition-all"
                        >
                            {movementSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                            {movementSaving ? t('ui.saqlanmoqda_2') : t('ui.saqlash')}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* ── To'lovni o'chirish tasdig'i ── */}
            <Modal
                isOpen={deletingRow !== null}
                onClose={() => setDeletingRow(null)}
                title={t('cashbook.tolovni_ochirish')}
                className="max-w-md"
            >
                <div className="space-y-4">
                    <p className="text-sm text-muted">
                        <b>{deletingRow?.patientName}</b> — <b>{num(deletingRow?.amount || 0)} UZS</b> {t('cashbook.tolovi_ochiriladi')}
                    </p>
                    {closureStatus.closed && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20 p-3">
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                                {t('cashbook.bu_kun_allaqachon_yopilgan')}
                            </p>
                        </div>
                    )}
                    <p className="text-[11px] text-faint">
                        {t('cashbook.ochirish_izda_qoladi_kim')}
                    </p>
                    <div className="flex gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => setDeletingRow(null)}>{t('ui.bekor')}</Button>
                        <button
                            onClick={handleDeleteRow}
                            disabled={deleting}
                            className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-bold text-sm text-white bg-red-500 hover:bg-red-600 disabled:bg-red-500/50 transition-all"
                        >
                            {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                            {deleting ? "O'chirilmoqda..." : t('ui.ochirish_2')}
                        </button>
                    </div>
                </div>
            </Modal>

            {/* QARZNI YOPISH OYNASI OLIB TASHLANDI.

                U `Transaction.status === 'Pending'` qatorlarini yopardi —
                qarzning eski, uchinchi ta'rifi. Bunday qatorlarni faqat
                bemor kartasidagi to'lov oynasi yaratardi va u endi yo'q.
                Qarz — to'lanmagan hisob qatori, u yuqoridagi ro'yxatdan
                `ChargePaymentModal` bilan yopiladi.

                Eski ma'lumotdagi `Pending` cheklar tarixda qoladi. */}


            {/* -- To'lovni tuzatish -- */}
            <Modal
                isOpen={editingTx !== null}
                onClose={() => setEditingTx(null)}
                title={t('cashbook.tolovni_tuzatish')}
                className="max-w-md"
            >
                <div className="space-y-4">
                    <div className="rounded-xl bg-elevated p-4">
                        <p className="text-sm font-medium text-ink">{editingTx?.patientName}</p>
                        <p className="text-[11px] text-faint">
                            {editingTx?.service}
                            <span className="mx-1.5">.</span>
                            {editingTx?.date}
                        </p>
                    </div>

                    <Input
                        label={t('finance.cash.amountRequired')}
                        type="number"
                        value={editForm.amount}
                        onChange={e => setEditForm(f => ({ ...f, amount: e.target.value }))}
                        onWheel={e => e.currentTarget.blur()}
                        autoFocus
                    />

                    <div>
                        <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">{t('finance.cash.paymentMethod')}</label>
                        <div className="flex gap-2 flex-wrap">
                            {PAYMENT_METHODS.filter(m => m.key !== 'Balance').map(m => (
                                <button
                                    key={m.key}
                                    type="button"
                                    onClick={() => setEditForm(f => ({ ...f, type: m.key }))}
                                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${editForm.type === m.key
                                        ? 'bg-primary-600 text-white border-primary-600'
                                        : 'bg-surface text-muted border-line hover:border-primary-400'}`}
                                >
                                    {m.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {closureStatus.closed && (
                        <div className="rounded-xl border border-amber-300 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20 p-3">
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                                {t('cashbook.bu_kun_yopilgan_ozgartirsangiz')}
                            </p>
                        </div>
                    )}

                    <div className="flex gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => setEditingTx(null)}>{t('ui.bekor')}</Button>
                        <Button className="flex-1" onClick={handleSaveEdit} disabled={editSaving || !canSaveEdit}>
                            {editSaving ? t('ui.saqlanmoqda_2') : t('ui.saqlash')}
                        </Button>
                    </div>
                </div>
            </Modal>

            {/* ── To'lovni tuzatish ── */}
            <PaymentFixModal
                clinic={currentClinic}
                tx={fixingTx}
                onClose={() => setFixingTx(null)}
                onChanged={() => { onChargesChanged?.(); loadHereNow(); }}
                onRepay={(name, patientId) => openChargePayment(name, patientId)}
            />

            {/* ── Chek ── */}
            <ReceiptModal
                isOpen={receiptTx !== null}
                onClose={() => setReceiptTx(null)}
                transaction={receiptTx}
                clinic={currentClinic || undefined}
            />

            {/* ── Kunni yopish modali ── */}
            <Modal
                isOpen={isCloseOpen}
                onClose={() => setIsCloseOpen(false)}
                title={fill(t('cashbook.kunni_yopish_x'), formatDateLabel(date))}
            >
                <div className="space-y-5">
                    <div className="rounded-xl bg-elevated p-4 space-y-2 text-sm">
                        {/* QATORLAR JAMIGA TENG CHIQADI (2026-11-22). Ilgari bu yerda
                            uch qator (boshlang'ich + naqd kirim − xarajat) turar, jami
                            esa serverdan kelardi va u qaytarish va inkassatsiyani ham
                            ayirardi — kassir qo'shib chiqsa, son to'g'ri kelmasdi.
                            Endi qatorlar ham o'sha server hisobidan. */}
                        {closeSteps.map(s => (
                            <div key={s.label} className="flex justify-between text-muted">
                                <span>{s.label}</span>
                                <span className={`font-semibold tabular-nums ${s.sign < 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                                    {s.sign < 0 ? '−' : s.sign > 0 ? '+' : ''}{num(s.value)}
                                </span>
                            </div>
                        ))}
                        <div className="flex justify-between pt-2 border-t border-line text-base">
                            <span className="font-bold text-ink">{t('finance.cash.ledgerInDrawer')}</span>
                            <span className="font-black tabular-nums text-amber-600 dark:text-amber-400">
                                {expectedLoading ? '…' : num(expectedForClose)}
                            </span>
                        </div>
                        {serverExpected && (
                            <p className="text-[11px] text-faint pt-1">
                                {t('cashbook.server_hisobi')}: {serverExpected.sources?.paymentCount ?? 0} {t('cashbook.tolov_boshlangich')} {num(serverExpected.openingCash)}
                                {serverExpected.sources?.openingFrom ? ` (${formatDateLabel(String(serverExpected.sources.openingFrom))} yopilishidan)` : ''}
                            </p>
                        )}
                        {expectedError && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                                {t('cashbook.server_hisobi_olinmadi_2')}{expectedError}{t('cashbook.ekrandagi_hisob_bilan_yopiladi')}
                            </p>
                        )}
                    </div>

                    {/* YOPILMAGAN QATORLAR. Kassa sog' kelishi mumkin, lekin
                        kunning xizmatlari to'lanmagan bo'lib qolishi ham
                        mumkin: kassir hammasini to'g'ri sanaydi, bemorlarning
                        yarmi esa to'lamasdan ketgan. Ilgari kun yopilishida bu
                        savol umuman berilmasdi. Taqiq emas — ko'rinishi kerak. */}
                    {serverExpected?.openCharges && serverExpected.openCharges.count > 0 && (
                        <div className="rounded-xl p-4 border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-900/20">
                            <div className="flex items-start gap-2">
                                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                                <div>
                                    <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                                        {t('cashbook.bugun_2')} {serverExpected.openCharges.count} {t('cashbook.xizmat_tolanmagan')}
                                        — {num(serverExpected.openCharges.due)} UZS
                                    </p>
                                    <p className="text-xs text-amber-800 dark:text-amber-300 mt-1">
                                        {serverExpected.openCharges.patients} {t('cashbook.bemor_kassa_togri_kelishi')}
                                    </p>
                                </div>
                            </div>
                        </div>
                    )}

                    <div>
                        <Input
                            label={t('finance.cash.countedCashLabel')}
                            type="number"
                            value={countedInput}
                            onChange={e => setCountedInput(e.target.value)}
                            onWheel={e => e.currentTarget.blur()}
                            placeholder="0"
                            autoFocus
                        />
                        {/* Ilgari bu yerda "hisob bo'yicha summani qo'yish"
                            tugmasi bor edi. U bir bosishda farqni nolga
                            aylantirardi — ya'ni sanashning o'zi ma'nosiz
                            bo'lib qolardi. Olib tashlandi (C6). */}
                        <p className="mt-2 text-[11px] text-faint">
                            {t('cashbook.pulni_sanab_haqiqiy_summani')}
                        </p>
                    </div>

                    {countedInput.trim() !== '' && isFinite(countedValue) && (
                        <div className={`rounded-xl p-4 border ${Math.abs(previewDifference) < 1
                            ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-900/20'
                            : 'border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20'}`}>
                            <div className="flex items-center justify-between">
                                <span className="text-sm font-bold text-ink">{t('ui.farq')}</span>
                                <span className={`text-lg font-black tabular-nums ${Math.abs(previewDifference) < 1
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-red-600 dark:text-red-400'}`}>
                                    {previewDifference > 0 ? '+' : ''}{num(previewDifference)}
                                </span>
                            </div>
                            <p className="text-xs text-muted mt-1">
                                {Math.abs(previewDifference) < 1
                                    ? t('cashbook.kassa_togri_keldi_2')
                                    : previewDifference > 0
                                        ? t('cashbook.kassada_hisobdan_kop_pul')
                                        : t('cashbook.kassada_hisobdan_kam_pul')}
                            </p>
                        </div>
                    )}

                    {/* RAHBARGA TOPSHIRILDI — kun oxirida egaga berilgan naqd.
                        Yozilsa inkassatsiya bo'ladi; qolgani ertangi kun boshi. */}
                    {onAddCashMovement && countedInput.trim() !== '' && isFinite(countedValue) && (
                        <div>
                            <div className="flex items-end gap-2">
                                <div className="flex-1">
                                    <Input
                                        label={t('cashbook.handedLabel')}
                                        type="number"
                                        value={handedInput}
                                        onChange={e => setHandedInput(e.target.value)}
                                        onWheel={e => e.currentTarget.blur()}
                                        placeholder="0"
                                        error={handedTooMuch ? t('cashbook.handedTooMuch') : undefined}
                                    />
                                </div>
                                <Button type="button" variant="secondary" onClick={() => setHandedInput(String(Math.max(0, countedValue)))}>
                                    {t('cashbook.handAll')}
                                </Button>
                            </div>
                            <p className="mt-1.5 text-sm font-semibold text-ink tabular-nums">
                                {fill(t('cashbook.leftInDrawer'), num(leftInDrawer))}
                            </p>
                        </div>
                    )}

                    {/* Terminal va Click — ixtiyoriy, kiritilsa solishtiriladi */}
                    {(expectedCard > 0 || expectedClick > 0) && (
                        <div className="space-y-3 pt-1">
                            <p className="text-xs font-bold text-muted uppercase tracking-wider">{t('finance.cash.compareCashless')}</p>
                            {expectedCard > 0 && (
                                <ReconRow
                                    label={t('finance.cash.terminalZ')}
                                    expected={expectedCard}
                                    value={countedCardInput}
                                    onChange={setCountedCardInput}
                                    counted={countedCardValue}
                                />
                            )}
                            {expectedClick > 0 && (
                                <ReconRow
                                    label={t('finance.cash.clickPayme')}
                                    expected={expectedClick}
                                    value={countedClickInput}
                                    onChange={setCountedClickInput}
                                    counted={countedClickValue}
                                />
                            )}
                            <p className="text-[11px] text-faint">{t('finance.cash.compareHint')}</p>
                        </div>
                    )}

                    <div>
                        <label className="block text-xs font-bold text-muted uppercase tracking-wider mb-1.5">{t('finance.cash.noteOptional')}</label>
                        <textarea
                            value={closeNote}
                            onChange={e => setCloseNote(e.target.value)}
                            rows={2}
                            placeholder={t('finance.cash.notePlaceholder')}
                            className="w-full px-3 py-2.5 bg-surface border border-line rounded-xl text-sm outline-none focus:ring-2 focus:ring-primary-500/20 placeholder-faint"
                        />
                    </div>

                    <p className="text-[11px] text-faint">
                        {t('cashbook.yopish_kunni_qulflamaydi_kechroq')}
                    </p>

                    <div className="flex gap-2">
                        <Button variant="secondary" className="flex-1" onClick={() => setIsCloseOpen(false)}>{t('ui.bekor')}</Button>
                        <Button
                            className="flex-1"
                            onClick={handleCloseDay}
                            disabled={closeSaving || countedInput.trim() === '' || !isFinite(countedValue) || handedTooMuch}
                        >
                            {closeSaving ? t('ui.saqlanmoqda_2') : closureStatus.closed ? t('ui.yangilash') : t('finance.cash.closeDay')}
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};
