/* Bo'sh vaqtlar (`onlineBooking.ts`, freeSlots) — saytdan yozilish shunga tayanadi.
 * Ish kunlari, o'tib ketgan vaqt va band yozuvlar hisobga olinishi kerak. */
import { describe, it, expect } from 'vitest';
import { freeSlots, worksOn, bookingStep } from '../onlineBooking';

const clinic = { startHour: 9, endHour: 12 };
/* «Hozir» — Toshkent vaqti UTC maydonlarida: 2026-11-26 (payshanba) 10:10 */
const now = new Date(Date.UTC(2026, 10, 26, 10, 10));

describe('freeSlots', () => {
    it('ish kuni bo\'lmagan kun — bo\'sh ro\'yxat', () => {
        // 1=Du ... 7=Ya; 2026-11-29 — yakshanba
        expect(worksOn({ workDays: '1,2,3,4,5' }, '2026-11-29')).toBe(false);
        expect(freeSlots({ doctor: { workDays: '1,2,3,4,5' }, clinic, date: '2026-11-29', taken: [], now })).toEqual([]);
    });

    it('ish kunlari belgilanmagan — har kuni ishlaydi', () => {
        expect(worksOn({ workDays: null }, '2026-11-29')).toBe(true);
    });

    it('ertangi kun: klinika soatlari, 30 daqiqalik qadam', () => {
        expect(freeSlots({ doctor: {}, clinic, date: '2026-11-27', taken: [], now }))
            .toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']);
    });

    it('bugun — o\'tib ketgan vaqt chiqmaydi', () => {
        expect(freeSlots({ doctor: {}, clinic, date: '2026-11-26', taken: [], now })).toEqual(['10:30', '11:00', '11:30']);
    });

    it('kecha — hech narsa', () => {
        expect(freeSlots({ doctor: {}, clinic, date: '2026-11-25', taken: [], now })).toEqual([]);
    });

    it('band yozuv va uning davomiyligi to\'sadi; shifokor soati klinikanikidan ustun', () => {
        const taken = [{ time: '09:30', duration: 60 }];
        expect(freeSlots({ doctor: { startHour: 9, endHour: 11 }, clinic: { startHour: 8, endHour: 20 }, date: '2026-11-27', taken, now }))
            .toEqual(['09:00', '10:30']);
    });
});

/* Klinika qadami (2026-12-25, 0059, Maruf): «10:30, 12:30 emas — butun soat» */
describe('vaqt qadami', () => {
    const day = { startHour: 9, endHour: 14 };
    it('1 soat — faqat butun soatlar, oxirgi slot ish oxiridan oshmaydi', () => {
        expect(freeSlots({ doctor: {}, clinic: { ...day, bookingSlotMinutes: 60 }, date: '2026-11-27', taken: [], now }))
            .toEqual(['09:00', '10:00', '11:00', '12:00', '13:00']);
    });
    it("1 soat — 30 daqiqalik band yozuv o'zi turgan soatni to'sadi, keyingisini emas", () => {
        const taken = [{ time: '10:30', duration: 30 }];
        expect(freeSlots({ doctor: {}, clinic: { ...day, bookingSlotMinutes: 60 }, date: '2026-11-27', taken, now }))
            .toEqual(['09:00', '11:00', '12:00', '13:00']);
    });
    it('20 daqiqa', () => {
        expect(freeSlots({ doctor: { startHour: 9, endHour: 10 }, clinic: { bookingSlotMinutes: 20 }, date: '2026-11-27', taken: [], now }))
            .toEqual(['09:00', '09:20', '09:40']);
    });
    it("bugun — 1 soatlik qadamda ham o'tgan vaqt chiqmaydi", () => {
        expect(freeSlots({ doctor: {}, clinic: { startHour: 9, endHour: 13, bookingSlotMinutes: 60 }, date: '2026-11-26', taken: [], now }))
            .toEqual(['11:00', '12:00']);
    });
    it("berilmagan yoki noto'g'ri qadam — avvalgidek 30 daqiqa", () => {
        expect(bookingStep(null)).toBe(30);
        expect(bookingStep({ bookingSlotMinutes: null })).toBe(30);
        expect(bookingStep({ bookingSlotMinutes: 7 })).toBe(30);
        expect(bookingStep({ bookingSlotMinutes: 0 })).toBe(30);
        for (const s of [15, 20, 30, 60]) expect(bookingStep({ bookingSlotMinutes: s })).toBe(s);
    });
});
