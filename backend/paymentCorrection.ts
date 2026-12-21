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
      O'TGAN KUNNIKI HAM (2026-12-21). Klinika: «to'lovlarda to'lovni o'chirib
      bo'lmayapti kassada». Ilgari faqat bugungi chek o'chardi, summasini 1 so'mga
      tushirish esa mumkin edi — ya'ni taqiq hech narsani himoya qilmasdi. Endi
      qoida «tuzatish» bilan bir xil: ruxsati bor xodim yoki ega; kun yopilgan
      bo'lsa — ega yoki kunni qayta ochish ruxsati. Iz jurnalda va egaga xabarda.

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
    constructor(public status: number, message: string, public code: string, public extra?: Record<string, unknown>) { super(message); }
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
    /** Rad matni qaysi ruxsatni aytadi */
    kind?: 'payEdit' | 'payDelete';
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
        reason: opts.kind === 'payDelete'
            ? `To'lovdan ${QUICK_FIX_MINUTES} daqiqa o'tdi — o'chirishni ega yoki «To'lovni o'chirish» ruxsati bor xodim qiladi`
            : `To'lovdan ${QUICK_FIX_MINUTES} daqiqa o'tdi — tuzatishni ega yoki «To'lovni tahrirlash» ruxsati bor xodim qiladi`,
    };
}

/**
 * To'lovni o'chirishda shu xizmatlardan O'SHA KUNI qilingan qaytarishlar.
 *
 * Egasi (2026-12-17, telefondan): «bu nima endi?» — kassir to'lovni «Qaytarish»
 * bilan qaytargan, keyin to'lovni o'chirmoqchi bo'lgan va «Qaytarish dan
 * foydalaning» degan tushunarsiz rad olgan. Qaytarishni bekor qiladigan tugma
 * yo'q edi — kassir boshi berk ko'chada qolardi.
 *
 * Endi: to'lov ham, uning o'sha kungi qaytarishi ham BIRGA o'chadi (kassa sof
 * holatda: «hech narsa bo'lmagan»). Avval so'raladi: `withRefunds` bo'lmasa —
 * 409 NEEDS_REFUND_CONFIRM va qaytarilgan summa, oyna tasdiq so'raydi.
 *
 * Rad: qaytarish BOSHQA kunda bo'lsa (bir kunning kassasi kamayib, ikkinchisiniki
 * ko'payib qolardi — pul haqiqatda bir kun kirib, boshqa kun chiqqan) yoki xizmat
 * bir necha chek bilan to'langan bo'lsa (qaytarish qaysi chekniki — noma'lum).
 * Qaytarilgan summa (so'm) qaytadi; tranzaksiya ICHIDA chaqiriladi.
 */
async function undoSameDayRefunds(db: any, tx: any, chargeIds: string[], confirmed: boolean): Promise<number> {
    const refunds = await db.chargePayment.findMany({ where: { chargeId: { in: chargeIds }, kind: { not: 'Payment' } } });
    if (!refunds.length) return 0;
    const total = Math.round(refunds.reduce((s: number, r: any) => s + Math.abs(r.amount || 0), 0));
    const otherPays = await db.chargePayment.count({
        where: { chargeId: { in: chargeIds }, kind: 'Payment', transactionId: { not: tx.id } },
    });
    if (otherPays) {
        throw new Refusal(409,
            `Bu xizmatdan ${money(total)} so'm qaytarilgan va u boshqa chek bilan ham to'langan — bu chekni alohida o'chirib bo'lmaydi. `
            + "To'lov ham, qaytarish ham kassada turibdi, hisob to'g'ri.", 'HAS_REFUND');
    }
    const refundTxIds = [...new Set(refunds.map((r: any) => r.transactionId))] as string[];
    const refundTxs = await db.transaction.findMany({ where: { id: { in: refundTxIds } } });
    const otherDay = refundTxs.find((r: any) => r.date !== tx.date);
    if (otherDay) {
        throw new Refusal(409,
            `Bu to'lov ${tx.date} kuni olingan, ${otherDay.date} kuni esa ${money(total)} so'm qaytarilgan — o'chirish shart emas. `
            + "To'lov ham, qaytarish ham kassada turibdi, hisob to'g'ri.", 'HAS_REFUND');
    }
    /* Qaytarish chekida boshqa xizmat qatori ham bo'lsa — uni buzmaymiz */
    const foreign = await db.chargePayment.count({
        where: { transactionId: { in: refundTxIds }, chargeId: { notIn: chargeIds } },
    });
    if (foreign) {
        throw new Refusal(409, "Qaytarish boshqa xizmatlar bilan birga yozilgan — bu chekni o'chirib bo'lmaydi", 'HAS_REFUND');
    }
    if (!confirmed) {
        throw new Refusal(409,
            `Bu to'lovdan ${tx.date === tashkentDateStr() ? 'bugun' : `${tx.date} kuni`} ${money(total)} so'm qaytarilgan. O'chirsangiz, qaytarish ham o'chadi.`,
            'NEEDS_REFUND_CONFIRM', { refunded: total });
    }
    for (const rtx of refundTxs) {
        const moves = await db.cashMovement.findMany({ where: { transactionId: rtx.id } });
        /* Avansga qaytarilgan bo'lsa — avansdan qayta ayiriladi (ishlatilgan bo'lsa — rad) */
        for (const m of moves) {
            if (m.method === 'Balance' && rtx.patientId) {
                const dec = await db.patient.updateMany({
                    where: { id: rtx.patientId, balance: { gte: m.amount - EPS } },
                    data: { balance: { decrement: m.amount } },
                });
                if (dec.count === 0) throw new Refusal(409, "Avansga qaytarilgan pul ishlatib bo'lingan — o'chirib bo'lmaydi", 'ADVANCE_SPENT');
            }
        }
        await db.cashMovement.deleteMany({ where: { transactionId: rtx.id } });
    }
    for (const r of refunds) {
        const c = await db.visitCharge.findUnique({ where: { id: r.chargeId } });
        if (!c) continue;
        const paid = Math.round(((c.paidAmount || 0) + Math.abs(r.amount || 0)) * 100) / 100;
        const upd = await db.visitCharge.updateMany({
            where: { id: c.id, paidAmount: c.paidAmount },
            data: {
                paidAmount: paid,
                status: c.status === 'Cancelled' ? 'Cancelled' : paid >= c.total - 0.001 ? 'Paid' : 'Unpaid',
            },
        });
        if (upd.count === 0) throw new Refusal(409, "Qator oradan o'zgardi — qayta urinib ko'ring", 'CHARGE_CHANGED');
    }
    await db.chargePayment.deleteMany({ where: { id: { in: refunds.map((r: any) => r.id) } } });
    const gone = await db.transaction.deleteMany({ where: { id: { in: refundTxIds }, type: 'Refund' } });
    if (gone.count !== refundTxIds.length) throw new Refusal(409, "Qaytarish oradan o'zgardi — qayta urinib ko'ring", 'TX_CHANGED');
    return total;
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
                if (e instanceof Refusal) return res.status(e.status).json({ ...(e.extra || {}), error: e.message, code: e.code });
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
            kind: flag,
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

    // ── 1b. To'lovni tuzatish: SUMMA va/yoki USUL (DentaCRM'dagi kabi, 2026-11-29) ──
    /* Egasi: «to'lov qilgandan keyin edit ham yo'q». DentaCRM'da kassa qatori va
       bemor to'lovlarida «To'lovni tuzatish» — summa va usul bitta oynada.

       Summa xizmat qatorlariga bog'langan chekda ham o'zgaradi:
         · kamaysa — farq shu chekning qatorlaridan (oxirgisidan) qaytariladi,
           qator to'lanmagan qismga ega bo'ladi (qarz);
         · ko'paysa — farq shu qatorlarning qolgan qarziga qo'shiladi; qarzdan
           ko'p bo'lsa — rad (OVER_DUE).
       «Avansdan» cheki — bemor avansiga ta'sir qiladi; avans to'ldirish cheki —
       avansni o'zgartiradi (sarflangan bo'lsa — rad). Hammasi bitta tranzaksiyada. */
    handle('/api/transactions/:id/edit', async (req, res, clinicId) => {
        const tx0 = await loadTx(req.params.id, clinicId);
        const wantAmount = req.body?.amount === undefined || req.body?.amount === null ? null : Math.round(Number(req.body.amount));
        const wantMethod = req.body?.method ? String(req.body.method) : null;
        if (wantAmount !== null && !(Number.isFinite(wantAmount) && wantAmount > 0)) {
            throw new Refusal(400, "Summa musbat bo'lishi shart", 'BAD_AMOUNT');
        }
        if (wantMethod && !(SWAPPABLE_METHODS as readonly string[]).includes(wantMethod)) {
            throw new Refusal(400, "To'lov usuli noto'g'ri", 'BAD_METHOD');
        }
        if (wantMethod && wantMethod !== tx0.type && !(SWAPPABLE_METHODS as readonly string[]).includes(tx0.type)) {
            throw new Refusal(409, "«Avansdan» to'lovning usulini o'zgartirib bo'lmaydi", 'BALANCE_METHOD');
        }
        const label = wantMethod ? cleanMethodLabel(req.body?.label) : (tx0.methodLabel ?? null);
        const amountChanges = wantAmount !== null && Math.abs(wantAmount - tx0.amount) >= EPS;
        const methodChanges = !!wantMethod && (wantMethod !== tx0.type || (label || null) !== (tx0.methodLabel || null));
        if (!amountChanges && !methodChanges) return res.json(tx0);
        const { owner } = await gate(req, tx0, 'payEdit');
        const reason = reasonOf(req.body?.reason);

        const updated = await prisma.$transaction(async (db: any) => {
            const tx = await db.transaction.findUnique({ where: { id: tx0.id } });
            if (!tx || tx.status !== 'Paid' || tx.amount !== tx0.amount || tx.type !== tx0.type) {
                throw new Refusal(409, "Chek oradan o'zgardi — ro'yxatni yangilang", 'TX_CHANGED');
            }
            if (amountChanges) {
                const delta = Math.round((wantAmount! - tx.amount) * 100) / 100;
                const parts = await db.chargePayment.findMany({ where: { transactionId: tx.id, kind: 'Payment' }, orderBy: { createdAt: 'asc' } });
                if (parts.length) {
                    let left = Math.abs(delta);
                    const order = delta < 0 ? [...parts].reverse() : parts;
                    for (const part of order) {
                        if (left < EPS) break;
                        const c = await db.visitCharge.findUnique({ where: { id: part.chargeId } });
                        if (!c) continue;
                        const paid = c.paidAmount || 0;
                        const take = delta < 0
                            ? Math.min(left, part.amount, paid)
                            : Math.min(left, Math.max(0, (c.total || 0) - paid));
                        if (take < EPS) continue;
                        const newPaid = Math.round((paid + (delta < 0 ? -take : take)) * 100) / 100;
                        const status = c.status === 'Cancelled' ? 'Cancelled' : newPaid >= c.total - 0.001 ? 'Paid' : 'Unpaid';
                        const upd = await db.visitCharge.updateMany({
                            where: { id: c.id, paidAmount: c.paidAmount },
                            data: { paidAmount: newPaid, status, ...(status === 'Paid' ? { paidAt: c.paidAt || new Date() } : { paidAt: null }) },
                        });
                        if (upd.count === 0) throw new Refusal(409, "Qator oradan o'zgardi — qayta urinib ko'ring", 'CHARGE_CHANGED');
                        const nextPart = Math.round((part.amount + (delta < 0 ? -take : take)) * 100) / 100;
                        if (nextPart < EPS) await db.chargePayment.delete({ where: { id: part.id } });
                        else await db.chargePayment.update({ where: { id: part.id }, data: { amount: nextPart } });
                        left = Math.round((left - take) * 100) / 100;
                    }
                    if (left >= EPS) {
                        throw new Refusal(400, delta > 0
                            ? "Summa xizmat narxidan ko'p bo'lib qoladi — qarzi yo'q"
                            : "Summani kamaytirib bo'lmadi — qatordan pul qaytarilgan", delta > 0 ? 'OVER_DUE' : 'CANT_REDUCE');
                    }
                }
                if (tx.patientId) {
                    if (tx.type === 'Balance') {
                        if (delta > 0) {
                            const dec = await db.patient.updateMany({ where: { id: tx.patientId, balance: { gte: delta - EPS } }, data: { balance: { decrement: delta } } });
                            if (dec.count === 0) throw new Refusal(409, 'Avans yetmaydi', 'BALANCE_SHORT');
                        } else {
                            await db.patient.update({ where: { id: tx.patientId }, data: { balance: { increment: -delta } } });
                        }
                    } else if (tx.service === 'Avans') {
                        if (delta < 0) {
                            const dec = await db.patient.updateMany({ where: { id: tx.patientId, balance: { gte: -delta - EPS } }, data: { balance: { decrement: -delta } } });
                            if (dec.count === 0) throw new Refusal(409, "Avans allaqachon ishlatilgan — kamaytirib bo'lmaydi", 'ADVANCE_SPENT');
                        } else {
                            await db.patient.update({ where: { id: tx.patientId }, data: { balance: { increment: delta } } });
                        }
                    }
                }
            }
            return db.transaction.update({
                where: { id: tx.id },
                data: {
                    ...(amountChanges ? { amount: wantAmount } : {}),
                    ...(methodChanges ? { type: wantMethod, methodLabel: label } : {}),
                },
            });
        }, { timeout: 15000, maxWait: 10000 });

        const who = oneLine(req.user?.name) || 'xodim';
        const changes = [
            amountChanges ? `${money(tx0.amount)} → ${money(wantAmount!)} so'm` : '',
            methodChanges ? `${tx0.methodLabel || methodUz(tx0.type)} → ${label || methodUz(wantMethod!)}` : '',
        ].filter(Boolean).join(', ');
        await writeCashAudit({
            clinicId, date: tx0.date, action: 'Edit', entityType: 'Transaction', entityId: tx0.id,
            summary: `${tx0.patientName}: ${changes}` + (reason ? ` · sabab: ${reason}` : ''),
            user: req.user,
        });
        const suspicious = (amountChanges && wantAmount! < tx0.amount) || (methodChanges && tx0.type === 'Cash' && wantMethod !== 'Cash');
        if (!owner && suspicious) {
            void alertOwner(clinicId, `⚠️ To'lov tuzatildi: ${changes}\n${oneLine(tx0.patientName)} · ${tx0.date}\nKim: ${who}${reason ? `\nSabab: ${reason}` : ''}`);
        }
        emitEvent(clinicId, 'charge.changed', { id: tx0.id });
        res.json(updated);
    });

    // ── 2. Bekor qilish ────────────────────────────────────────────────────
    handle('/api/transactions/:id/void', async (req, res, clinicId) => {
        const tx0 = await loadTx(req.params.id, clinicId);
        const { owner } = await gate(req, tx0, 'payDelete');
        const reason = reasonOf(req.body?.reason);
        const cancelLines = req.body?.cancelLines === true;
        const withRefunds = req.body?.withRefunds === true;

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
            const refundsUndone = chargeIds.length
                ? await undoSameDayRefunds(db, tx, chargeIds, withRefunds)
                : 0;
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
            return { tx, lines, refundsUndone };
        }, { timeout: 15000, maxWait: 10000 });

        const { tx, lines, refundsUndone } = outcome as { tx: any; lines: { id: string; name: string; cancelled: boolean }[]; refundsUndone: number };
        const who = oneLine(req.user?.name) || 'xodim';
        const lineText = lines.length
            ? ` · qatorlar: ${lines.map(l => l.name + (l.cancelled ? ' (bekor)' : '')).join(', ')}`.slice(0, 300)
            : '';
        await writeCashAudit({
            clinicId, date: tx.date, action: 'Void', entityType: 'Transaction', entityId: tx.id,
            summary: `${tx.patientName}: ${money(tx.amount)} (${methodUz(tx.type)}) bekor qilindi${lineText}`
                + (refundsUndone ? ` · qaytarish ham o'chirildi: ${money(refundsUndone)}` : '')
                + (reason ? ` · sabab: ${reason}` : ''),
            user: req.user,
        });
        if (!owner) {
            void alertOwner(clinicId,
                `⚠️ To'lov bekor qilindi\n${oneLine(tx.patientName)} · ${money(tx.amount)} so'm (${methodUz(tx.type)}) · ${tx.date}\n`
                + (refundsUndone ? `Qaytarish ham o'chirildi: ${money(refundsUndone)} so'm\n` : '')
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
