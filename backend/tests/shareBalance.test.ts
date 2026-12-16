/* Ulush qoldig'i (hr.ts shareBalance, 2026-12-16) — ulush oy ichida ham
 * beriladi. Bugun faqat foiz qismi, oy yopilganda hammasi (foiz + fix),
 * ikkalasidan ham berilgani ayriladi. */
import { describe, it, expect } from 'vitest';
import { shareBalance } from '../hr';

describe('shareBalance', () => {
    it("hech narsa berilmagan — bugun ham, oy oxirida ham butun ulush", () => {
        expect(shareBalance({ accrued: 300_000 })).toEqual({ given: 0, payableNow: 300_000, payable: 300_000, overpaid: 0 });
    });

    it("bugun berilgani keyingi berishdan va oy qoldig'idan ayriladi", () => {
        const b = shareBalance({ accrued: 500_000, dailyPaid: 300_000 });
        expect(b.payableNow).toBe(200_000);
        expect(b.payable).toBe(200_000);
    });

    it("fix maosh oy ichida berilmaydi, oy yopilganda beriladi", () => {
        const b = shareBalance({ accrued: 1_400_000, fixed: 1_000_000, dailyPaid: 400_000 });
        expect(b.payableNow).toBe(0);
        expect(b.payable).toBe(1_000_000);
    });

    it("eski vedomost orqali to'langani ham berilgan hisoblanadi", () => {
        const b = shareBalance({ accrued: 500_000, paidViaRuns: 100_000, dailyPaid: 100_000 });
        expect(b.given).toBe(200_000);
        expect(b.payableNow).toBe(300_000);
    });

    it("to'lov bekor qilinib ulush kamaysa — manfiy emas, ortiqchasi ko'rinadi", () => {
        const b = shareBalance({ accrued: 250_000, dailyPaid: 300_000 });
        expect(b.payableNow).toBe(0);
        expect(b.payable).toBe(0);
        expect(b.overpaid).toBe(50_000);
    });
});
