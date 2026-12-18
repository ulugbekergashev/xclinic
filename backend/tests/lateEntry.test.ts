/* Qabulni o'tgan sanaga ochish qoidalari — `lateEntry.ts` (9-band). */
import { describe, it, expect } from 'vitest';
import { checkLateEntry, lateEntryPayDate, isCalendarDate, daysBetween, tashkentDateOf, LATE_ENTRY_MAX_DAYS } from '../lateEntry';

const today = '2026-12-18';
const base = { today, role: 'RECEPTIONIST', owner: false, dayClosed: false };

describe('checkLateEntry', () => {
    it('bugun va kelajak — tekshiruvsiz', () => {
        expect(checkLateEntry({ ...base, date: today, role: 'DOCTOR' })).toBeNull();
        expect(checkLateEntry({ ...base, date: '2026-12-25', role: 'DOCTOR' })).toBeNull();
    });
    it("shifokor o'tgan sanaga yoza olmaydi", () => {
        expect(checkLateEntry({ ...base, date: '2026-12-17', role: 'DOCTOR' })?.code).toBe('LATE_ENTRY_FORBIDDEN');
    });
    it(`registrator: ${LATE_ENTRY_MAX_DAYS} kungacha — mumkin, undan eski — yo'q`, () => {
        expect(checkLateEntry({ ...base, date: '2026-11-17' })).toBeNull();               // 31 kun
        expect(checkLateEntry({ ...base, date: '2026-11-16' })?.code).toBe('LATE_ENTRY_TOO_OLD'); // 32 kun
    });
    it('registrator: yopilgan kassa kuni — yo\'q; rahbar — hammasi mumkin', () => {
        expect(checkLateEntry({ ...base, date: '2026-12-15', dayClosed: true })?.code).toBe('LATE_ENTRY_DAY_CLOSED');
        expect(checkLateEntry({ ...base, date: '2025-01-01', owner: true, role: 'CLINIC_ADMIN', dayClosed: true })).toBeNull();
    });
});

describe('lateEntryPayDate', () => {
    // 2026-12-18 10:00 Toshkent = 05:00 UTC
    const enteredToday = '2026-12-18T05:00:00.000Z';
    it("kech kiritilgan qabul shu kuni to'lansa — qabul kuni", () => {
        expect(lateEntryPayDate([{ date: '2026-12-15', lateEnteredAt: enteredToday }], today)).toBe('2026-12-15');
    });
    it("keyinroq to'langan qarz — to'langan kuni", () => {
        expect(lateEntryPayDate([{ date: '2026-12-15', lateEnteredAt: enteredToday }], '2026-12-19')).toBe('2026-12-19');
    });
    it('odatdagi qabul, bir nechta qabul yoki qabulsiz — bugun', () => {
        expect(lateEntryPayDate([{ date: '2026-12-15', lateEnteredAt: null }], today)).toBe(today);
        expect(lateEntryPayDate([], today)).toBe(today);
        expect(lateEntryPayDate([{ date: '2026-12-15', lateEnteredAt: enteredToday }, { date: '2026-12-16', lateEnteredAt: enteredToday }], today)).toBe(today);
    });
    it('Toshkent yarim tuni: 23:30 UTC — ertangi kun', () => {
        expect(tashkentDateOf('2026-12-17T19:30:00.000Z')).toBe('2026-12-18');
    });
});

describe('sana yordamchilari', () => {
    it('isCalendarDate', () => {
        expect(isCalendarDate('2026-12-18')).toBe(true);
        expect(isCalendarDate('2026-13-45')).toBe(false);
        expect(isCalendarDate('2026-02-30')).toBe(false);
        expect(isCalendarDate(undefined)).toBe(false);
    });
    it('daysBetween', () => {
        expect(daysBetween('2026-12-15', '2026-12-18')).toBe(3);
        expect(daysBetween('2026-11-30', '2026-12-01')).toBe(1);
    });
});
