/* QABULNI O'TGAN SANAGA OCHISH (2026-12-18, egasining ro'yxati 9-band:
   «pasientlarni avvalgi datalarga yozish funksiyasi»; egasi tanlagan
   variant — «Qabulni o'tgan sanaga ochish»).

   Klinika qog'ozda yoki dastursiz o'tkazgan kunni keyin kiritadi: qabul,
   xizmat va o'sha zahoti olingan pul O'SHA kunga tushadi — kunlik hisobot
   qog'ozdagi bilan mos chiqadi.

   Qoidalar (6 ta rakursdagi maslahat xulosasi):
     · shifokor o'tgan sanaga yoza olmaydi — registratura va rahbar ishi;
     · rahbar bo'lmasa: ko'pi bilan LATE_ENTRY_MAX_DAYS kun orqaga va
       kassasi yopilmagan kunga;
     · o'tgan sanali qabul navbatsiz va «Yakunlangan» bo'lib ochiladi —
       talon, tablo va SMS yo'q;
     · `lateEnteredAt` — HAQIQIY kiritilgan vaqt (iz uchun);
     · to'lov qabul kuniga faqat KIRITILGAN KUNI olinsa yoziladi. Keyinroq
       to'langan qarz — odatdagidek, to'langan kuniga. Shifokor ulushi
       `ChargePayment.createdAt` bo'yicha (to'langan payt) — o'zgarmaydi. */
import { TASHKENT_OFFSET_MS } from './tashkentTime';

export const LATE_ENTRY_MAX_DAYS = 31;

/** Lahzaning Toshkent bo'yicha sanasi `YYYY-MM-DD`. */
export const tashkentDateOf = (at: Date | string): string =>
    new Date(new Date(at).getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);

/** `YYYY-MM-DD` haqiqiy kalendar sanasimi (2026-13-45 emas). */
export function isCalendarDate(s: unknown): s is string {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Ikki sana orasidagi kunlar: `daysBetween('2026-12-15', '2026-12-18') === 3`. */
export const daysBetween = (from: string, to: string): number =>
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

export interface LateEntryRefusal { status: number; error: string; code: string }

/** O'tgan sanaga qabul ochish mumkinmi. `null` — mumkin. */
export function checkLateEntry(input: {
    date: string; today: string; role?: string | null; owner: boolean; dayClosed: boolean;
}): LateEntryRefusal | null {
    const { date, today, role, owner, dayClosed } = input;
    if (!(date < today)) return null;
    if (role === 'DOCTOR') {
        return { status: 403, code: 'LATE_ENTRY_FORBIDDEN',
            error: "O'tgan sanaga qabulni registratura yoki rahbar yozadi" };
    }
    if (owner) return null;
    if (daysBetween(date, today) > LATE_ENTRY_MAX_DAYS) {
        return { status: 400, code: 'LATE_ENTRY_TOO_OLD',
            error: `${LATE_ENTRY_MAX_DAYS} kundan eski sanaga faqat rahbar yoza oladi` };
    }
    if (dayClosed) {
        return { status: 409, code: 'LATE_ENTRY_DAY_CLOSED',
            error: `${date} kunining kassasi yopilgan — bu kunga faqat rahbar yoza oladi` };
    }
    return null;
}

/** O'tgan sanali qabulning soati — tarix va xronologiyada o'z kunida tursin. */
export const lateCheckInTime = (date: string): Date => new Date(`${date}T12:00:00+05:00`);

/** To'lov chekining sanasi: kech kiritilgan qabul o'sha kuni to'lansa — qabul
    kuni, aks holda bugun. Hamma qator BITTA qabulniki bo'lishi shart. */
export function lateEntryPayDate(
    visits: { date: string; lateEnteredAt?: Date | string | null }[], today: string,
): string {
    if (visits.length !== 1) return today;
    const v = visits[0];
    if (!v.lateEnteredAt || !(v.date < today)) return today;
    return tashkentDateOf(v.lateEnteredAt) === today ? v.date : today;
}
