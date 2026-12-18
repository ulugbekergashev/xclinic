/* Shifokor bir nechta bo'limda — `utils/doctorDepartments.ts`.
 *
 * Egasining ro'yxati 7-band (2026-12-18): «stomatolog rentgen diagnostika
 * ham qiladi». Qabul, «Bugun» va yangi qabul oynasi shifokorni shu
 * qoidadan oladi: asosiy YOKI qo'shimcha bo'limi mos kelsa ro'yxatda.
 */
import { describe, it, expect } from 'vitest';
import { pickableDoctors, worksInDepartment, doctorDepartmentIds } from '../../utils/doctorDepartments';

const doc = (id: string, departmentId: string | null, extra: string[] = [], status = 'Active') =>
    ({ id, departmentId, extraDepartmentIds: extra, status }) as any;

describe('worksInDepartment', () => {
    it("asosiy va qo'shimcha bo'limda — ha, begonada — yo'q", () => {
        const d = doc('d1', 'stom', ['xray']);
        expect(worksInDepartment(d, 'stom')).toBe(true);
        expect(worksInDepartment(d, 'xray')).toBe(true);
        expect(worksInDepartment(d, 'cardio')).toBe(false);
    });

    it("qo'shimcha bo'limi yo'q eski yozuv ham ishlaydi", () => {
        expect(worksInDepartment({ departmentId: 'stom' } as any, 'stom')).toBe(true);
        expect(worksInDepartment({ departmentId: 'stom' } as any, 'xray')).toBe(false);
    });
});

describe('doctorDepartmentIds', () => {
    it('avval asosiysi, takror va asosiysi tashlanadi', () => {
        expect(doctorDepartmentIds(doc('d1', 'stom', ['xray', 'stom', 'xray', 'lab']))).toEqual(['stom', 'xray', 'lab']);
    });
    it("bo'limsiz shifokor — bo'sh ro'yxat", () => {
        expect(doctorDepartmentIds(doc('d1', null))).toEqual([]);
    });
});

describe('pickableDoctors', () => {
    const list = [
        doc('stomatolog', 'stom', ['xray']),
        doc('rentgenolog', 'xray'),
        doc('kardiolog', 'cardio'),
        doc('bolimsiz', null),
        doc('ketgan', 'xray', [], 'Inactive'),
    ];

    it("rentgen bo'limida stomatolog ham chiqadi", () => {
        const ids = pickableDoctors(list, 'xray').map(d => d.id);
        expect(ids).toEqual(['stomatolog', 'rentgenolog', 'bolimsiz']);
    });

    it("stomatologiyada rentgenolog chiqmaydi (qo'shimcha bir tomonlama)", () => {
        expect(pickableDoctors(list, 'stom').map(d => d.id)).toEqual(['stomatolog', 'bolimsiz']);
    });

    it('tanlangan faol bo\'lmagan shifokor ro\'yxatdan tushib qolmaydi', () => {
        expect(pickableDoctors(list, 'xray', 'ketgan').map(d => d.id)).toContain('ketgan');
    });
});
