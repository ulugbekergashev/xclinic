/* To'lov turlari va kassadagi to'lov oynasi hisoblari (2026-11-28) — shared/paymentTypes.ts.
   Server ham, ekran ham shu fayldan o'qiydi: bitta xato ikki joyni buzadi. */
import { describe, it, expect } from 'vitest';
import {
    normalizePaymentTypes, enabledPaymentTypes, DEFAULT_PAYMENT_ON, MAX_CUSTOM_TYPES,
    discountOf, partsOf, EMPTY_PAY, PayState,
} from '../../shared/paymentTypes';

describe("to'lov turlari ro'yxati", () => {
    it("sozlanmagan klinika — avvalgi besh tugma", () => {
        expect(normalizePaymentTypes(null)).toEqual({ on: DEFAULT_PAYMENT_ON, custom: [] });
        expect(enabledPaymentTypes(null).map(t => t.base)).toEqual(['Cash', 'Card', 'Click', 'Transfer', 'Insurance']);
        expect(normalizePaymentTypes('buzuq json')).toEqual({ on: DEFAULT_PAYMENT_ON, custom: [] });
    });

    it("Naqd doim yoqiq, noma'lum id tashlanadi", () => {
        const c = normalizePaymentTypes({ on: ['humo', 'xakker', 'payme'] });
        expect(c.on).toEqual(['cash', 'humo', 'payme']);
    });

    it("o'z turi: nom tozalanadi, toifasi tekshiriladi, chegara bor", () => {
        const c = normalizePaymentTypes({
            on: ['k1', 'k2'],
            custom: [
                { id: 'k1', label: '  Apelsin\nKim: ega ', base: 'Click' },
                { id: 'k2', label: 'Soxta', base: 'Bitcoin' },
                { id: 'cash', label: 'Naqd2', base: 'Cash' },
            ],
        });
        expect(c.custom).toEqual([{ id: 'k1', label: 'Apelsin Kim: ega', base: 'Click', custom: true }]);
        expect(c.on).toEqual(['cash', 'k1']);
        const many = normalizePaymentTypes({ on: [], custom: Array.from({ length: 20 }, (_, i) => ({ id: `x${i}`, label: `T${i}`, base: 'Card' })) });
        expect(many.custom.length).toBe(MAX_CUSTOM_TYPES);
    });
});

const types = enabledPaymentTypes({ on: ['cash', 'card', 'humo', 'payme'] });
const st = (p: Partial<PayState>): PayState => ({ ...EMPTY_PAY, ...p });

describe('chegirma', () => {
    it('foiz va summa, chegaradan oshmaydi', () => {
        expect(discountOf(200_000, { mode: 'pct', value: '10' }, 100)).toBe(20_000);
        expect(discountOf(200_000, { mode: 'sum', value: '15 000' }, 100)).toBe(15_000);
        // Registrator chegarasi 10% — 50% so'rasa ham 10%
        expect(discountOf(200_000, { mode: 'pct', value: '50' }, 10)).toBe(20_000);
        expect(discountOf(200_000, null, 10)).toBe(0);
        expect(discountOf(200_000, { mode: 'pct', value: '10' }, 0)).toBe(0);
    });
});

describe("usullarga bo'lish", () => {
    it('bitta usul — hammasi shunga, aniq nomi bilan', () => {
        expect(partsOf(180_000, st({ typeId: 'humo' }), types)).toEqual([{ method: 'Card', label: 'Humo terminal', amount: 180_000 }]);
    });
    it('ikkinchisiga yozilgan summa, birinchisiga qoldiq', () => {
        expect(partsOf(500_000, st({ typeId: 'cash', split: { typeId: 'payme', amount: '200000' } }), types)).toEqual([
            { method: 'Cash', label: 'Naqd', amount: 300_000 },
            { method: 'Click', label: 'Payme', amount: 200_000 },
        ]);
    });
    it("ikkinchisi butun summadan katta — faqat o'zi, minus yo'q", () => {
        expect(partsOf(100_000, st({ split: { typeId: 'card', amount: '999999' } }), types)).toEqual([
            { method: 'Card', label: 'Karta (terminal)', amount: 100_000 },
        ]);
    });
    it("ikkinchisi bo'sh — bitta usul", () => {
        expect(partsOf(100_000, st({ split: { typeId: 'card', amount: '' } }), types)).toEqual([
            { method: 'Cash', label: 'Naqd', amount: 100_000 },
        ]);
    });
});

import { distributeDiscount, maxLineDiscount } from '../../shared/paymentTypes';

describe('chegirmani qatorlarga taqsimlash', () => {
    it("yig'indi aynan chegirma, har qator o'z chegarasida (sharhdagi holat)", () => {
        const lines = [1005, 1005, 1005].map((g, i) => ({ key: `l${i}`, gross: g }));
        /* Har qator chegarasi 100 — jami 300; 301 ni taqsimlab bo'lmaydi, shuning uchun
           oyna chegirmani 300 bilan cheklaydi va bu taqsimlanadi */
        expect(maxLineDiscount(lines, 10)).toBe(300);
        expect(discountOf(3015, { mode: 'pct', value: '10' }, 10, maxLineDiscount(lines, 10))).toBe(300);
        expect(distributeDiscount(lines, 301, 10)).toBeNull();
        const d = distributeDiscount(lines, 300, 10)!;
        expect(Object.values(d).reduce((s, x) => s + x, 0)).toBe(300);
        for (const l of lines) expect(d[l.key]).toBeLessThanOrEqual(Math.floor(l.gross * 0.1));
    });
    it("narx ulushi bo'yicha", () => {
        expect(distributeDiscount([{ key: 'a', gross: 100_000 }, { key: 'b', gross: 300_000 }], 40_000, 100))
            .toEqual({ a: 10_000, b: 30_000 });
    });
    it("qator kamida 1 so'm qoladi; taqsimlab bo'lmasa — null", () => {
        expect(distributeDiscount([{ key: 'a', gross: 5000 }], 5000, 100)).toBeNull();
        expect(distributeDiscount([{ key: 'a', gross: 5000 }], 4999, 100)).toEqual({ a: 4999 });
        expect(distributeDiscount([{ key: 'a', gross: 1000 }], 0, 10)).toEqual({});
    });
});
