/* Onlayn so'rov (`createBookingRequest`, onlineBooking.ts) — sayt va Telegram
 * bot (bazada yo'q odam, 2026-12-16) shu bitta funksiyadan o'tadi.
 * Soxta baza bilan: karta ochish, chatni ulash, band vaqt, chegara. */
import { describe, it, expect } from 'vitest';
import { createBookingRequest, bookingToday, bookingAddDays } from '../onlineBooking';

type Row = Record<string, any>;
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, cond]) => {
    const v = row[k];
    if (cond && typeof cond === 'object') {
        if ('in' in cond) return cond.in.includes(v);
        if ('notIn' in cond) return !cond.notIn.includes(v);
        if ('contains' in cond) return String(v ?? '').includes(cond.contains);
        if ('gte' in cond) return v >= cond.gte;
    }
    return v === cond;
});

function fakeDb(seed: { patients?: Row[]; appointments?: Row[] } = {}) {
    const patients: Row[] = [...(seed.patients || [])];
    const appointments: Row[] = [...(seed.appointments || [])];
    let n = 0;
    const db: any = {
        patients, appointments,
        patient: {
            findFirst: async ({ where }: any) => patients.find(p => matches(p, where)) || null,
            create: async ({ data }: any) => { const p = { id: `p${++n}`, telegramChatId: null, ...data }; patients.push(p); return p; },
            update: async ({ where, data }: any) => { const p = patients.find(x => x.id === where.id)!; Object.assign(p, data); return p; },
        },
        appointment: {
            count: async ({ where }: any) => appointments.filter(a => matches(a, where)).length,
            findMany: async ({ where }: any) => appointments.filter(a => matches(a, where)),
            create: async ({ data }: any) => { const a = { id: `a${++n}`, ...data }; appointments.push(a); return a; },
        },
        $transaction: async (fn: any) => fn(db),
    };
    return db;
}

const clinic = { id: 'c1', startHour: 9, endHour: 18 };
const doctor = { id: 'd1', firstName: 'Kamola', lastName: 'Ahmedova', departmentId: null, workDays: null };
const tomorrow = bookingAddDays(bookingToday(), 1);
const base = { clinic, doctor, name: 'Aliyev Bobur', phone: '998901234567', date: tomorrow, time: '10:00' };

describe('createBookingRequest', () => {
    it("bot: bazada yo'q odam — qisqa karta ochiladi, chat ulanadi, so'rov 'Requested'", async () => {
        const db = fakeDb();
        const r: any = await createBookingRequest(db, { ...base, source: 'bot', telegramChatId: '555' });
        expect(r.error).toBeUndefined();
        expect(r.createdPatient).toBe(true);
        expect(db.patients[0]).toMatchObject({ firstName: 'Aliyev', lastName: 'Bobur', phone: '998901234567', telegramChatId: '555' });
        expect(r.appt).toMatchObject({ status: 'Requested', source: 'bot', doctorName: 'Dr. Kamola Ahmedova', date: tomorrow, time: '10:00' });
        expect(r.appt.notes).toContain('Telegram botdan yozildi');
        expect(r.appt.notes).toContain('[yangi karta]');   // rad etilsa karta o'chadi
    });

    it("bot: telefon bo'yicha topilgan bemor — yangi karta ochilmaydi, chat ulanadi", async () => {
        const db = fakeDb({ patients: [{ id: 'p0', clinicId: 'c1', phone: '998901234567', firstName: 'Bobur', lastName: 'Aliyev', telegramChatId: null }] });
        const r: any = await createBookingRequest(db, { ...base, source: 'bot', telegramChatId: '555' });
        expect(r.createdPatient).toBe(false);
        expect(db.patients).toHaveLength(1);
        expect(db.patients[0].telegramChatId).toBe('555');
        expect(r.appt.notes).not.toContain('[yangi karta]');
    });

    it("band vaqt — 'taken', hech narsa yozilmaydi", async () => {
        const db = fakeDb({ appointments: [{ id: 'x', doctorId: 'd1', date: tomorrow, time: '10:00', duration: 30, status: 'Confirmed' }] });
        const r: any = await createBookingRequest(db, { ...base, source: 'bot', telegramChatId: '555' });
        expect(r.error).toBe('taken');
        expect(db.patients).toHaveLength(0);
    });

    it("bitta telefonga ochiq so'rovlar chegarasi sayt va botni BIRGA sanaydi", async () => {
        const db = fakeDb();
        await createBookingRequest(db, { ...base, source: 'site' });
        await createBookingRequest(db, { ...base, time: '11:00', source: 'bot', telegramChatId: '555' });
        const third: any = await createBookingRequest(db, { ...base, time: '12:00', source: 'bot', telegramChatId: '555' });
        expect(third.error).toBe('tooManyOpen');
    });

    it("qabul uzunligi — klinika qadami (1 soat); qadam bo'lmasa 30 daqiqa", async () => {
        const db = fakeDb();
        const r: any = await createBookingRequest(db, { ...base, clinic: { ...clinic, bookingSlotMinutes: 60 }, source: 'bot', telegramChatId: '7' });
        expect(r.appt.duration).toBe(60);
        const db2 = fakeDb();
        const r2: any = await createBookingRequest(db2, { ...base, source: 'site' });
        expect(r2.appt.duration).toBe(30);
    });

    it("1 soatlik qadamda yarim soatlik vaqt qabul qilinmaydi ('taken')", async () => {
        const db = fakeDb();
        const r: any = await createBookingRequest(db, { ...base, time: '10:30', clinic: { ...clinic, bookingSlotMinutes: 60 }, source: 'site' });
        expect(r.error).toBe('taken');
        expect(db.appointments).toHaveLength(0);
    });

    it("sayt: avvalgidek — 'Saytdan yozildi', chat ulanmaydi", async () => {
        const db = fakeDb();
        const r: any = await createBookingRequest(db, { ...base, source: 'site' });
        expect(r.appt.source).toBe('site');
        expect(r.appt.notes).toContain('Saytdan yozildi');
        expect(db.patients[0].telegramChatId).toBeNull();
    });
});
