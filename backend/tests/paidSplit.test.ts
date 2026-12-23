/* Bo'limlar hisoboti: «To'langan» — naqd / naqdsiz / avansdan (paidSplit.ts), 2026-12-23. */
import { describe, it, expect, vi } from 'vitest';
import { splitPaid, paidBucket, loadPaidSplit } from '../paidSplit';

const pay = (chargeId: string, amount: number, method: string) => ({ chargeId, amount, kind: 'Payment', method });
const refund = (chargeId: string, amount: number, method: string) => ({ chargeId, amount: -amount, kind: 'Refund', method });

describe('paidBucket', () => {
    it('Cash — naqd, Balance — avansdan, qolgani — naqdsiz', () => {
        expect(paidBucket('Cash')).toBe('cash');
        expect(paidBucket('Balance')).toBe('fromBalance');
        for (const m of ['Card', 'Click', 'Transfer', 'Insurance', 'Terminal', 'Payme', 'Uzum']) expect(paidBucket(m)).toBe('nonCash');
    });
    it("usuli yo'q yozuv — naqd (kassa qoidasi bilan bir xil)", () => {
        expect(paidBucket(null)).toBe('cash');
        expect(paidBucket(undefined)).toBe('cash');
    });
});

describe('splitPaid', () => {
    it("bitta qator ikki usulda to'langan", () => {
        const s = splitPaid([{ id: 'a', paidAmount: 150000 }], [pay('a', 100000, 'Cash'), pay('a', 50000, 'Card')]).get('a');
        expect(s).toEqual({ cash: 100000, nonCash: 50000, fromBalance: 0 });
    });

    it('naqd qaytarish naqddan, karta qaytarish naqdsizdan ayriladi', () => {
        const s = splitPaid([{ id: 'a', paidAmount: 100000 }], [
            pay('a', 80000, 'Cash'), pay('a', 50000, 'Click'), refund('a', 20000, 'Cash'), refund('a', 10000, 'Card'),
        ]).get('a');
        expect(s).toEqual({ cash: 60000, nonCash: 40000, fromBalance: 0 });
    });

    it("avansga qaytarish qator ko'p to'langan usuldan ayriladi (manfiy bo'lak chiqmaydi)", () => {
        const s = splitPaid([{ id: 'a', paidAmount: 70000 }], [
            pay('a', 20000, 'Cash'), pay('a', 80000, 'Card'), refund('a', 30000, 'Balance'),
        ]).get('a')!;
        expect(s).toEqual({ cash: 20000, nonCash: 50000, fromBalance: 0 });
        expect(Object.values(s).every((v) => v >= 0)).toBe(true);
    });

    it('avansdan yechilgan pul alohida', () => {
        const s = splitPaid([{ id: 'a', paidAmount: 90000 }], [pay('a', 60000, 'Balance'), pay('a', 30000, 'Cash')]).get('a');
        expect(s).toEqual({ cash: 30000, nonCash: 0, fromBalance: 60000 });
    });

    it("bo'laksiz meros qator — oxirgi chek usuliga, chek yo'q bo'lsa naqdga", () => {
        const m = splitPaid([
            { id: 'old1', paidAmount: 40000, fallbackMethod: 'Card' },
            { id: 'old2', paidAmount: 25000, fallbackMethod: null },
        ], []);
        expect(m.get('old1')).toEqual({ cash: 0, nonCash: 40000, fromBalance: 0 });
        expect(m.get('old2')).toEqual({ cash: 25000, nonCash: 0, fromBalance: 0 });
    });

    it("har qatorda yig'indi aynan paidAmount", () => {
        const charges = [{ id: 'a', paidAmount: 100000 }, { id: 'b', paidAmount: 33333 }, { id: 'c', paidAmount: 0 }];
        const m = splitPaid(charges, [pay('a', 33334, 'Cash'), pay('a', 66666, 'Transfer'), pay('b', 33333, 'Insurance')]);
        for (const c of charges) {
            const s = m.get(c.id)!;
            expect(s.cash + s.nonCash + s.fromBalance).toBe(c.paidAmount);
        }
    });

    it("ro'yxatda yo'q qatorning bo'lagi e'tiborsiz qoladi", () => {
        const m = splitPaid([{ id: 'a', paidAmount: 10000 }], [pay('a', 10000, 'Cash'), pay('zzz', 999, 'Card')]);
        expect(m.size).toBe(1);
        expect(m.get('a')).toEqual({ cash: 10000, nonCash: 0, fromBalance: 0 });
    });
});

describe('loadPaidSplit', () => {
    it("to'lanmagan qatorlar uchun bazaga umuman bormaydi", async () => {
        const prisma = { chargePayment: { findMany: vi.fn() }, cashMovement: { findMany: vi.fn() }, transaction: { findMany: vi.fn() } };
        const m = await loadPaidSplit(prisma, 'c1', [{ id: 'a', paidAmount: 0 }]);
        expect(prisma.chargePayment.findMany).not.toHaveBeenCalled();
        expect(m.get('a')).toEqual({ cash: 0, nonCash: 0, fromBalance: 0 });
    });

    it('qaytarish usulini kassa harakatidan, meros usulini chekdan oladi', async () => {
        const prisma = {
            chargePayment: { findMany: vi.fn().mockResolvedValue([
                { chargeId: 'a', amount: 50000, kind: 'Payment', transactionId: 't1', transaction: { type: 'Click' } },
                { chargeId: 'a', amount: -10000, kind: 'Refund', transactionId: 't2', transaction: { type: 'Refund' } },
            ]) },
            cashMovement: { findMany: vi.fn().mockResolvedValue([{ transactionId: 't2', method: 'Click' }]) },
            transaction: { findMany: vi.fn().mockResolvedValue([{ id: 'told', type: 'Transfer' }]) },
        };
        const m = await loadPaidSplit(prisma, 'c1', [
            { id: 'a', paidAmount: 40000, transactionId: 't1' },
            { id: 'old', paidAmount: 15000, transactionId: 'told' },
        ]);
        expect(m.get('a')).toEqual({ cash: 0, nonCash: 40000, fromBalance: 0 });
        expect(m.get('old')).toEqual({ cash: 0, nonCash: 15000, fromBalance: 0 });
        expect(prisma.chargePayment.findMany.mock.calls[0][0].where.clinicId).toBe('c1');
    });

    it("ko'p qatorni 500 talik bo'laklarda o'qiydi (SQLite cheklovi)", async () => {
        const prisma = {
            chargePayment: { findMany: vi.fn().mockResolvedValue([]) },
            cashMovement: { findMany: vi.fn() },
            transaction: { findMany: vi.fn().mockResolvedValue([]) },
        };
        const charges = Array.from({ length: 1200 }, (_, i) => ({ id: `c${i}`, paidAmount: 1000 }));
        await loadPaidSplit(prisma, 'c1', charges);
        expect(prisma.chargePayment.findMany).toHaveBeenCalledTimes(3);
        expect(prisma.chargePayment.findMany.mock.calls.every((c: any[]) => c[0].where.chargeId.in.length <= 500)).toBe(true);
    });
});
