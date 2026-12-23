/* ─────────────────────────────────────────────────────────────────────────────
   TO'LANGAN PUL — NAQD / NAQDSIZ / AVANSDAN (2026-12-23).

   Klinika so'rovi (Maruf): «Bo'limlarda to'langan 83 million — qanchasi
   naqd, qanchasi plastik? Nevropatologda ham shunday». Ya'ni har bo'limning
   «To'langan» summasi usul bo'yicha ochilsin.

   Manba — `ChargePayment` (qatorga tushgan har bir to'lov bo'lagi) va
   uning cheki (`Transaction.type` = usul). `paidAmount` shu bo'laklarning
   keshi, shuning uchun uchta bo'lak yig'indisi AYNAN «To'langan» ga teng:

     · naqd      — 'Cash';
     · naqdsiz   — karta, Click / Payme, o'tkazma, sug'urta, boshqa usul;
     · avansdan  — 'Balance': bemorning oldindan qo'ygan pulidan yechilgan.
                   Avans qo'yilgan kuni o'z usuli bilan kassaga kirgan, bu
                   yerda uni yana naqd yoki karta deb sanash ikki marta bo'lardi.

   Qaytarish manfiy bo'lak bilan yotadi; uning usuli kassa harakatida
   (`CashMovement.method`). Avansga qaytarilgan pul yashikdan chiqmaydi —
   u qator qaysi usulda ko'p to'langan bo'lsa, o'sha bo'lakdan ayiriladi.

   0006-migratsiyagacha bo'lgan eski qatorlarda bo'lak yo'q: ularning puli
   qatorning oxirgi cheki usuliga (yo'q bo'lsa naqdga) yoziladi.
   ───────────────────────────────────────────────────────────────────────────── */

import { som } from './money';

export interface PaidSplit { cash: number; nonCash: number; fromBalance: number }
type Bucket = keyof PaidSplit;

export interface SplitCharge {
    id: string;
    paidAmount: number | null;
    /** Bo'laksiz (meros) qator uchun usul — qatorning oxirgi cheki */
    fallbackMethod?: string | null;
}

export interface SplitPart {
    chargeId: string;
    amount: number;
    kind: string;
    /** To'lovda — chek usuli; qaytarishda — kassa harakati usuli */
    method: string | null;
}

export const emptySplit = (): PaidSplit => ({ cash: 0, nonCash: 0, fromBalance: 0 });

export function paidBucket(method: string | null | undefined): Bucket {
    const m = String(method || 'Cash');
    if (m === 'Cash') return 'cash';
    if (m === 'Balance') return 'fromBalance';
    return 'nonCash';
}

const BUCKETS: Bucket[] = ['cash', 'nonCash', 'fromBalance'];
const largestBucket = (s: PaidSplit): Bucket =>
    BUCKETS.reduce((best, b) => (s[b] > s[best] ? b : best), 'cash' as Bucket);

/** Har qator uchun naqd / naqdsiz / avansdan. Yig'indi = paidAmount. */
export function splitPaid(charges: SplitCharge[], parts: SplitPart[]): Map<string, PaidSplit> {
    const out = new Map<string, PaidSplit>();
    for (const c of charges) out.set(c.id, emptySplit());

    const refunds: SplitPart[] = [];
    for (const p of parts) {
        const s = out.get(p.chargeId);
        if (!s) continue;
        if (p.kind === 'Payment') s[paidBucket(p.method)] += p.amount || 0;
        else refunds.push(p);
    }
    /* Qaytarish to'lovlardan KEYIN: avansga qaytarilgani qator qaysi usulda
       ko'p to'langanini bilishi kerak. */
    for (const p of refunds) {
        const s = out.get(p.chargeId)!;
        const m = String(p.method || 'Cash');
        s[m === 'Balance' ? largestBucket(s) : paidBucket(m)] += p.amount || 0;
    }

    for (const c of charges) {
        const s = out.get(c.id)!;
        const rest = (c.paidAmount || 0) - (s.cash + s.nonCash + s.fromBalance);
        if (Math.abs(rest) >= 0.5) s[paidBucket(c.fallbackMethod)] += rest;
        s.cash = som(s.cash); s.nonCash = som(s.nonCash); s.fromBalance = som(s.fromBalance);
    }
    return out;
}

/* SQLite bitta so'rovda ~999 o'zgaruvchini qabul qiladi — ro'yxat bo'laklab */
const CHUNK = 500;
async function inChunks<T>(ids: string[], load: (part: string[]) => Promise<T[]>): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < ids.length; i += CHUNK) out.push(...await load(ids.slice(i, i + CHUNK)));
    return out;
}

/** Qatorlar ro'yxati uchun bo'linishni bazadan yig'adi. */
export async function loadPaidSplit(
    prisma: any,
    clinicId: string,
    charges: { id: string; paidAmount: number | null; transactionId?: string | null }[],
): Promise<Map<string, PaidSplit>> {
    const paidIds = charges.filter((c) => Math.abs(c.paidAmount || 0) >= 0.5).map((c) => c.id);
    if (!paidIds.length) return splitPaid(charges, []);

    const rows: any[] = await inChunks(paidIds, (part) => prisma.chargePayment.findMany({
        where: { clinicId, chargeId: { in: part } },
        select: { chargeId: true, amount: true, kind: true, transactionId: true, transaction: { select: { type: true } } },
    }));

    const refundTx = Array.from(new Set(rows.filter((r) => r.kind !== 'Payment').map((r) => r.transactionId)));
    const moves: any[] = refundTx.length
        ? await inChunks(refundTx, (part) => prisma.cashMovement.findMany({
            where: { clinicId, type: 'Refund', transactionId: { in: part } },
            select: { transactionId: true, method: true },
        }))
        : [];
    const refundMethod = new Map<string, string>(moves.map((m) => [m.transactionId, m.method]));

    /* Bo'laksiz meros qator — oxirgi chekining usuli */
    const withParts = new Set(rows.map((r) => r.chargeId));
    const paidSet = new Set(paidIds);
    const legacyTx = Array.from(new Set(charges
        .filter((c) => paidSet.has(c.id) && !withParts.has(c.id) && c.transactionId)
        .map((c) => c.transactionId as string)));
    const legacy: any[] = legacyTx.length
        ? await inChunks(legacyTx, (part) => prisma.transaction.findMany({
            where: { clinicId, id: { in: part } }, select: { id: true, type: true },
        }))
        : [];
    const txType = new Map<string, string>(legacy.map((t) => [t.id, t.type]));

    return splitPaid(
        charges.map((c) => ({ id: c.id, paidAmount: c.paidAmount, fallbackMethod: c.transactionId ? txType.get(c.transactionId) : null })),
        rows.map((r) => ({
            chargeId: r.chargeId, amount: r.amount, kind: r.kind,
            method: r.kind === 'Payment' ? r.transaction?.type : (refundMethod.get(r.transactionId) || 'Cash'),
        })),
    );
}
