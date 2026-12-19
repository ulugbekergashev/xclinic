/* Shifokor ulushi: foiz tanlash (`pickRate`) va qator bo'limi
 * (`chargeDepartment`, payroll.ts). Klinika so'rovi 2026-12-16: shifokor har
 * bo'lim uchun alohida foiz oladi — xizmat qaysi bo'limniki bo'lsa, o'sha foiz. */
import { describe, it, expect } from 'vitest';
import { pickRate, chargeDepartment, chargeRateTarget } from '../payroll';

const at = (serviceId: number | null, departmentId: string | null, categoryId: string | null = null) =>
    ({ serviceId, departmentId, categoryId });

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
        expect(pickRate(rates, 'd1', at(3, 'TER'), 10)).toEqual({ percent: 30, basis: "bo'lim" });
        expect(pickRate(rates, 'd1', at(3, 'DIAG'), 10)).toEqual({ percent: 15, basis: "bo'lim" });
    });
    it("xizmat stavkasi bo'limdan ustun", () => {
        expect(pickRate(rates, 'd1', at(7, 'DIAG'), 10)).toEqual({ percent: 50, basis: 'xizmat' });
    });
    it("foizi berilmagan bo'lim — kartadagi umumiy foiz", () => {
        expect(pickRate(rates, 'd1', at(3, 'LOR'), 10)).toEqual({ percent: 10, basis: 'shifokor foizi' });
    });
});

/* Klinika so'rovi 2026-12-19: stomatologiya ichida terapiya, jarrohlik,
   ortodontiya… har biriga o'z foizi. Kategoriya — prayslistdagi toifa. */
describe('pickRate — kategoriya foizlari', () => {
    const stom = [
        { doctorId: 'd1', serviceId: null, categoryId: null, departmentId: 'STOM', percent: 40, role: 'Doctor' },
        { doctorId: 'd1', serviceId: null, categoryId: 'JARR', departmentId: 'STOM', percent: 25, role: 'Doctor' },
        { doctorId: 'd1', serviceId: null, categoryId: 'ORTO', departmentId: 'STOM', percent: 35, role: 'Doctor' },
        { doctorId: 'd1', serviceId: 9, categoryId: null, departmentId: null, percent: 60, role: 'Doctor' },
        { doctorId: 'd1', serviceId: null, categoryId: null, departmentId: null, percent: 20, role: 'Doctor' },
    ];
    it("kategoriya foizi bo'lim foizidan ustun", () => {
        expect(pickRate(stom, 'd1', at(3, 'STOM', 'JARR'), 10)).toEqual({ percent: 25, basis: 'kategoriya' });
        expect(pickRate(stom, 'd1', at(4, 'STOM', 'ORTO'), 10)).toEqual({ percent: 35, basis: 'kategoriya' });
    });
    it("foizi yo'q kategoriya — bo'lim foizi", () => {
        expect(pickRate(stom, 'd1', at(5, 'STOM', 'TERAPIYA'), 10)).toEqual({ percent: 40, basis: "bo'lim" });
    });
    it('xizmat foizi kategoriyadan ustun', () => {
        expect(pickRate(stom, 'd1', at(9, 'STOM', 'JARR'), 10)).toEqual({ percent: 60, basis: 'xizmat' });
    });
    it("kategoriya qatori UMUMIY stavka bo'lib o'qilmaydi", () => {
        const onlyCat = [{ doctorId: 'd1', serviceId: null, categoryId: 'JARR', departmentId: null, percent: 25, role: 'Doctor' }];
        expect(pickRate(onlyCat, 'd1', at(3, 'LOR', 'TERAPIYA'), 10)).toEqual({ percent: 10, basis: 'shifokor foizi' });
        expect(pickRate(onlyCat, 'd1', at(3, 'LOR', null), 10)).toEqual({ percent: 10, basis: 'shifokor foizi' });
    });
    it("kategoriya foizi boshqa bo'limga o'tmaydi", () => {
        expect(pickRate(stom, 'd1', at(3, 'KARD', 'JARR'), 10)).toEqual({ percent: 20, basis: 'umumiy stavka' });
    });
    it("bo'limsiz kategoriya qatori — har qanday bo'limda", () => {
        const anyDept = [{ doctorId: 'd1', serviceId: null, categoryId: 'JARR', departmentId: null, percent: 22, role: 'Doctor' }];
        expect(pickRate(anyDept, 'd1', at(3, 'KARD', 'JARR'), 10)).toEqual({ percent: 22, basis: 'kategoriya' });
    });
    it('assistent foizi shifokornikiga aralashmaydi', () => {
        expect(pickRate(stom, 'd1', at(3, 'STOM', 'JARR'), 5, 'Assistant')).toEqual({ percent: 5, basis: 'shifokor foizi' });
    });
});

describe('chargeRateTarget', () => {
    it('xizmat, uning kategoriyasi va bo\'limi', () => {
        expect(chargeRateTarget({ serviceId: 3, service: { departmentId: 'STOM', categoryId: 'JARR' }, visit: { departmentId: 'X' } }, null))
            .toEqual({ serviceId: 3, categoryId: 'JARR', departmentId: 'STOM' });
    });
    it("xizmatsiz qator — kategoriya yo'q", () => {
        expect(chargeRateTarget({ serviceId: null, service: null, visit: { departmentId: 'X' } }, { departmentId: 'Y' }))
            .toEqual({ serviceId: null, categoryId: null, departmentId: 'X' });
    });
});
