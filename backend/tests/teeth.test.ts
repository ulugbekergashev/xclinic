/* Tish raqamlari (shared/teeth.ts) — stomatologiyada narx tishlar soniga
 * ko'payadi; server so'rovdagi ro'yxatni shu qoida bilan tekshiradi. */
import { describe, it, expect } from 'vitest';
import { parseTeeth, isToothNumber, isDentalDepartment, ADULT_TEETH_ROWS, CHILD_TEETH_ROWS } from '../../shared/teeth';

describe('parseTeeth', () => {
    it("berilmagan yoki bo'sh — oddiy xizmat ([])", () => {
        expect(parseTeeth(undefined)).toEqual([]);
        expect(parseTeeth(null)).toEqual([]);
        expect(parseTeeth([])).toEqual([]);
    });
    it('tartiblaydi va takrorini olib tashlaydi', () => {
        expect(parseTeeth([21, 11, '12', 11])).toEqual([11, 12, 21]);
    });
    it("yaroqsiz raqam yoki ro'yxat emas — null", () => {
        expect(parseTeeth([19])).toBeNull();     // 9-tish yo'q
        expect(parseTeeth([56])).toBeNull();     // sut tishi 5 tagacha
        expect(parseTeeth([11.5])).toBeNull();
        expect(parseTeeth('11')).toBeNull();
    });
});

describe('xarita', () => {
    it("hamma doimiy (32) va sut (20) tishlari yaroqli", () => {
        const adult = ADULT_TEETH_ROWS.flat(), child = CHILD_TEETH_ROWS.flat();
        expect(adult).toHaveLength(32);
        expect(child).toHaveLength(20);
        expect([...adult, ...child].every(isToothNumber)).toBe(true);
    });
    it("stomatologiya bo'limi nomidan taniladi", () => {
        expect(isDentalDepartment('Stomatologiya')).toBe(true);
        expect(isDentalDepartment('Стоматология')).toBe(true);
        expect(isDentalDepartment('Kardiologiya')).toBe(false);
    });
});
