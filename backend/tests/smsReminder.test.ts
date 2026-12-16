/* SMS qabul eslatmasi (smsReminder.ts, 2026-12-16) — Xabarlar → Sozlamalar
 * dagi bitta tugma. Ichida oddiy shablon + «Qabuldan oldin» qoidasi (kanal
 * sms) yaratiladi yoki yoqib-o'chiriladi. Soxta baza bilan. */
import { describe, it, expect } from 'vitest';
import { getSmsReminder, setSmsReminder, smsReminderText, SMS_REMINDER_DEFAULT_HOURS } from '../smsReminder';

type Row = Record<string, any>;
const matches = (row: Row, where: Row = {}) => Object.entries(where).every(([k, v]) => row[k] === v);

function fakeDb(seed: { clinic?: Row; rules?: Row[]; templates?: Row[] } = {}) {
    const clinics: Row[] = [{ id: 'c1', name: 'Shifo Med', eskizEmail: 'k@eskiz.uz', ...(seed.clinic || {}) }];
    const templates: Row[] = [...(seed.templates || [])];
    const rules: Row[] = [...(seed.rules || [])];
    let n = 0;
    const withTemplate = (r: Row | undefined) => r ? { ...r, template: templates.find(t => t.id === r.templateId) || null } : null;
    return {
        templates, rules,
        clinic: { findUnique: async ({ where }: any) => clinics.find(c => c.id === where.id) || null },
        messageTemplate: {
            findFirst: async ({ where }: any) => templates.find(t => matches(t, where)) || null,
            create: async ({ data }: any) => { const t = { id: `t${++n}`, eskizStatus: null, ...data }; templates.push(t); return t; },
        },
        automationRule: {
            findFirst: async ({ where }: any) => withTemplate(rules.find(r => matches(r, where))),
            create: async ({ data }: any) => { const r = { id: `r${++n}`, active: true, ...data }; rules.push(r); return r; },
            update: async ({ where, data }: any) => { const r = rules.find(x => x.id === where.id)!; Object.assign(r, data); return r; },
        },
    } as any;
}

describe('smsReminderText', () => {
    it("klinika nomini matnga yozadi, o'zgaruvchilar Eskiz uchun qoladi", () => {
        const text = smsReminderText('Shifo Med');
        expect(text).toContain('{bemor_ismi}');
        expect(text).toContain('{sana}');
        expect(text).toContain('{vaqt}');
        expect(text.endsWith('Shifo Med')).toBe(true);
    });
});

describe('getSmsReminder', () => {
    it("qoida yo'q — o'chiq, sukut soati va tayyor matn ko'rsatiladi", async () => {
        const r = await getSmsReminder(fakeDb(), 'c1');
        expect(r.enabled).toBe(false);
        expect(r.hours).toBe(SMS_REMINDER_DEFAULT_HOURS);
        expect(r.text).toBe(smsReminderText('Shifo Med'));
        expect(r.connected).toBe(true);
        expect(r.templateId).toBeNull();
    });

    it("qo'lda qilingan SMS qoidasini ham taniydi (Qoidalar bo'limidan)", async () => {
        const db = fakeDb({
            templates: [{ id: 'tx', clinicId: 'c1', name: 'Mening', text: 'Salom {bemor_ismi}', eskizStatus: 'service' }],
            rules: [{ id: 'rx', clinicId: 'c1', trigger: 'before_appointment', channel: 'sms', doctorId: null, hoursBefore: 3, active: true, templateId: 'tx' }],
        });
        const r = await getSmsReminder(db, 'c1');
        expect(r).toMatchObject({ enabled: true, hours: 3, text: 'Salom {bemor_ismi}', templateId: 'tx', eskizStatus: 'service' });
    });
});

describe('setSmsReminder', () => {
    it("yoqilganda shablon va qoida (kanal sms) yaratiladi, yangi shablon Eskizga yuborish uchun qaytadi", async () => {
        const db = fakeDb();
        const r: any = await setSmsReminder(db, 'c1', { enabled: true, hours: 24 });
        expect(r.error).toBeUndefined();
        expect(db.rules).toHaveLength(1);
        expect(db.rules[0]).toMatchObject({ trigger: 'before_appointment', channel: 'sms', hoursBefore: 24, active: true, doctorId: null });
        expect(db.templates[0].text).toBe(smsReminderText('Shifo Med'));
        expect(r.submitTemplate).toMatchObject({ id: db.templates[0].id });
    });

    it("o'chirilganda qoida o'chmaydi, faqat to'xtaydi; qayta yoqilganda ikkinchi qoida paydo bo'lmaydi", async () => {
        const db = fakeDb();
        await setSmsReminder(db, 'c1', { enabled: true, hours: 24 });
        await setSmsReminder(db, 'c1', { enabled: false, hours: 24 });
        expect(db.rules[0].active).toBe(false);
        const again: any = await setSmsReminder(db, 'c1', { enabled: true, hours: 2 });
        expect(db.rules).toHaveLength(1);
        expect(db.templates).toHaveLength(1);
        expect(db.rules[0]).toMatchObject({ active: true, hoursBefore: 2 });
        expect(again.submitTemplate).toBeNull();
    });

    it("Eskiz ulanmagan — yoqib bo'lmaydi", async () => {
        const db = fakeDb({ clinic: { eskizEmail: null } });
        const r: any = await setSmsReminder(db, 'c1', { enabled: true, hours: 24 });
        expect(r.error).toBe('notConnected');
        expect(db.rules).toHaveLength(0);
    });

    it("ro'yxatda yo'q soat rad etiladi", async () => {
        const r: any = await setSmsReminder(fakeDb(), 'c1', { enabled: true, hours: 5 });
        expect(r.error).toBe('badHours');
    });
});
