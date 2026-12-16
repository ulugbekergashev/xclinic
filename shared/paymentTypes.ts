/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOV TURLARI — klinika belgilaydigan ro'yxat (2026-11-28).

   DentaCRM'dagi «To'lov turlari» (egasi shuni yoqtirgan): katakchali
   ro'yxat, Naqd doim yoqiq, «standartga qaytarish». Bizda qo'shimcha —
   klinika o'z nomini ham qo'sha oladi («Kaspi», «Apelsin»).

   HISOB O'ZGARMAYDI. Har tur besh asosiy toifadan biriga tegishli
   (`base`): Naqd, Karta, Onlayn (Click), O'tkazma, Sug'urta. Kassa, terminal
   va Click solishtiruvi, kun yopish va hisobotlar shu toifa bo'yicha.
   Kassir tanlagan aniq nom esa chekda va kassa ro'yxatida turadi
   (`Transaction.methodLabel`).

   Server ham, ekran ham shu fayldan o'qiydi — ikki xil ro'yxat bo'lmasin.
   ───────────────────────────────────────────────────────────────────────────── */

export type PaymentBase = 'Cash' | 'Card' | 'Click' | 'Transfer' | 'Insurance';
export const PAYMENT_BASES: PaymentBase[] = ['Cash', 'Card', 'Click', 'Transfer', 'Insurance'];

export interface PaymentType {
    id: string;
    label: string;
    base: PaymentBase;
    custom?: boolean;
}

/** Tayyor turlar — Sozlamalarda katakcha bilan yoqiladi */
export const PAYMENT_PRESETS: PaymentType[] = [
    { id: 'cash', label: 'Naqd', base: 'Cash' },
    { id: 'card', label: 'Karta (terminal)', base: 'Card' },
    { id: 'uzcard', label: 'Uzcard terminal', base: 'Card' },
    { id: 'humo', label: 'Humo terminal', base: 'Card' },
    { id: 'click', label: 'Click / Payme', base: 'Click' },
    { id: 'payme', label: 'Payme', base: 'Click' },
    { id: 'uzum', label: 'Uzum', base: 'Click' },
    { id: 'qr', label: "QR to'lov", base: 'Click' },
    { id: 'p2p', label: "Kartaga o'tkazma (P2P)", base: 'Transfer' },
    { id: 'transfer', label: "Bank o'tkazmasi", base: 'Transfer' },
    { id: 'insurance', label: "Sug'urta", base: 'Insurance' },
];

/** Sozlanmagan klinika — hozirgi besh tugma, aynan avvalgidek */
export const DEFAULT_PAYMENT_ON = ['cash', 'card', 'click', 'transfer', 'insurance'];

export const MAX_CUSTOM_TYPES = 8;
export const MAX_LABEL = 40;

export interface PaymentTypesConfig { on: string[]; custom: PaymentType[] }

const clean = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Kelgan qiymatni tozalaydi: noma'lum id lar tashlanadi, Naqd doim yoqiq */
export function normalizePaymentTypes(raw: unknown): PaymentTypesConfig {
    let obj: any = raw;
    if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch { obj = null; } }
    if (!obj || typeof obj !== 'object') return { on: [...DEFAULT_PAYMENT_ON], custom: [] };

    const custom: PaymentType[] = [];
    const seen = new Set<string>();
    for (const c of Array.isArray(obj.custom) ? obj.custom : []) {
        const label = clean(c?.label).slice(0, MAX_LABEL);
        const base = PAYMENT_BASES.includes(c?.base) ? c.base as PaymentBase : null;
        const id = clean(c?.id).replace(/[^a-z0-9_-]/gi, '').slice(0, 24);
        if (!label || !base || !id || seen.has(id) || PAYMENT_PRESETS.some(p => p.id === id)) continue;
        seen.add(id);
        custom.push({ id, label, base, custom: true });
        if (custom.length >= MAX_CUSTOM_TYPES) break;
    }
    const known = new Set([...PAYMENT_PRESETS.map(p => p.id), ...custom.map(c => c.id)]);
    const on = Array.from(new Set((Array.isArray(obj.on) ? obj.on : []).map((x: unknown) => clean(x))))
        .filter((x): x is string => typeof x === 'string' && known.has(x));
    if (!on.includes('cash')) on.unshift('cash');
    return { on, custom };
}

/** Kassada ko'rinadigan tugmalar — tartib: tayyorlar ro'yxatdagidek, keyin o'zinikilar */
export function enabledPaymentTypes(raw: unknown): PaymentType[] {
    const cfg = normalizePaymentTypes(raw);
    const all = [...PAYMENT_PRESETS, ...cfg.custom];
    return all.filter(t => cfg.on.includes(t.id));
}


/* ─── Kassadagi to'lov oynasi: chegirma va usullarga bo'lish (PayMethodPanel) ─── */

export interface PayState {
    typeId: string;
    split: { typeId: string; amount: string } | null;
    discount: { mode: 'pct' | 'sum'; value: string } | null;
    given: string;
}
export const EMPTY_PAY: PayState = { typeId: 'cash', split: null, discount: null, given: '' };

export interface PayPart { method: string; label: string; amount: number }

export const parseSom = (v: string) => {
    const n = Number(String(v).replace(/\s+/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
};

/** Chegirma summasi (so'm, butun). Chegara — `limitPct` foiz. */
export function discountOf(gross: number, d: PayState['discount'], limitPct: number, maxAbs = Infinity): number {
    if (!d || gross <= 0) return 0;
    const raw = d.mode === 'pct' ? (gross * parseSom(d.value)) / 100 : parseSom(d.value);
    const cap = (gross * Math.max(0, limitPct)) / 100;
    return Math.max(0, Math.min(Math.round(raw), Math.floor(cap), maxAbs));
}

/** Usullar bo'yicha qismlar: ikkinchisi yozilgan summa, birinchisi — qoldiq */
export function partsOf(net: number, s: PayState, types: PaymentType[]): PayPart[] {
    const main = types.find(x => x.id === s.typeId) || types[0];
    if (!main) return [];
    if (!s.split) return [{ method: main.base, label: main.label, amount: net }];
    const second = types.find(x => x.id === s.split!.typeId);
    const secondAmount = Math.max(0, Math.min(net, Math.round(parseSom(s.split.amount))));
    if (!second || secondAmount <= 0) return [{ method: main.base, label: main.label, amount: net }];
    const rest = net - secondAmount;
    return [
        ...(rest > 0 ? [{ method: main.base, label: main.label, amount: rest }] : []),
        { method: second.base, label: second.label, amount: secondAmount },
    ];
}


/**
 * Chegirmani qatorlarga taqsimlash (butun so'm). Har qator o'z chegarasidan
 * oshmaydi — server har qatorni alohida tekshiradi (`discountWithinLimit`):
 * `floor(qator × chegara%)` va qator kamida 1 so'm qoladi. Eng katta qoldiq
 * usuli: yaxlitlash farqi kasri katta qatorlarga beriladi.
 * Taqsimlab bo'lmasa (chegara yetmaydi) — `null`: to'lov tugmasi o'chadi.
 */
/** Qatorlarga taqsimlab bo'ladigan eng katta chegirma (har qator: chegara% va kamida 1 so'm qoladi) */
export function maxLineDiscount(lines: { gross: number; cap?: number }[], limitPct: number): number {
    return lines.reduce((s, l) => s + Math.max(0, l.cap !== undefined
        ? Math.min(l.cap, l.gross - 1)
        : Math.min(Math.floor((l.gross * Math.max(0, limitPct)) / 100 + 1e-9), l.gross - 1)), 0);
}

export function distributeDiscount(lines: { key: string; gross: number; cap?: number }[], discount: number, limitPct: number): Record<string, number> | null {
    const out: Record<string, number> = {};
    if (!(discount > 0)) return out;
    const total = lines.reduce((s, l) => s + l.gross, 0);
    if (!(total > 0)) return null;
    /* Qator chegarasi: chegara% va kamida 1 so'm qoladi; `cap` berilsa — u (masalan,
       avval berilgan chegirma ayirilgan qarz qatori) */
    const capOfLine = (l: { gross: number; cap?: number }) => Math.max(0, l.cap !== undefined
        ? Math.min(l.cap, l.gross - 1)
        : Math.min(Math.floor((l.gross * Math.max(0, limitPct)) / 100 + 1e-9), l.gross - 1));
    const raw = lines.map(l => ({ key: l.key, g: l.gross, c: capOfLine(l), exact: (discount * l.gross) / total }));
    let given = 0;
    for (const r of raw) { const d = Math.min(Math.floor(r.exact), r.c); out[r.key] = d; given += d; }
    let left = discount - given;
    const order = [...raw].sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)));
    for (let pass = 0; left > 0 && pass < 2; pass++) {
        for (const r of order) {
            if (left <= 0) break;
            const room = r.c - out[r.key];
            if (room <= 0) continue;
            const add = pass === 0 ? 1 : Math.min(room, left);
            out[r.key] += add; left -= add;
        }
    }
    return left > 0 ? null : out;
}

/* ─── YAGONA TO'LOV BLOKI (PaymentBox) — 2026-11-29 ──────────────────────────
   Egasi: «nimaga bir xil emas to'lov tizimi?» — yangi xizmat oynasi va qarz
   oynasi ikki xil edi. Endi ikkalasi ham shu hisobdan foydalanadi (DentaCRM'dagi
   kabi): chegirma (foiz/summa) → to'lanayotgan summa ↔ qolgan qarz → usullar
   (asosiysiga qoldiq) → naqd uchun qaytim. */

export interface BoxState {
    typeId: string;
    /** Qo'shimcha usullar — asosiysiga qolgani tushadi */
    extras: { typeId: string; amount: string }[];
    discount: { mode: 'pct' | 'sum'; value: string };
    /** To'lanayotgan summa; null — chegirmadan keyingi jamiga teng (o'zi yuradi) */
    paid: string | null;
    given: string;
}
export const EMPTY_BOX: BoxState = { typeId: 'cash', extras: [], discount: { mode: 'pct', value: '' }, paid: null, given: '' };

/** Avansdan to'lash — bemorda avans bo'lsa tugmalar qatoriga qo'shiladi */
export const BALANCE_TYPE: PaymentType = { id: 'balance', label: 'Avansdan', base: 'Cash' as PaymentBase };

export interface BoxResult {
    discount: number;
    net: number;
    paid: number;
    debt: number;
    parts: { method: string; label: string; amount: number }[];
    cashPart: number;
    /** Tugmani to'sadigan sabab (kalit) yoki null */
    problem: null | 'nothing' | 'over' | 'splitTooBig' | 'balanceShort';
}

export function computeBox(gross: number, s: BoxState, types: PaymentType[], limitPct: number, maxDiscount: number, balance = 0): BoxResult {
    const discount = discountOf(gross, s.discount.value ? s.discount : null, limitPct, maxDiscount);
    const net = Math.max(0, gross - discount);
    const paid = s.paid === null ? net : Math.max(0, Math.round(parseSom(s.paid)));
    const debt = Math.max(0, net - paid);
    const resolve = (id: string) => (id === 'balance'
        ? { method: 'Balance', label: BALANCE_TYPE.label }
        : (() => { const t = types.find(x => x.id === id) || types[0]; return { method: t?.base || 'Cash', label: t?.label || 'Naqd' }; })());
    const extras = s.extras.map(e => ({ ...resolve(e.typeId), amount: Math.max(0, Math.round(parseSom(e.amount))) })).filter(e => e.amount > 0);
    const extraSum = extras.reduce((a, e) => a + e.amount, 0);
    const main = paid - extraSum;
    const parts = [...(main > 0 ? [{ ...resolve(s.typeId), amount: main }] : []), ...extras];
    const cashPart = parts.filter(p => p.method === 'Cash').reduce((a, p) => a + p.amount, 0);
    const fromBalance = parts.filter(p => p.method === 'Balance').reduce((a, p) => a + p.amount, 0);
    const problem: BoxResult['problem'] = paid <= 0 ? 'nothing'
        : paid > net ? 'over'
            : main < 0 ? 'splitTooBig'
                : fromBalance > balance ? 'balanceShort' : null;
    return { discount, net, paid, debt, parts, cashPart, problem };
}
