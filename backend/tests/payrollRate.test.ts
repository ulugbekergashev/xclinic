/* Shifokor ulushi: foiz tanlash (`pickRate`) va qator bo'limi
 * (`chargeDepartment`, payroll.ts). Klinika so'rovi 2026-12-16: shifokor har
 * bo'lim uchun alohida foiz oladi — xizmat qaysi bo'limniki bo'lsa, o'sha foiz. */
import { describe, it, expect } from 'vitest';
import { pickRate, chargeDepartment } from '../payroll';

const rates = [
    { doctorId: 'd1', serviceId: null, departmentId: 'TER', percent: 30, role: 'Doctor' },
    { doctorId: 'd1', serviceId: null, departmentId: 'DIAG', percent: 15, role: 'Doctor' },
    { doctorId: 'd1', serviceId: 7, departmentId: null, percent: 50, role: 'Doctor' },
];

describe('chargeDepartment', () => {
    it("avval xizmatning bo'limi — terapevt qabulidagi EKG diagnostikaga tushadi", () => {
        expect(chargeDepartment({ service: { departmentId: 'DIAG' }, visit: { departmentId: 'TER' } }, { departmentId: 'TER' })).toBe('DIAG');
    });
    it("xizmat bo'limsiz — qabulning bo'limi", () => {
        expect(chargeDepartment({ service: { departmentId: null }, visit: { departmentId: 'TER' } }, { departmentId: 'X' })).toBe('TER');
    });
    it("qabul ham yo'q — shifokorning bo'limi, u ham yo'q — null", () => {
        expect(chargeDepartment({ service: null, visit: null }, { departmentId: 'X' })).toBe('X');
        expect(chargeDepartment({}, null)).toBeNull();
    });
});

describe("pickRate — bo'lim foizlari", () => {
    it("har bo'lim o'z foizi bilan", () => {
        expect(pickRate(rates, 'd1', 3, 'TER', 10)).toEqual({ percent: 30, basis: "bo'lim" });
        expect(pickRate(rates, 'd1', 3, 'DIAG', 10)).toEqual({ percent: 15, basis: "bo'lim" });
    });
    it("xizmat stavkasi bo'limdan ustun", () => {
        expect(pickRate(rates, 'd1', 7, 'DIAG', 10)).toEqual({ percent: 50, basis: 'xizmat' });
    });
    it("foizi berilmagan bo'lim — kartadagi umumiy foiz", () => {
        expect(pickRate(rates, 'd1', 3, 'LOR', 10)).toEqual({ percent: 10, basis: 'shifokor foizi' });
    });
});
