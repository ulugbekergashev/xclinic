import { tr } from '../context/LanguageContext';
import { enabledPaymentTypes, PaymentType } from '../shared/paymentTypes';
export type { PaymentType } from '../shared/paymentTypes';
// To'lov usullarining yagona manbasi.
// Ilgari har bir sahifada `type === 'Cash' ? 'Naqd' : ...` zanjiri takrorlanardi — yangi usul
// qo'shilganda ular jimgina noto'g'ri yorliq ko'rsatardi. Endi barcha ro'yxat/yorliq shu yerdan.

export type PaymentMethod = 'Cash' | 'Card' | 'Click' | 'Transfer' | 'Insurance' | 'Balance' | 'Refund';

export interface PaymentMethodMeta {
    key: PaymentMethod;
    label: string;
    /** Diagramma o'qi va tor ustunlar uchun qisqa nom */
    short: string;
    /** Kassaga haqiqiy pul kiradimi (naqd yashik yoki hisob raqam) */
    isMoneyIn: boolean;
    /** Naqd yashikka tushadimi — "Kassada qoldi" shu asosda hisoblanadi */
    isCashDrawer: boolean;
    /** Diagramma va nishonlar rangi */
    color: string;
}

export const PAYMENT_METHODS: PaymentMethodMeta[] = [
    { key: 'Cash', label: tr('ui.naqd'), short: tr('ui.naqd'), isMoneyIn: true, isCashDrawer: true, color: '#009639' },
    { key: 'Card', label: tr('paymentmethods.karta_terminal'), short: tr('paymentmethods.karta'), isMoneyIn: true, isCashDrawer: false, color: '#005EB8' },
    { key: 'Click', label: 'Click / Payme', short: 'Click', isMoneyIn: true, isCashDrawer: false, color: '#00A499' },
    { key: 'Transfer', label: tr('ui.otkazma'), short: tr('ui.otkazma'), isMoneyIn: true, isCashDrawer: false, color: '#6F4FA3' },
    { key: 'Insurance', label: tr('paymentmethods.sugurta'), short: tr('paymentmethods.sugurta'), isMoneyIn: true, isCashDrawer: false, color: '#B5377A' },
    // Avansdan yechish — bemor pulni ilgari to'lagan, bugun kassaga yangi pul kirmaydi.
    { key: 'Balance', label: tr('finance.methods.balance'), short: tr('ui.avans'), isMoneyIn: false, isCashDrawer: false, color: '#ED8B00' },
    /* Qaytarish cheki. Kassaga PUL KIRMAYDI — aksincha chiqadi, lekin yashik
       hisobida uni `CashMovement` (type Refund) bajaradi. Chek esa qatorga
       bog'lash uchun kerak (ChargePayment.transactionId majburiy).
       Ikkisi ham daromad deb sanalsa, qaytarilgan pul kassada "qolib"
       ketardi: +40 000 tushum va −40 000 harakat bir-birini yo'q qilardi. */
    { key: 'Refund', label: tr('finance.cash.refund'), short: tr('finance.cash.refund'), isMoneyIn: false, isCashDrawer: false, color: '#D5281B' },
];

const META_BY_KEY = new Map<string, PaymentMethodMeta>(PAYMENT_METHODS.map(m => [m.key, m]));

/** To'lov qabul qilishda tanlash mumkin bo'lgan usullar (Balans alohida boshqariladi) */
export const INCOMING_PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Card', 'Click', 'Transfer', 'Insurance'];

/** Xarajat qilishda ishlatiladigan usullar — kassadan naqd yoki hisobdan */
export const EXPENSE_PAYMENT_METHODS: PaymentMethod[] = ['Cash', 'Card', 'Click', 'Transfer'];

/** Noma'lum qiymat kelsa ham hech qachon bo'sh qaytarmaydi */
export function getPaymentMethodLabel(method?: string | null): string {
    if (!method) return '-';
    return META_BY_KEY.get(method)?.label ?? method;
}

export function getPaymentMethodColor(method?: string | null): string {
    if (!method) return '#9CA3AF';
    return META_BY_KEY.get(method)?.color ?? '#9CA3AF';
}

/**
 * Tranzaksiya kassaga haqiqiy pul olib keldimi.
 * 'Balance' — yo'q: pul avans sifatida ilgari tushgan, ikki marta sanalmasligi kerak.
 */
export function isMoneyInMethod(method?: string | null): boolean {
    if (!method) return true; // usuli ko'rsatilmagan eski yozuvlar — naqd deb qabul qilinadi
    return META_BY_KEY.get(method)?.isMoneyIn ?? true;
}

/**
 * Naqd yashikka ta'sir qiladimi. Usuli bo'sh bo'lgan eski yozuvlar naqd deb hisoblanadi —
 * tizimda sukut bo'yicha 'Cash' tanlangan, shuning uchun bu xavfsiz taxmin.
 */
export function isCashDrawerMethod(method?: string | null): boolean {
    if (!method) return true;
    return META_BY_KEY.get(method)?.isCashDrawer ?? false;
}

/** Naqd bo'lmagan, lekin pul olib kelgan usullar — hisobot ustunlari uchun */
export const NON_CASH_INCOMING: PaymentMethod[] = ['Card', 'Click', 'Transfer', 'Insurance'];

/* ─── Klinika to'lov turlari (2026-11-28, `shared/paymentTypes.ts`) ─────────
   Kassir ko'radigan tugmalar klinika sozlamasidan; har biri asosiy toifaga
   (`type`) tegishli. Chek va ro'yxatlarda aniq nom (`methodLabel`) ustun. */

/** Klinika yoqqan to'lov turlari (sozlanmagan — standart besh tugma) */
export function clinicPaymentTypes(clinic?: { paymentMethods?: string | null } | null): PaymentType[] {
    return enabledPaymentTypes(clinic?.paymentMethods ?? null);
}

/** Chek/ro'yxatdagi nom: aniq tur nomi bo'lsa — u, yo'q bo'lsa toifa nomi */
export function txMethodLabel(tx: { type?: string | null; methodLabel?: string | null }): string {
    return (tx.methodLabel && tx.methodLabel.trim()) || getPaymentMethodLabel(tx.type);
}
