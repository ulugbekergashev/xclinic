/* ─────────────────────────────────────────────────────────────────────────────
   TO'LOVNI TUZATISH (2026-11-28).

   Klinika egasi: «to'lovni noto'g'ri qilsam, o'zgartirib bo'lmaydi». To'g'ri:
   xizmat qatorlariga bog'langan chekda (deyarli hamma to'lov shunday) usul,
   summa va bemorni o'zgartirish ham, o'chirish ham 409 LINKED_TO_CHARGES
   bilan yopiq edi — egaga ham. Yagona yo'l «Qaytarish» edi: u har qatorni
   alohida, faqat ega, va doim NAQD bilan qaytarardi.

   Endi ikki amal (POS tizimlaridagi «void» va «to'lov usulini tuzatish»):

   1. USULNI TUZATISH — `POST /api/transactions/:id/method {method}`.
      Naqd ↔ Karta ↔ Click ↔ O'tkazma ↔ Sug'urta. Qatorlarning to'langan
      summasiga tegmaydi (u usulni bilmaydi), faqat kassadagi usul o'zgaradi.
      «Avansdan» (Balance) — bundan mustasno: u bemor balansini o'zgartiradi.

   2. TO'LOVNI BEKOR QILISH — `POST /api/transactions/:id/void {reason, cancelLines}`.
      Chek o'chadi, qatorlar to'lanmagan holatga qaytadi (yoki, so'ralsa, shu
      to'lov bilan birga yozilgan qo'lda xizmat qatorlari ham bekor bo'ladi).
      Noto'g'ri summa, noto'g'ri bemor, noto'g'ri xizmat, ikki marta bosish —
      hammasi shu bilan tuzatiladi: bekor qilib, qaytadan to'g'ri to'lanadi.
      FAQAT BUGUNGI chek: o'tgan kunniki kassa kitobida yopilgan raqamni
      o'zgartirardi va shifokor ulushi o'tgan davrda o'zgarib qolardi —
      uning uchun «Qaytarish» bor (bugungi sana bilan yoziladi).

   KIM:
     · to'lovni olgan har qanday xodim — o'z xatosini 15 daqiqa ichida
       (kassadagi «chekni bekor qilish» kabi, ish joyida darhol);
     · keyinroq — «To'lovni tahrirlash» / «To'lovni o'chirish» ruxsati borlar
       (Xodimlar → Ruxsatlar) va ega;
     · kun yopilgan bo'lsa — qo'shimcha «Yopilgan kunni qayta ochish» ruxsati.

   IZ: har tuzatish kassa jurnaliga (eski → yangi, kim, sabab). Naqddan
   naqdsizga o'tkazish va bekor qilish (egadan boshqa) — egaga Telegramda
   darhol: bu klassik o'g'irlik naqshi (naqdni olib, «karta edi» deyish).
   ───────────────────────────────────────────────────────────────────────────── */
import { tashkentDateStr } from './tashkentTime';
import { emitEvent } from './events';
import { sendTelegramText } from './backupTelegram';
import { serverActorId, cleanMethodLabel } from './billing';
import { normalizePaymentTypes } from '../shared/paymentTypes';

/** Bir-biriga almashtirsa bo'ladigan usullar — hech biri bemor balansiga tegmaydi */
export const SWAPPABLE_METHODS = ['Cash', 'Card', 'Click', 'Transfer', 'Insurance'] as const;
export const QUICK_FIX_MINUTES = 15;
const EPS = 0.5;

const METHOD_UZ: Record<string, string> = {
    Cash: 'Naqd', Card: 'Karta', Click: 'Click', Transfer: "O'tkazma", Insurance: "Sug'urta", Balance: 'Avansdan',
};
export const methodUz = (m: string) => METHOD_UZ[m] || m;
const money = (n: number) => Math.round(n || 0).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

class Refusal extends Error {
    constructor(public status: number, message: string, public code: string) { super(message); }
}

type Deps = {
    prisma: any;
    authenticateToken: any;
    getScopedClinicId: (req: any) => string | null;
    writeCashAudit: (input: {
        clinicId: string; date: string; action: string; entityType: string;
        entityId?: string | null; summary: string; afterClose?: boolean; user?: any;
    }) => Promise<void>;
};

/** Chek yaratilganiga necha daqiqa bo'ldi (sana yo'q bo'lsa — cheksiz) */
const minutesSince = (createdAt: Date | string | null | undefined, now = Date.now()) =>
    createdAt ? (now - new Date(createdAt).getTime()) / 60000 : Infinity;

/**
 * Kim tuzata oladi — sof qoida (sinovlarda ham shu).
 * `kind`: 'method' — «To'lovni tahrirlash», 'void' — «To'lovni o'chirish».
 */
export function canCorrect(opts: {
    owner: boolean; hasFlag: boolean; canReopen: boolean;
    minutes: number; isToday: boolean; dayClosed: boolean;
    /** Chekni shu xodimning o'zi olganmi (ism bo'yicha; ism yozilmagan eski chek — ha) */
    ownReceipt: boolean;
}): { ok: true } | { ok: false; reason: string; code: string } {
    if (opts.dayClosed && !opts.owner && !opts.canReopen) {
        return { ok: false, code: 'DAY_CLOSED', reason: "Kassa kuni yopilgan — tuzatishni ega yoki kunni qayta ochish ruxsati bor xodim qiladi" };
    }
    if (opts.owner || opts.hasFlag) return { ok: true };
    /* Tezkor tuzatish — faqat O'Z chekini: hamkasbining naqd chekini «karta»
       deb o'zgartirish yoki bekor qilish o'g'irlikni yopishning oson yo'li edi */
    if (!opts.ownReceipt) {
        return { ok: false, code: 'NOT_OWN', reason: "Bu to'lovni boshqa xodim olgan — tuzatishni ega yoki ruxsati bor xodim qiladi" };
    }
    if (opts.isToday && opts.minutes <= QUICK_FIX_MINUTES) return { ok: true };
    return {
        ok: false, code: 'FIX_WINDOW',
        reason: `To'lovdan ${QUICK_FIX_MINUTES} daqiqa o'tdi — tuzatishni ega yoki «To'lovni tahrirlash» ruxsati bor xodim qiladi`,
    };
}

export function registerPaymentCorrectionRoutes(app: any, deps: Deps) {
    const { prisma, authenticateToken: auth, getScopedClinicId, writeCashAudit } = deps;

    const handle = (path: string, fn: (req: any, res: any, clinicId: string) => Promise<any>) => {
        app.post(path, auth, async (req: any, res: any) => {
            try {
                const clinicId = getScopedClinicId(req);
                if (!clinicId) return res.status(400).json({ error: 'clinicId aniqlanmadi' });
                await fn(req, res, clinicId);
            } catch (e: any) {
                if (e instanceof Refusal) return res.status(e.status).json({ error: e.message, code: e.code });
                console.error(`[POST ${path}]`, e?.message || e);
                res.status(500).json({ error: "To'lovni tuzatib bo'lmadi" });
            }
        });
    };

    const loadTx = async (id: string, clinicId: string) => {
        const tx = await prisma.transaction.findUnique({ where: { id } });
        if (!tx || tx.clinicId !== clinicId) throw new Refusal(404, 'Chek topilmadi', 'NOT_FOUND');
        if (tx.type === 'Refund' || tx.status !== 'Paid') {
            throw new Refusal(409, "Bu yozuv to'lov emas — tuzatib bo'lmaydi", 'NOT_A_PAYMENT');
        }
        return tx;
    };

    const isClosed = async (clinicId: string, date: string) => {
        const day = await prisma.cashRegisterDay.findFirst({ where: { clinicId, date, isClosed: true }, select: { id: true } });
        return !!day;
    };

    const gate = async (req: any, tx: any, flag: 'payEdit' | 'payDelete') => {
        const p = req.perms;
        /* Ruxsatlar o'qilmagan bo'lsa — yopiq tomonga (faqat haqiqiy ega o'tadi) */
        const owner = req.user?.role === 'CLINIC_ADMIN' || !!p?.owner;
        if (!p && !owner) throw new Refusal(403, "Ruxsatni tekshirib bo'lmadi", 'FORBIDDEN');
        const me = String(req.user?.name || '').trim();
        const verdict = canCorrect({
            owner,
            /* Avval id (server yozadi), u yo'q eski chekda — ism */
            ownReceipt: tx.receivedById
                ? tx.receivedById === serverActorId(req)
                : !tx.receivedByName || (!!me && String(tx.receivedByName).trim() === me),
            hasFlag: !!p?.flag?.('money', flag),
            canReopen: !!p?.flag?.('finance', 'reopen'),
            minutes: minutesSince(tx.createdAt),
            isToday: tx.date === tashkentDateStr(),
            dayClosed: await isClosed(tx.clinicId, tx.date),
        });
        if (!verdict.ok) throw new Refusal(403, verdict.reason, verdict.code);
        return { owner };
    };

    /** Egaga darhol — Telegram ulangan va «⚠️ Diqqat» yoqilgan bo'lsa. Xatosi amalni to'smaydi. */
    const alertOwner = async (clinicId: string, text: string) => {
        try {
            const c = await prisma.clinic.findUnique({
                where: { id: clinicId },
                select: { botToken: true, telegramChatId: true, anomalyAlert: true },
            });
            if (!c?.botToken || !c?.telegramChatId || c.anomalyAlert === false) return;
            await sendTelegramText(c.botToken, c.telegramChatId, text);
        } catch (e: any) {
            console.error("[to'lov tuzatish] egaga xabar ketmadi:", e?.message || e);
        }
    };

    /* Bir qator: yangi qator bilan egaga ketadigan xabarga soxta «Kim: …» qo'shib bo'lmasin */
    const oneLine = (raw: unknown) => String(raw ?? '').replace(/[\r\n\t]+/g, ' ').trim();
    const reasonOf = (raw: unknown) => oneLine(raw).slice(0, 200);

    // ── 1. Usulni tuzatish ─────────────────────────────────────────────────
    handle('/api/transactions/:id/method', async (req, res, clinicId) => {
        const method = String(req.body?.method || '');
        if (!(SWAPPABLE_METHODS as readonly string[]).includes(method)) {
            throw new Refusal(400, "To'lov usuli noto'g'ri", 'BAD_METHOD');
        }
        const tx = await loadTx(req.params.id, clinicId);
        if (!(SWAPPABLE_METHODS as readonly string[]).includes(tx.type)) {
            throw new Refusal(409, "«Avansdan» to'lovning usulini o'zgartirib bo'lmaydi — uni bekor qilib, qaytadan to'lang", 'BALANCE_METHOD');
        }
        if (tx.type === method && (cleanMethodLabel(req.body?.label) || null) === (tx.methodLabel || null)) return res.json(tx);
        const { owner } = await gate(req, tx, 'payEdit');
        const reason = reasonOf(req.body?.reason);

        /* Shartli: oradan boshqa kompyuter o'zgartirgan bo'lsa — hech narsa yozilmaydi */
        /* Aniq nom («Humo terminal») — klinika sozlagan turdan; berilmasa tozalanadi */
        const label = cleanMethodLabel(req.body?.label);
        const done = await prisma.transaction.updateMany({
            where: { id: tx.id, type: tx.type, status: 'Paid' },
            data: { type: method, methodLabel: label },
        });
        if (done.count === 0) throw new Refusal(409, "Chek oradan o'zgardi — ro'yxatni yangilang", 'TX_CHANGED');
        const updated = await prisma.transaction.findUnique({ where: { id: tx.id } });

        const who = oneLine(req.user?.name) || 'xodim';
        await writeCashAudit({
            clinicId, date: tx.date, action: 'Method', entityType: 'Transaction', entityId: tx.id,
            summary: `${tx.patientName}: ${money(tx.amount)} — ${tx.methodLabel || methodUz(tx.type)} → ${label || methodUz(method)}`
                + (reason ? ` · sabab: ${reason}` : ''),
            user: req.user,
        });
        if (!owner && tx.type === 'Cash') {
            void alertOwner(clinicId,
                `⚠️ To'lov usuli o'zgartirildi: Naqd → ${methodUz(method)}\n`
                + `${oneLine(tx.patientName)} · ${money(tx.amount)} so'm · ${tx.date}\n`
                + `Kim: ${who}${reason ? `\nSabab: ${reason}` : ''}`);
        }
        emitEvent(clinicId, 'charge.changed', { id: tx.id });
        res.json(updated);
    });

    // ── 2. Bekor qilish ────────────────────────────────────────────────────
    handle('/api/transactions/:id/void', async (req, res, clinicId) => {
        const tx0 = await loadTx(req.params.id, clinicId);
        if (tx0.date !== tashkentDateStr()) {
            throw new Refusal(409,
                "Faqat bugungi to'lovni bekor qilish mumkin. O'tgan kunniki uchun «Qaytarish» dan foydalaning — u bugungi sana bilan yoziladi.",
                'NOT_TODAY');
        }
        const { owner } = await gate(req, tx0, 'payDelete');
        const reason = reasonOf(req.body?.reason);
        const cancelLines = req.body?.cancelLines === true;

        const outcome = await prisma.$transaction(async (db: any) => {
            /* Hammasi tranzaksiya ICHIDA qayta o'qiladi — ikki marta bosish
               yoki ikki kompyuter bir chekni ikki marta bekor qilmasin. */
            const tx = await db.transaction.findUnique({ where: { id: tx0.id } });
            if (!tx || tx.status !== 'Paid') throw new Refusal(409, "Chek allaqachon bekor qilingan", 'TX_CHANGED');
            const parts = await db.chargePayment.findMany({ where: { transactionId: tx.id } });
            /* Qaytarish yangi chekka yoziladi (billing.ts), shuning uchun qatorlarning
               O'ZIDA qaytarish bormi — shu tekshiriladi. Aks holda: 100 to'landi, 50
               qaytarildi, yana 50 to'landi, birinchisi bekor — kassada 100 ortiqcha. */
            const chargeIds = parts.map((p: any) => p.chargeId);
            if (chargeIds.length && await db.chargePayment.count({ where: { chargeId: { in: chargeIds }, kind: { not: 'Payment' } } })) {
                throw new Refusal(409, "Bu xizmatdan pul qaytarilgan — tuzatish uchun «Qaytarish» dan foydalaning", 'HAS_REFUND');
            }
            /* Bo'lib to'lash jadvalidagi to'lov — jadval (to'langan oy, jami, holat)
               bilan bog'langan; uni shartnomaning o'zida tuzatish kerak */
            if (await db.installmentItem.count({ where: { transactionId: tx.id } })) {
                throw new Refusal(409, "Bu bo'lib to'lash shartnomasi bo'yicha to'lov — uni shartnomada tuzating", 'INSTALLMENT');
            }
            /* BIRINCHI YOZUV — shartli o'chirish: ikkinchi bosish yoki ikkinchi
               kompyuter shu yerda to'xtaydi va balansga ikki marta tegilmaydi */
            await db.chargePayment.deleteMany({ where: { transactionId: tx.id } });
            const gone = await db.transaction.deleteMany({ where: { id: tx.id, status: 'Paid' } });
            if (gone.count !== 1) throw new Refusal(409, "Chek allaqachon bekor qilingan", 'TX_CHANGED');

            const lines: { id: string; name: string; cancelled: boolean }[] = [];
            for (const part of parts) {
                const c = await db.visitCharge.findUnique({ where: { id: part.chargeId } });
                if (!c) continue;
                const paid = c.paidAmount || 0;
                if (paid + EPS < part.amount) {
                    throw new Refusal(409, `«${c.name}» qatoridan pul allaqachon qaytarilgan — «Qaytarish» dan foydalaning`, 'ALREADY_REFUNDED');
                }
                const newPaid = Math.max(0, Math.round((paid - part.amount) * 100) / 100);
                /* Shu to'lov bilan birga yozilgan qo'lda xizmat (kassada «xizmat
                   tanlab to'lash») — so'ralsa bekor bo'ladi: aks holda «ikki marta
                   bosildi» xatosi o'rnida soxta qarz qolardi. Tahlil, tekshiruv,
                   dori, koyka qatorlari esa o'z bo'limiga bog'langan — ular faqat
                   to'lanmagan holatga qaytadi. */
                const manual = !c.sourceId && !c.admissionId && !c.installmentPlanId
                    && (c.source === 'Service' || c.source === 'Other');
                const otherPays = await db.chargePayment.count({ where: { chargeId: c.id, transactionId: { not: tx.id } } });
                const cancel = cancelLines && manual && newPaid < EPS && otherPays === 0 && c.status !== 'Cancelled';
                const status = c.status === 'Cancelled' || cancel ? 'Cancelled'
                    : newPaid >= c.total - 0.001 ? 'Paid' : 'Unpaid';
                const upd = await db.visitCharge.updateMany({
                    where: { id: c.id, paidAmount: c.paidAmount },
                    data: {
                        paidAmount: newPaid,
                        status,
                        ...(status !== 'Paid' ? { paidAt: null } : {}),
                        ...(c.transactionId === tx.id ? { transactionId: null } : {}),
                    },
                });
                if (upd.count === 0) throw new Refusal(409, "Qator oradan o'zgardi — qayta urinib ko'ring", 'CHARGE_CHANGED');
                lines.push({ id: c.id, name: c.name, cancelled: cancel });
            }
            /* Bemor balansi: «Avansdan» to'langan — avansga qaytadi;
               avans to'ldirish cheki — avansdan ayriladi (sarflangan bo'lsa — rad). */
            if (tx.patientId) {
                if (tx.type === 'Balance') {
                    await db.patient.update({ where: { id: tx.patientId }, data: { balance: { increment: tx.amount } } });
                } else if (tx.service === 'Avans') {
                    const dec = await db.patient.updateMany({
                        where: { id: tx.patientId, balance: { gte: tx.amount - EPS } },
                        data: { balance: { decrement: tx.amount } },
                    });
                    if (dec.count === 0) throw new Refusal(409, "Avans allaqachon ishlatilgan — bekor qilib bo'lmaydi", 'ADVANCE_SPENT');
                }
            }
            /* Kassa harakati shu chekka bog'langan bo'lsa (masalan, qaytim) — havola uziladi */
            await db.cashMovement.updateMany({ where: { transactionId: tx.id }, data: { transactionId: null } });
            return { tx, lines };
        }, { timeout: 15000, maxWait: 10000 });

        const { tx, lines } = outcome as { tx: any; lines: { id: string; name: string; cancelled: boolean }[] };
        const who = oneLine(req.user?.name) || 'xodim';
        const lineText = lines.length
            ? ` · qatorlar: ${lines.map(l => l.name + (l.cancelled ? ' (bekor)' : '')).join(', ')}`.slice(0, 300)
            : '';
        await writeCashAudit({
            clinicId, date: tx.date, action: 'Void', entityType: 'Transaction', entityId: tx.id,
            summary: `${tx.patientName}: ${money(tx.amount)} (${methodUz(tx.type)}) bekor qilindi${lineText}`
                + (reason ? ` · sabab: ${reason}` : ''),
            user: req.user,
        });
        if (!owner) {
            void alertOwner(clinicId,
                `⚠️ To'lov bekor qilindi\n${oneLine(tx.patientName)} · ${money(tx.amount)} so'm (${methodUz(tx.type)}) · ${tx.date}\n`
                + `Kim: ${who}${reason ? `\nSabab: ${reason}` : ''}`);
        }
        emitEvent(clinicId, 'charge.changed', { id: tx.id });
        res.json({
            success: true,
            unpaidLines: lines.filter(l => !l.cancelled).map(l => l.id),
            cancelledLines: lines.filter(l => l.cancelled).map(l => l.id),
        });
    });

    // ── 3. To'lov turlari (Sozlamalar → Umumiy) ───────────────────────────
    /* Klinika belgilagan ro'yxat. Qiymat `shared/paymentTypes.ts` da
       tozalanadi: noma'lum id lar tashlanadi, Naqd doim yoqiq. */
    app.put('/api/clinics/:id/payment-types', auth, async (req: any, res: any) => {
        try {
            const clinicId = getScopedClinicId(req);
            if (!clinicId || clinicId !== req.params.id) return res.status(403).json({ error: "Ruxsat yo'q (boshqa klinika)" });
            const cfg = normalizePaymentTypes({ on: req.body?.on, custom: req.body?.custom });
            await prisma.clinic.update({ where: { id: clinicId }, data: { paymentMethods: JSON.stringify(cfg) } });
            res.json({ success: true, paymentMethods: JSON.stringify(cfg) });
        } catch (e: any) {
            console.error('[payment-types]', e?.message || e);
            res.status(500).json({ error: "Sozlamani saqlab bo'lmadi" });
        }
    });
}
