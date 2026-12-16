/* SMS QABUL ESLATMASI — BITTA TUGMA (2026-12-16).
 *
 * Mashina ilgaridan bor edi: Eskiz ulanishi, shablon (Eskiz moderatsiyasi
 * bilan) va «Qabuldan oldin» qoidasi (triggers.ts). Lekin SMS eslatmani
 * yoqish uchun uch joyga kirish kerak edi: Sozlamalar → Shablonlar →
 * Qoidalar. Klinika egasi so'radi: «qabul eslatmasini Eskiz orqali».
 *
 * Endi Xabarlar → Sozlamalar dagi Eskiz blokida bitta tugma. Ichida xuddi
 * shu oddiy shablon va qoida — alohida mexanizm yo'q, Qoidalar ro'yxatida
 * ham ko'rinadi va o'sha yerda tahrirlanadi.
 *
 * Qaysi qoida «shu tugmaniki»: klinikaning «Qabuldan oldin», kanal «sms»,
 * shifokorga bog'lanmagan birinchi qoidasi. Nomiga qaramaymiz — ega uni
 * Qoidalarda qayta nomlasa ham tugma o'sha qoidani taniydi va ikkinchisini
 * yaratmaydi.
 */

export const SMS_REMINDER_NAME = 'Qabul eslatmasi (SMS)';
export const SMS_REMINDER_HOURS = [1, 2, 3, 6, 12, 24] as const;
export const SMS_REMINDER_DEFAULT_HOURS = 24;

const TRIGGER = 'before_appointment';
const CHANNEL = 'sms';

/** Eskiz moderatsiyasi uchun: klinika nomi matnga yoziladi (o'zgaruvchi emas) */
export function smsReminderText(clinicName: string): string {
    const name = String(clinicName || '').trim();
    const body = 'Hurmatli {bemor_ismi}! {sana} kuni soat {vaqt} da qabulingiz bor.';
    return name ? `${body} ${name}` : body;
}

export interface SmsReminderState {
    enabled: boolean;
    hours: number;
    text: string;
    /** Eskiz ulanganmi (login kiritilgan) */
    connected: boolean;
    templateId: string | null;
    eskizStatus: string | null;
}

async function findRule(db: any, clinicId: string) {
    return db.automationRule.findFirst({
        where: { clinicId, trigger: TRIGGER, channel: CHANNEL, doctorId: null },
        orderBy: { createdAt: 'asc' },
        include: { template: true },
    });
}

export async function getSmsReminder(db: any, clinicId: string): Promise<SmsReminderState> {
    const clinic = await db.clinic.findUnique({ where: { id: clinicId } });
    const rule = await findRule(db, clinicId);
    return {
        enabled: !!rule?.active,
        hours: rule?.hoursBefore ?? SMS_REMINDER_DEFAULT_HOURS,
        text: rule?.template?.text ?? smsReminderText(clinic?.name),
        connected: !!clinic?.eskizEmail,
        templateId: rule?.template?.id ?? null,
        eskizStatus: rule?.template?.eskizStatus ?? null,
    };
}

export type SetSmsReminderResult =
    | { error: 'notConnected' | 'badHours' | 'noClinic' }
    | { error?: undefined; state: SmsReminderState; submitTemplate: { id: string; text: string } | null };

/**
 * Yoqadi / o'chiradi / soatini o'zgartiradi. Yangi shablon yaratilsa uni
 * qaytaradi — chaqiruvchi Eskiz moderatsiyasiga fonda yuboradi (u 30+ soniya
 * olishi mumkin, HTTP javobini kutdirmaymiz).
 */
export async function setSmsReminder(
    db: any,
    clinicId: string,
    input: { enabled: boolean; hours: number },
): Promise<SetSmsReminderResult> {
    const hours = Number(input.hours);
    if (!(SMS_REMINDER_HOURS as readonly number[]).includes(hours)) return { error: 'badHours' };

    const clinic = await db.clinic.findUnique({ where: { id: clinicId } });
    if (!clinic) return { error: 'noClinic' };
    const enabled = !!input.enabled;
    if (enabled && !clinic.eskizEmail) return { error: 'notConnected' };

    const rule = await findRule(db, clinicId);
    let submitTemplate: { id: string; text: string } | null = null;

    if (rule) {
        await db.automationRule.update({ where: { id: rule.id }, data: { active: enabled, hoursBefore: hours } });
    } else if (enabled) {
        let template = await db.messageTemplate.findFirst({ where: { clinicId, name: SMS_REMINDER_NAME } });
        if (!template) {
            template = await db.messageTemplate.create({
                data: { clinicId, name: SMS_REMINDER_NAME, text: smsReminderText(clinic.name) },
            });
            submitTemplate = { id: template.id, text: template.text };
        }
        await db.automationRule.create({
            data: {
                clinicId, name: SMS_REMINDER_NAME, templateId: template.id,
                trigger: TRIGGER, channel: CHANNEL, hoursBefore: hours, doctorId: null,
            },
        });
    }

    return { state: await getSmsReminder(db, clinicId), submitTemplate };
}
