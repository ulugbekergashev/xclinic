/* ─────────────────────────────────────────────────────────────────────────────
   XClinic — hisob qatorlari va kassa.

   Klinikada bemor har bir yo'llanma bilan kassaga qaytadi: konsultatsiya uchun
   bir marta, tahlil uchun yana. Shuning uchun "to'landi" bayrog'i qabulga emas,
   HAR BIR XIZMAT QATORIGA tegishli.

   Qarz alohida saqlanmaydi — u to'lanmagan qatorlarning yig'indisi.
   `Patient.balance` esa avans (oldindan to'lov) uchun ishlatiladi va bu yerga
   aralashmaydi.
   ───────────────────────────────────────────────────────────────────────────── */

import { actsAs, discountWithinLimit, discountDenied } from './permissions';
import type express from 'express';
import { tashkentDateStr } from './tashkentTime';
import { lateEntryPayDate } from './lateEntry';
import { emitEvent } from './events';
import { som, splitProportionally } from './money';
import { PAYMENT_BASES, MAX_LABEL } from '../shared/paymentTypes';

const PAYMENT_METHOD_KEYS: string[] = [...PAYMENT_BASES, 'Balance'];
/** Tur nomi — bir qator, 40 belgigacha; bo'sh bo'lsa null */
export const cleanMethodLabel = (v: unknown): string | null => {
    const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
    return s || null;
};

type Deps = {
    prisma: any;
    authenticateToken: any;
    getScopedClinicId: (req: any) => string | null;
};

// Sana Toshkent bo'yicha: UTC ishlatilsa tunda kechagi kun yozilardi
const nowDate = () => tashkentDateStr();
/** Kirgan xodimning id si — `POST /api/transactions` dagi bilan bir xil qoida */
export const serverActorId = (req: any): string | null => {
    const a = req?.user;
    return a?.clinicId ? (a?.id || a?.receptionistId || null) : null;
};

/* Pul — BUTUN so'm, `money.ts` dagi yagona qoida bo'yicha. Ilgari bu yerda
   o'zining `Math.round(n*100)/100` i turardi va loyihada yana besh joyda
   xuddi shunday nusxalari bor edi. */
const round = som;

export type ChargeSource = 'Service' | 'Lab' | 'Study' | 'Medication' | 'Bed' | 'Other';

/**
 * Buyurtma berilganda hisob qatorini yaratadi.
 * Xizmat qo'shilganda, tahlilga yuborilganda va tekshiruv buyurilganda chaqiriladi —
 * shunda kassaga boradigan "qog'oz" o'z-o'zidan paydo bo'ladi.
 *
 * Narxi 0 bo'lgan buyurtma uchun qator yaratilmaydi: kassaga bo'sh qog'oz bilan
 * yubormaslik kerak.
 */
export async function createCharge(prisma: any, input: {
    clinicId: string;
    visitId?: string | null;
    patientId?: string | null;
    patientName: string;
    source: ChargeSource;
    sourceId?: string | null;
    name: string;
    quantity?: number;
    unitPrice: number;
    discount?: number;
    createdByName?: string | null;
    /* Qator KIMNING ishi. Chekka emas, qatorga yoziladi: bitta chek bir necha
       shifokorning xizmatini o'z ichiga oladi va uni bo'lish imkoni bo'lishi
       kerak (GAP-ANALYSIS, A17 va C11). */
    doctorId?: string | null;
    doctorName?: string | null;
    /** Statsionar yotishi: koyka haqi va dorilarda qabul yo'q. Migratsiya 0015. */
    admissionId?: string | null;
    /** Xizmat katalogidagi id. Shifokor ulushi xizmatga bog'lanadi — busiz
     *  har xizmatga o'z foizi ishlamaydi. Migratsiya 0021. */
    serviceId?: number | null;
}) {
    const qty = input.quantity ?? 1;
    const discount = input.discount ?? 0;
    const total = round(Math.max(0, input.unitPrice * qty - discount));
    if (total <= 0) return null;

    return prisma.visitCharge.create({
        data: {
            clinicId: input.clinicId,
            visitId: input.visitId || null,
            patientId: input.patientId || null,
            patientName: input.patientName,
            source: input.source,
            sourceId: input.sourceId || null,
            name: input.name,
            quantity: qty,
            unitPrice: input.unitPrice,
            discount,
            total,
            status: 'Unpaid',
            createdByName: input.createdByName || null,
            doctorId: input.doctorId || null,
            doctorName: input.doctorName || null,
            admissionId: input.admissionId || null,
            serviceId: input.serviceId ?? null,
        },
    });
}

/* «Puli olingan» chegarasi. Pul butun so'mda yuradi (`money.ts`), ya'ni
   yarim so'mdan kami — nol. Meros kasrli qiymat qatorni abadiy
   «to'langan» qilib qo'ymasin. */
const PAID_EPS = 0.5;

/** Bekor qilinmagan, lekin PULI OLINGAN qatorlar sharti (qisman ham). */
export const paidChargeWhere = (source: ChargeSource, sourceId: string) => ({
    source, sourceId, status: { not: 'Cancelled' }, paidAmount: { gte: PAID_EPS },
});

/**
 * Manba yozuvi o'chirilganda uning qatorini bekor qiladi.
 *
 * PULI OLINGAN qator bekor qilinmaydi — QISMAN to'langani ham. Ilgari shart
 * faqat `status: 'Unpaid'` edi, qisman to'langan qator esa ham 'Unpaid':
 * muolaja o'chirilganda u jimgina bekor bo'lardi va olingan pul hech
 * qayerda «qarz» ham, «qaytarish kerak» ham bo'lib ko'rinmasdi.
 *
 * `blocked` — puli olingani uchun qolib ketgan qatorlar soni. Chaqiruvchi
 * uni ko'rib 409 qaytaradi: avval kassada qaytarish rasmiylashtiriladi.
 */
export async function cancelChargesBySource(prisma: any, source: ChargeSource, sourceId: string) {
    const cancelled = await prisma.visitCharge.updateMany({
        where: { source, sourceId, status: 'Unpaid', paidAmount: { lt: PAID_EPS } },
        data: { status: 'Cancelled' },
    });
    const blocked = await prisma.visitCharge.count({ where: paidChargeWhere(source, sourceId) });
    return { count: cancelled.count, blocked };
}

/* ─── BUYURTMA TO‘LANDIMI ───────────────────────────────────

   Laborant ham, diagnost ham bir xil savolni beradi: «bu odam to‘laganmi?»
   Javob bitta joyda — hisob qatorida (`source` + `sourceId`). Alohida
   «isPaid» maydoni QO‘SHILMAYDI: u kassadagi haqiqatdan uzoqlashib
   ketardi.

   Ilgari bu hisob faqat laboratoriya ro‘yxatida, qo‘lda yozilgan edi;
   diagnostikada esa umuman yo‘q edi — UZI xulosasini to‘lovsiz ham
   yozib berish mumkin edi. */

export interface PayState { paid: boolean; due: number }

/** Bir nechta buyurtmaning to'lov holati — bitta so'rovda */
export async function payStateBySource(
    prisma: any, clinicId: string, source: ChargeSource, ids: string[],
): Promise<Map<string, PayState>> {
    const map = new Map<string, PayState>();
    if (ids.length === 0) return map;
    const rows = await prisma.visitCharge.findMany({
        where: { clinicId, source, sourceId: { in: ids }, status: { not: 'Cancelled' } },
        select: { sourceId: true, total: true, paidAmount: true, status: true },
    });
    for (const c of rows) {
        const key = String(c.sourceId);
        const prev = map.get(key) || { paid: true, due: 0 };
        const due = round((c.total || 0) - (c.paidAmount || 0));
        map.set(key, {
            paid: prev.paid && c.status === 'Paid',
            due: round(prev.due + Math.max(0, due)),
        });
    }
    return map;
}

/**
 * To'lanmagan qatorni topadi. Natija berishdan OLDIN chaqiriladi:
 * `null` — yo'l ochiq, aks holda 402 uchun tayyor ma'lumot.
 */
export async function unpaidGate(
    prisma: any, clinicId: string, source: ChargeSource, sourceId: string,
): Promise<{ due: number; chargeId: string } | null> {
    const unpaid = await prisma.visitCharge.findFirst({
        where: { clinicId, source, sourceId, status: 'Unpaid' },
        select: { id: true, total: true, paidAmount: true },
    });
    if (!unpaid) return null;
    return { due: round((unpaid.total || 0) - (unpaid.paidAmount || 0)), chargeId: unpaid.id };
}

/** Qabulning pul holati — ish stoli va kassa shuni ko'rsatadi */
export function summarize(charges: any[]) {
    const active = charges.filter(c => c.status !== 'Cancelled');
    const total = round(active.reduce((s, c) => s + c.total, 0));
    const paid = round(active.reduce((s, c) => s + (c.paidAmount || 0), 0));
    return { total, paid, due: round(total - paid), unpaidCount: active.filter(c => c.status !== 'Paid').length };
}


/* ─── Tranzaksiya ichidan HTTP javob ──────────────────────────────────────
   Interaktiv tranzaksiya ichida `return res.status(400).json(...)` qilib
   bo'lmaydi: callback dan qaytish tranzaksiyani BEKOR QILMAYDI, ya'ni javob
   yuborilgan bo'lsa ham yozuvlar commit bo'lib ketaveradi.

   Shuning uchun ichkaridagi har bir tekshiruv xato TASHLAYDI — bu rollback
   ning yagona to'g'ri usuli — `route()` esa uni kerakli HTTP kodiga
   o'giradi. */
export class HttpError extends Error {
    constructor(public status: number, message: string, public payload?: Record<string, any>) {
        super(message);
        this.name = 'HttpError';
    }
}

/* ─── Avans balansining YAGONA formulasi ──────────────────────────────────
   Balansga uch xil hodisa ta'sir qiladi:
     1. 'Avans' xizmati bilan kirim       → oshadi
     2. `type: 'Balance'` bilan to'lov    → kamayadi
     3. avansga QAYTARISH                 → oshadi

   Uchinchisi chekda ko'rinmaydi (uning turi 'Refund'), usuli esa
   `CashMovement.method` da saqlanadi — shuning uchun alohida o'qiladi.

   Bu funksiya IKKI joyda ishlatiladi: balanslarni qayta hisoblashda va
   yaxlitlik tekshiruvida. Yagona manba bo'lgani uchun ular ayri ketolmaydi —
   aynan shu ayrilik 7.7-B dagi xatoning sababi edi. */
export async function findBalanceMismatches(prisma: any, patientWhere: any) {
    const patients = await prisma.patient.findMany({
        where: patientWhere,
        select: { id: true, firstName: true, lastName: true, balance: true },
    });

    const diffs: {
        patientId: string; patientName: string;
        current: number; correct: number; diff: number;
    }[] = [];

    for (const patient of patients) {
        const [transactions, refunds] = await Promise.all([
            prisma.transaction.findMany({
                where: { patientId: patient.id, status: 'Paid' },
                select: { service: true, type: true, amount: true },
            }),
            /* Avansga qaytarish. `transactionId` shart: balansni FAQAT
               qaytarish oqimi oshiradi va u har doim chek bilan yoziladi.
               Qo'lda kiritilgan kassa harakati balansga tegmaydi. */
            prisma.cashMovement.findMany({
                where: {
                    patientId: patient.id, type: 'Refund', method: 'Balance',
                    transactionId: { not: null },
                },
                select: { amount: true },
            }),
        ]);

        let correct = 0;
        for (const t of transactions) {
            if (t.service === 'Avans') correct += t.amount;
            else if (t.type === 'Balance') correct -= t.amount;
        }
        for (const r of refunds) correct += r.amount;

        const current = patient.balance || 0;
        if (Math.abs(current - correct) > 0.001) {
            diffs.push({
                patientId: patient.id,
                patientName: `${patient.lastName} ${patient.firstName}`,
                current: Math.round(current),
                correct: Math.round(correct),
                diff: Math.round(correct - current),
            });
        }
    }
    return { checked: patients.length, diffs };
}

/** Kassa izi. Ilgari to'lov va qator bekor qilinishi jurnalga TUSHMASDI —
 *  bu kassa dasturidagi eng klassik teshik (GAP-ANALYSIS, A19). */
export async function writeAuditFor(prisma: any, input: {
    clinicId: string; date: string; action: string; entityType: string;
    entityId?: string | null; summary: string; byName?: string | null;
}) {
    try {
        const closure = await prisma.cashRegisterDay.findFirst({
            where: { clinicId: input.clinicId, date: input.date },
        });
        await prisma.cashAuditLog.create({
            data: {
                clinicId: input.clinicId, date: input.date,
                action: input.action, entityType: input.entityType,
                entityId: input.entityId || null, summary: input.summary,
                afterClose: !!closure, byName: input.byName || null, byRole: null,
            },
        });
    } catch (e: any) {
        console.error("Kassa izini yozib bo'lmadi:", e?.message || e);
    }
}

/* ═══ TO'LOVNING YADROSI ═════════════════════════════════════

   Bu funksiya OCHIQ TRANZAKSIYA ichida chaqiriladi (`tx` — uning
   mijozi). Ikki chaqiruvchisi bor:

     * `POST /api/payments` — kassadagi oddiy to'lov;
     * `POST /api/installments/:id/pay` — bo'lib to'lash jadvalidagi
       navbatdagi to'lov.

   Nima uchun umumiy. Bo'lib to'lash ilgari O'ZINING chekini yozardi va
   `ChargePayment` yaratmasdi — ya'ni shifokor ulushi bu puldan
   hisoblanmasdi. Nusxa ko'chirish bilan tuzatish vaqtinchalik bo'lardi:
   ikki nusxa birinchi o'zgarishdayoq ajraladi. */

/* Qatorlar to'plamining "barmoq izi": id, to'langan summa, jami va holat.
   To'lovni tayyorlash paytida o'qilgan holat bilan tranzaksiya ichida
   o'qilgan holatni solishtirish uchun — farq bo'lsa, boshqa kassir oradan
   o'tgan degani. */
export const chargeFingerprint = (rows: any[]): string =>
    rows.map((r) => `${r.id}:${round(r.paidAmount || 0)}:${round(r.total)}:${r.status}`)
        .sort().join('|');

export interface ChargePaymentInput {
    chargeIds: string[];
    /** Umumiy summa. Berilmasa — qatorlarning qolgan qarzi to'liq. */
    amount?: number | null;
    /** Bitta usul (eski shakl). `payments` berilsa e'tiborsiz. */
    method?: string | null;
    /** Qaysi qatorga qancha. Berilmasa — eng eski qatordan navbat bilan. */
    perCharge?: Record<string, number> | null;
    /** Bitta to'lovni bir necha usulga bo'lish (naqd + karta). */
    payments?: { method: string; amount: number; label?: string | null }[] | null;
    /** Bitta usulning aniq nomi («Humo terminal») — chekda */
    methodLabel?: string | null;
    receivedById?: string | null;
    receivedByName?: string | null;
    doctorId?: string | null;
    doctorName?: string | null;
    /** Tranzaksiyadan OLDIN o'qilgan holat izi. Mos kelmasa 409. */
    expectFingerprint?: string | null;
}

export async function applyChargePayment(tx: any, clinicId: string, input: ChargePaymentInput) {
    const { chargeIds, amount, method, receivedById, receivedByName,
            doctorId, doctorName, perCharge, payments, expectFingerprint } = input;

    const charges = await tx.visitCharge.findMany({
        where: { id: { in: chargeIds }, clinicId, status: 'Unpaid' },
        orderBy: { createdAt: 'asc' },
    });
    /* `expectFingerprint` berilmasa tekshirmaymiz: bo'lib to'lash yo'li
       qatorlarni tashqarida o'qimaydi va uning uchun bu shart yo'q. */
    if (charges.length === 0
        || (expectFingerprint != null && chargeFingerprint(charges) !== expectFingerprint)) {
        throw new HttpError(409,
            "Bu qatorlar oradan o'zgardi — boshqa kassir to'lov qabul qilgan bo'lishi mumkin. "
            + "Ro'yxatni yangilab, qaytadan urinib ko'ring.",
            { code: 'CHARGES_CHANGED' });
    }

    /* BITTA TO'LOV — BITTA BEMOR. Ilgari tanlangan qatorlar kimniki ekani
       tekshirilmasdi: chek BIRINCHI qatorning bemoriga yozilardi, avans ham
       o'shandan yechilardi, ikkinchi bemorning qatori esa uning puli bilan
       yopilib ketardi. Bemorsiz qator ismi bo'yicha guruhlanadi. */
    const owners = new Set(charges.map((c: any) => c.patientId || `noname:${c.patientName}`));
    if (owners.size > 1) {
        throw new HttpError(400,
            "Bitta to'lovda faqat bitta bemorning qatorlari bo'lishi mumkin",
            { code: 'MIXED_PATIENTS' });
    }

    const remainingOf = (c: any) => round(c.total - (c.paidAmount || 0));
    const due = round(charges.reduce((s: number, c: any) => s + remainingOf(c), 0));

    /* ─── Qatorlar bo'yicha taqsimot ─────────────────────────────────────
       `perCharge` berilgan bo'lsa — aynan shunday, aks holda navbat
       bo'yicha (eski xatti-harakat). */
    const plan = new Map<string, number>();
    if (perCharge && typeof perCharge === 'object') {
        for (const c of charges) {
            const want = round(Number(perCharge[c.id] ?? 0));
            if (!(want > 0)) continue;
            if (want > remainingOf(c) + 0.001) {
                throw new HttpError(400, `"${c.name}" uchun summa qarzdan ko'p (qarz: ${remainingOf(c)})`);
            }
            plan.set(c.id, want);
        }
        if (plan.size === 0) throw new HttpError(400, "Summa ko'rsatilmagan");
    }

    const received = plan.size > 0
        ? round(Array.from(plan.values()).reduce((a, b) => a + b, 0))
        : (amount != null ? round(Number(amount)) : due);

    if (received <= 0) throw new HttpError(400, "Summa noto'g'ri");
    if (received > due) throw new HttpError(400, `Summa qarzdan ko'p (qarz: ${due})`);

    if (plan.size === 0) {
        // Navbat bo'yicha: eng eski qatordan boshlab
        let left = received;
        for (const c of charges) {
            if (left <= 0) break;
            const pay = Math.min(left, remainingOf(c));
            if (pay > 0) plan.set(c.id, round(pay));
            left = round(left - pay);
        }
    }

    /* ─── To'lov usullari ────────────────────────────────────────────────
       `payments: [{ method, amount }]` berilsa — har usulga alohida chek.
       Berilmasa — bitta chek, bitta usul (eski xatti-harakat). */
    /* `label` — klinika sozlagan to'lov turining nomi («Humo terminal»), chekda
       turadi; hisob `method` (asosiy toifa) bo'yicha (0053, shared/paymentTypes.ts) */
    let methodSplit: { method: string; amount: number; label: string | null }[];
    if (Array.isArray(payments) && payments.length > 0) {
        methodSplit = payments.map((p: any) => ({
            method: String(p.method || 'Cash'),
            amount: round(Number(p.amount) || 0),
            label: cleanMethodLabel(p.label),
        })).filter((p) => p.amount > 0);
        const sum = round(methodSplit.reduce((s, p) => s + p.amount, 0));
        if (methodSplit.length === 0) throw new HttpError(400, "To'lov usuli ko'rsatilmagan");
        if (Math.abs(sum - received) > 0.01) {
            throw new HttpError(400, `Usullar yig'indisi (${sum}) umumiy summaga (${received}) teng emas`);
        }
    } else {
        methodSplit = [{ method: String(method || 'Cash'), amount: received, label: cleanMethodLabel(input.methodLabel) }];
    }

    /* Faqat ma'lum toifalar: kassa kitobi va solishtiruv noma'lum usulni sanamasdi */
    if (methodSplit.some((m) => !PAYMENT_METHOD_KEYS.includes(m.method))) {
        throw new HttpError(400, "To'lov usuli noto'g'ri");
    }
    const first = charges[0];
    const paidAt = new Date();

    /* AVANSDAN TO'LASH.
       `POST /api/transactions` avans hisobini yuritadi: 'Avans' xizmati
       balansni oshiradi, `type: 'Balance'` esa kamaytiradi. Lekin BU
       endpoint cheklarni to'g'ridan-to'g'ri yaratadi va o'sha mantiqni
       chetlab o'tardi — ya'ni avansdan to'lov balansni KAMAYTIRMASDI va
       bemor bir xil avansni cheksiz sarflay olardi. Reliz 3 dagi o'z
       xatoim.

       Tekshiruv to'lovdan OLDIN: yetmagan avansni yozib qo'yib, keyin
       minusga tushirish — eng yomon variant. */
    const balanceSpend = round(
        methodSplit.filter((m) => m.method === 'Balance')
            .reduce((sum, m) => sum + m.amount, 0),
    );
    if (balanceSpend > 0) {
        if (!first.patientId) {
            throw new HttpError(400, "Avansdan to'lash uchun bemor ko'rsatilishi kerak");
        }
        const patient = await tx.patient.findUnique({
            where: { id: first.patientId },
            select: { balance: true, clinicId: true },
        });
        if (!patient || patient.clinicId !== clinicId) {
            throw new HttpError(404, 'Bemor topilmadi');
        }
        const have = round(patient.balance || 0);
        if (balanceSpend > have + 0.001) {
            throw new HttpError(400,
                `Avans yetarli emas: hisobda ${Math.round(have)}, kerak ${Math.round(balanceSpend)}`);
        }
    }
    const chargeById = new Map(charges.map((c: any) => [c.id, c]));
    const serviceLabel = charges
        .filter((c: any) => plan.has(c.id))
        .map((c: any) => c.name).join(', ').slice(0, 200);

    /* KECH KIRITILGAN QABUL (9-band, `lateEntry.ts`): o'tgan kungi bemor
       bugun kiritilib, puli ham bugun olinsa — chek O'SHA kunga yoziladi.
       Qatorlar bitta qabulniki bo'lmasa yoki qabul odatdagi bo'lsa — bugun. */
    const paidRows = charges.filter((c: any) => plan.has(c.id));
    const paidVisitIds = [...new Set(paidRows.map((c: any) => c.visitId).filter(Boolean))];
    let receiptDate = paidVisitIds.length === 1 && paidRows.every((c: any) => c.visitId)
        ? lateEntryPayDate(await tx.visit.findMany({
            where: { id: paidVisitIds[0] as string, clinicId },
            select: { date: true, lateEnteredAt: true },
        }), nowDate())
        : nowDate();
    /* Qabul kunidan bugungacha birorta kassa kuni YOPILGAN bo'lsa — chek
       bugunga. Kutilayotgan naqd oxirgi yopilgan kundan KEYINgi cheklarni
       sanaydi (`computeExpectedCash`): undan oldingi sanaga yozilgan pul
       hech qaysi smenaning hisobiga tushmay, bugungi kassada «ortiqcha»
       bo'lib chiqardi. */
    if (receiptDate !== nowDate()) {
        const closedSince = await tx.cashRegisterDay.findFirst({
            where: { clinicId, date: { gte: receiptDate, lt: nowDate() }, isClosed: true },
            select: { id: true },
        });
        if (closedSince) receiptDate = nowDate();
    }

    /* SHIFOKOR — SO'ROVDA BO'LMASA QATORLARDAN (2026-11-22 audit). Kassa
       oynasi shifokorni yubormaydi, va chek «Belgilanmagan» bo'lib yozilardi:
       oylik kassa daftaridagi shifokor ustunlari va Excel bo'sh chiqardi.
       To'lanayotgan qatorlarning hammasi bitta shifokorniki bo'lsa — o'sha. */
    const paidDoctors = new Set(charges.filter((c: any) => plan.has(c.id) && c.doctorId).map((c: any) => c.doctorId));
    const inferredDoctorId = !doctorId && paidDoctors.size === 1 ? [...paidDoctors][0] as string : null;
    const inferredDoctorName = inferredDoctorId
        ? charges.find((c: any) => c.doctorId === inferredDoctorId)?.doctorName || null
        : null;

    /* Har usul uchun chek va uning ulushidagi ChargePayment qatorlari.
       Usul ulushi qatorlar bo'yicha proportsional taqsimlanadi — shunda
       kassa kitobidagi "naqd" va "karta" summalari to'g'ri chiqadi. */
    const createdTx: any[] = [];
    const paidPerCharge = new Map<string, number>();

    for (let mi = 0; mi < methodSplit.length; mi++) {
        const ms = methodSplit[mi];
        const receipt = await tx.transaction.create({
            data: {
                clinicId,
                patientId: first.patientId || null,
                patientName: first.patientName,
                visitId: first.visitId || null,
                date: receiptDate,
                amount: ms.amount,
                type: ms.method,
                methodLabel: ms.method === 'Balance' ? null : ms.label,
                service: serviceLabel,
                status: 'Paid',
                doctorId: doctorId || inferredDoctorId || null,
                doctorName: doctorName || inferredDoctorName || null,
                receivedById: receivedById || null,
                receivedByName: receivedByName || null,
            },
        });
        createdTx.push(receipt);

        /* ── USUL ULUSHINI QATORLARGA TAQSIMLASH ────────────────────────
           Ilgari har qism alohida yaxlitlanardi: `round(chargeAmount * share)`.
           Butun so'mga o'tgach bu qismlar yig'indisini chekka teng
           qilmasdi — 100 000 ni uchga bo'lsak 33 333 × 3 = 99 999 va bitta
           so'm yo'qolardi. Yaxlitlik tekshiruvi (7.5) buni darhol
           "buzilish" deb ko'rsatardi.

           Ikki qavatli kafolat:
             - qatorlar bo'yicha: `splitProportionally` (eng katta qoldiq)
               yig'indini AYNAN `ms.amount` ga tenglashtiradi;
             - usullar bo'yicha: OXIRGI usul qolgan summani oladi, ya'ni
               har qator bo'yicha jami aynan `plan[chargeId]` bo'ladi. */
        const entries = Array.from(plan.entries());
        const isLastMethod = mi === methodSplit.length - 1;

        const parts = isLastMethod
            ? entries.map(([chargeId, chargeAmount]) =>
                som(chargeAmount - (paidPerCharge.get(chargeId) || 0)))
            : splitProportionally(ms.amount, entries.map(([, amt]) => amt));

        for (let i = 0; i < entries.length; i++) {
            const [chargeId] = entries[i];
            const part = parts[i];
            if (part <= 0) continue;
            await tx.chargePayment.create({
                data: {
                    clinicId, chargeId, transactionId: receipt.id,
                    amount: part, kind: 'Payment',
                    createdByName: receivedByName || null,
                },
            });
            paidPerCharge.set(chargeId, som((paidPerCharge.get(chargeId) || 0) + part));
        }
    }

    // Qator holatini yangilaymiz. `paidAmount` — kesh, haqiqiy manba
    // ChargePayment qatorlari.
    const lastTxId = createdTx[createdTx.length - 1]?.id || null;
    const updated: any[] = [];
    for (const [chargeId, part] of paidPerCharge.entries()) {
        const c: any = chargeById.get(chargeId);
        const newPaid = round((c.paidAmount || 0) + part);
        const fully = newPaid >= c.total - 0.001;
        updated.push(await tx.visitCharge.update({
            where: { id: chargeId },
            data: {
                paidAmount: newPaid,
                status: fully ? 'Paid' : 'Unpaid',
                ...(fully ? { paidAt, transactionId: lastTxId } : {}),
            },
        }));
    }

    /* Avans sarflandi — hisobdan yechamiz. To'lov muvaffaqiyatli
       bo'lgandan KEYIN: qatorlar yangilanmasa avans ham sarflanmasligi
       kerak. */
    if (balanceSpend > 0 && first.patientId) {
        await tx.patient.update({
            where: { id: first.patientId },
            data: { balance: { decrement: balanceSpend } },
        });
    }

    return {
        payload: {
            transaction: createdTx[0],
            transactions: createdTx,
            charges: updated,
            received,
            due: round(due - received),
        },
        audit: {
            patientId: first.patientId || null,
            patientName: first.patientName,
            received,
            methods: methodSplit.map((m) => `${m.method} ${Math.round(m.amount)}`).join(' + '),
            chargeIds: updated.map((c: any) => c.id).join(','),
            rows: updated.length,
            /* Chek sanasi — kech kiritilgan qabulda o'tgan kun */
            date: receiptDate,
        },
    };
}

/* ═══ AVANSNING YADROSI ══════════════════════════════════════

   Chek va balans BITTA tranzaksiyada. Ikki chaqiruvchisi bor:

     * `POST /api/payments/advance` — kassadagi avans;
     * Telegram bot — bron uchun kartaga to'langan oldindan to'lov,
       admin tasdiqlaganda.

   Bot ilgari PULNI UMUMAN YOZMASDI: qabul «tasdiqlandi» bo'lardi,
   bemor kartaga pul yuborgan bo'lardi, klinikaning hisobida esa
   hech narsa qolmasdi. */

export async function applyAdvance(tx: any, clinicId: string, input: {
    patientId: string;
    amount: number;
    method?: string | null;
    receivedByName?: string | null;
}) {
    const sum = round(input.amount);
    if (!(sum > 0)) throw new HttpError(400, "Summa noto'g'ri");

    /* Avansni avansdan to'ldirib bo'lmaydi — bu o'z-o'ziga pul
       ko'chirish bo'lardi va balans ikki marta oshardi. */
    const payMethod = String(input.method || 'Cash');
    if (payMethod === 'Balance') {
        throw new HttpError(400, "Avansni avans hisobidan to'ldirib bo'lmaydi");
    }

    const patient = await tx.patient.findUnique({
        where: { id: String(input.patientId) },
        select: { id: true, clinicId: true, firstName: true, lastName: true, balance: true },
    });
    if (!patient || patient.clinicId !== clinicId) {
        throw new HttpError(404, 'Bemor topilmadi');
    }

    const patientName = `${patient.lastName || ''} ${patient.firstName || ''}`.trim();
    const receipt = await tx.transaction.create({
        data: {
            clinicId,
            patientId: patient.id,
            patientName,
            date: nowDate(),
            amount: sum,
            type: payMethod,
            /* 'Avans' — balans formulasining kaliti (`advanceFromRows`).
               Matn o'zgarsa balans hisobi buziladi. */
            service: 'Avans',
            status: 'Paid',
            receivedByName: input.receivedByName || null,
        },
    });

    const updated = await tx.patient.update({
        where: { id: patient.id },
        data: { balance: { increment: sum } },
        select: { id: true, balance: true },
    });

    return { receipt, patientName, balance: updated.balance };
}

export function registerBillingRoutes(app: express.Express, deps: Deps) {
    const { prisma, authenticateToken: auth, getScopedClinicId } = deps;

    const route = (
        method: 'get' | 'post' | 'put' | 'delete',
        path: string,
        handler: (req: any, res: any, clinicId: string) => Promise<any>,
    ) => {
        (app as any)[method](path, auth, async (req: any, res: any) => {
            try {
                const clinicId = getScopedClinicId(req);
                if (!clinicId) return res.status(400).json({ error: 'clinicId aniqlanmadi' });
                await handler(req, res, clinicId);
            } catch (e: any) {
                // Tranzaksiya ichidan tashlangan tekshiruv xatosi — 500 emas
                if (e instanceof HttpError) {
                    return res.status(e.status).json({ error: e.message, ...(e.payload || {}) });
                }
                console.error(`[${method.toUpperCase()} ${path}]`, e.message);
                res.status(500).json({ error: e.message || 'Server xatoligi' });
            }
        });
    };

    const writeAudit = (input: any) => writeAuditFor(prisma, input);

    // ═══ HISOB QATORLARI ═════════════════════════════════════════════════════

    /** Kassa ekrani shu ro'yxatni ko'rsatadi */
    route('get', '/api/charges', async (req, res, clinicId) => {
        const { status, patientId, visitId, date } = req.query;
        const charges = await prisma.visitCharge.findMany({
            where: {
                clinicId,
                ...(status ? { status: String(status) } : { status: { not: 'Cancelled' } }),
                ...(patientId ? { patientId: String(patientId) } : {}),
                ...(visitId ? { visitId: String(visitId) } : {}),
                ...(date ? { visit: { date: String(date) } } : {}),
            },
            include: { visit: { select: { id: true, date: true, queueNumber: true, departmentId: true } } },
            orderBy: { createdAt: 'desc' },
            /* To'lanmaganlar CHEKLANMAYDI (2026-11-22 audit): ilgari 500 ta edi va
               koyka qatorlari ko'p bo'lsa eng eski qarzlar kassadan ham, bemorning
               to'lov oynasidan ham yo'qolardi — bemor kamroq qarzdor ko'rinardi.
               Qolgan so'rovlar (hammasi) — avvalgidek 500 bilan. */
            ...(String(status) === 'Unpaid' ? {} : { take: 500 }),
        });
        res.json(charges);
    });

    /**
     * Bemor bo'yicha guruhlangan qarz.
     *
     * `now=1` — FAQAT hozir klinikada bo'lgan bemorlar: bugun ochilgan va
     * yopilmagan qabuli borlar. Nima uchun kerak: kassir oynasida bemor
     * turadi, ro'yxatda esa butun klinikaning qarzi — o'tgan oyning
     * qarzdorlari ham (GAP-ANALYSIS, 1-sahna, 2-band). Kassir odamni
     * umumiy ro'yxatdan izlashi kerak edi.
     *
     * Sukut bo'yicha xatti-harakat O'ZGARMAYDI: parametr berilmasa
     * ilgarigidek butun qarz qaytadi.
     */
    route('get', '/api/charges/pending', async (req, res, clinicId) => {
        const onlyNow = req.query.now === '1' || req.query.now === 'true';

        const charges = await prisma.visitCharge.findMany({
            where: { clinicId, status: 'Unpaid' },
            include: {
                visit: {
                    select: {
                        id: true, date: true, queueNumber: true, status: true,
                        departmentId: true, doctorName: true,
                    },
                },
            },
            orderBy: { createdAt: 'asc' },
        });

        /* "Hozir klinikada" — bugungi va yopilmagan qabul. `AwaitingResults`
           ham kiradi: bemor tahlilga ketgan, lekin ketmagan — u qaytib
           keladi va kassaga o'sha yerda o'tadi. */
        const today = nowDate();
        const isHere = (c: any) => !!c.visit
            && c.visit.date === today
            && !['Completed', 'Cancelled'].includes(String(c.visit.status));

        /* "To'lov kutmoqda" — QABUL YOPILGAN, LEKIN PUL OLINMAGAN.

           Ilgari bunday bemor `now=1` ro'yxatidan DARHOL tushib qolardi:
           shifokor «Yakunlash» ni bosishi bilan u kassaning ekranidan
           yo'qolib, butun klinikaning qarzdorlari orasiga tushardi — o'tgan
           yilgilar bilan bir qatorga. Kassir esa hech qanday signal
           olmasdi va odam shunchaki chiqib ketardi.

           Aslida bu eng oson qaytariladigan pul: bemor hali binoda,
           kassaning oldidan o'tadi. Shuning uchun u kun oxirigacha
           ro'yxatda qoladi, faqat alohida guruhda. */
        const isWaiting = (c: any) => !!c.visit
            && c.visit.date === today
            && String(c.visit.status) === 'Completed';

        const rows = onlyNow ? charges.filter((c: any) => isHere(c) || isWaiting(c)) : charges;

        // Bemor bo'yicha yig'amiz — kassir "kim qancha qarz" ni bir qarashda ko'rsin
        const byPatient = new Map<string, any>();
        for (const c of rows) {
            const key = c.patientId || `noname:${c.patientName}`;
            if (!byPatient.has(key)) {
                byPatient.set(key, {
                    patientId: c.patientId, patientName: c.patientName,
                    due: 0, items: [] as any[],
                    // Kassir uchun: navbat raqami va bo'lim — bemorni tanish uchun
                    here: false, waiting: false, queueNumber: null as number | null,
                    department: null as string | null, visitId: null as string | null,
                });
            }
            const g = byPatient.get(key);
            g.due = round(g.due + (c.total - (c.paidAmount || 0)));
            g.items.push(c);
            if (isHere(c) || isWaiting(c)) {
                if (isHere(c)) g.here = true; else g.waiting = true;
                g.queueNumber = g.queueNumber ?? c.visit.queueNumber;
                g.visitId = g.visitId || c.visit.id;
                g.department = g.department || c.visit.departmentId;
            }
        }

        /* `state` — EKRAN UCHUN BITTA SO'Z.

           Interfeys `here` va `waiting` bayroqlarini o'zi birlashtirishi
           mumkin edi, lekin u holda qoida ikki joyda yozilardi (kassa va
           «Bugun»), va uchinchi ekran qo'shilganda uchinchi nusxa paydo
           bo'lardi. Bemor ikkala holatda ham bo'lishi mumkin (ikkita
           qabul), shunda ustunlik ochiq qabulda: u hali shu yerda. */
        const withState = Array.from(byPatient.values()).map(g => ({
            ...g,
            state: g.here ? 'here' : g.waiting ? 'waiting' : 'old',
        }));

        /* Tartib: HOZIR turganlar tepada, keyin to'lov kutayotganlar, keyin
           qolgani — har guruh ichida summa bo'yicha. Kassir ro'yxatning
           boshiga qaraydi va o'sha yerda oynadagi odamni ko'radi. */
        const rank = (g: any) => (g.state === 'here' ? 0 : g.state === 'waiting' ? 1 : 2);
        res.json(withState.sort((a, b) => {
            if (rank(a) !== rank(b)) return rank(a) - rank(b);
            return b.due - a.due;
        }));
    });

    route('get', '/api/visits/:id/charges', async (req, res, clinicId) => {
        const visit = await prisma.visit.findUnique({ where: { id: req.params.id } });
        if (!visit || visit.clinicId !== clinicId) return res.status(404).json({ error: 'Qabul topilmadi' });
        const charges = await prisma.visitCharge.findMany({
            where: { visitId: req.params.id },
            orderBy: { createdAt: 'asc' },
        });
        res.json({ charges, summary: summarize(charges) });
    });

    /** Qo'lda qator qo'shish — ro'yxatda yo'q xizmat uchun */
    route('post', '/api/charges', async (req, res, clinicId) => {
        /* ROL. Ilgari tekshiruv YO'Q edi: hisob qatorini istalgan kirgan
           foydalanuvchi qo'sha olardi — laborant ham, hamshira ham, ya'ni
           bemor hisobiga pul yozish huquqi hammada edi. Hamshiraning
           qatorlari `POST /medication-orders/:id/administer` orqali
           SERVER o'zi yaratadi, qo'lda kiritish kerak emas. */
        const user = (req as any).user;
        if (!actsAs(req, 'DOCTOR', 'RECEPTIONIST', 'CLINIC_ADMIN')) {
            return res.status(403).json({ error: "Ruxsat yo'q" });
        }

        const { visitId, patientId, patientName, name, unitPrice, quantity, discount, source, serviceId } = req.body;
        if (!name || !unitPrice) return res.status(400).json({ error: 'Nom va narx majburiy' });
        const lim = discountWithinLimit(req, Number(unitPrice) * (Number(quantity) || 1), Number(discount) || 0);
        if (!lim.ok) return res.status(403).json(discountDenied(lim.max));

        if (visitId) {
            const visit = await prisma.visit.findUnique({ where: { id: visitId } });
            if (!visit || visit.clinicId !== clinicId) return res.status(403).json({ error: "Ruxsat yo'q" });
        }
        /* Bemor havolasi ham tekshiriladi. Ilgari yo'q bemor id si kelganda
           tashqi kalit buzilib 500 qaytardi — sabab ko'rinmas edi. */
        if (patientId) {
            const patient = await prisma.patient.findUnique({ where: { id: String(patientId) } });
            if (!patient || patient.clinicId !== clinicId) {
                return res.status(404).json({ error: 'Bemor topilmadi' });
            }
        }
        const charge = await createCharge(prisma, {
            clinicId, visitId, patientId,
            patientName: patientName || '',
            source: (source as ChargeSource) || 'Other',
            name, unitPrice: Number(unitPrice),
            quantity: Number(quantity) || 1,
            discount: Number(discount) || 0,
            serviceId: serviceId != null && serviceId !== '' ? Number(serviceId) : null,
        });
        res.json(charge);
    });

    route('delete', '/api/charges/:id', async (req, res, clinicId) => {
        const charge = await prisma.visitCharge.findUnique({ where: { id: req.params.id } });
        if (!charge || charge.clinicId !== clinicId) return res.status(403).json({ error: "Ruxsat yo'q" });
        if (charge.status === 'Paid') {
            return res.status(409).json({ error: "To'langan qatorni o'chirib bo'lmaydi" });
        }
        /* QISMAN TO'LANGAN qator ham o'chirilmaydi: uning holati 'Unpaid',
           lekin pul olingan. Bekor qilinsa u pul qarzdan ham, qaytarishdan
           ham tushib qolardi. */
        if (charge.status !== 'Cancelled' && (charge.paidAmount || 0) >= PAID_EPS) {
            return res.status(409).json({
                error: `Qatorga ${Math.round(charge.paidAmount)} so'm to'langan — avval kassada qaytarishni rasmiylashtiring`,
                code: 'CHARGE_HAS_PAYMENT',
            });
        }

        /* Shartli yangilash: o'qish bilan yozish orasida kassir qatorni to'lab
           qo'ygan bo'lishi mumkin — u holda `status` 'Paid' yoki `paidAmount`
           noldan katta va `updateMany` hech narsani o'zgartirmaydi.

           Bekor qilingan qator ATAYLAB yana bekor qilinaveradi va javob
           muvaffaqiyatli bo'ladi. Ikki marta bosish yoki eskirgan ro'yxatdan
           o'chirish xato ko'rsatmasligi kerak — bu hozirgi xatti-harakat. */
        const cancelled = await prisma.visitCharge.updateMany({
            where: {
                id: req.params.id, clinicId,
                OR: [
                    { status: 'Cancelled' },
                    { status: 'Unpaid', paidAmount: { lt: PAID_EPS } },
                ],
            },
            data: { status: 'Cancelled' },
        });
        if (cancelled.count === 0) {
            return res.status(409).json({
                error: "Qator oradan to'landi — o'chirib bo'lmaydi. Ro'yxatni yangilang.",
                code: 'CHARGE_CHANGED',
            });
        }

        /* Ilgari bekor qilish jurnalga TUSHMASDI: to'lanmagan xizmatni jimgina
           yo'q qilish mumkin edi va hech qanday iz qolmasdi (A19). */
        await writeAudit({
            clinicId, date: nowDate(), action: 'Cancel', entityType: 'VisitCharge',
            entityId: charge.id,
            summary: `${charge.patientName}, ${charge.name} — ${Math.round(charge.total)} bekor qilindi`,
            byName: (req as any).user?.name || null,
        });

        res.json({ success: true });
    });

    // ═══ TO'LOV ══════════════════════════════════════════════════════════════

    /**
     * Tanlangan qatorlarni to'laydi.
     *
     * O'ZGARISHLAR (reliz 3):
     *
     * 1. Har bir qatorga qancha ketgani `ChargePayment` ga yoziladi. Ilgari
     *    faqat yig'indi (`paidAmount`) saqlanardi va "bu chekdan bu qatorga
     *    qancha tushdi" degan savolga javob yo'q edi.
     *
     * 2. `perCharge` — qaysi qatorga QANCHA to'lashni mijoz aniq ko'rsata oladi.
     *    Ilgari summa faqat qator YOSHI bo'yicha taqsimlanardi, ya'ni "faqat
     *    UZI uchun to'layman" degan bemor konsultatsiyani to'lab qo'yardi.
     *
     * 3. `payments` — bitta chekni bir necha usulga bo'lish (naqd + karta).
     *    Har usul uchun alohida `Transaction` yoziladi, chunki kassa kitobi
     *    usullar bo'yicha yig'adi.
     *
     * Uchtasi ham IXTIYORIY: eski shakldagi so'rov ilgarigidek ishlaydi.
     */
    route('post', '/api/payments', async (req, res, clinicId) => {
        const { chargeIds, amount, method, receivedById, receivedByName,
                doctorId, doctorName, perCharge, payments, methodLabel } = req.body;
        if (!Array.isArray(chargeIds) || chargeIds.length === 0) {
            return res.status(400).json({ error: 'Kamida bitta qator tanlanishi kerak' });
        }

        /* ─── NIMA UCHUN QATORLAR IKKI MARTA O'QILADI ────────────────────────

           BIRINCHI o'qish (shu yerda) — faqat O'ZGARISH ANIQLASH uchun.
           IKKINCHI o'qish tranzaksiya ichida bo'ladi va hamma hisob-kitob
           AYNAN o'sha yangi ma'lumotdan quriladi.

           Nima uchun shunday. Ilgari hamma narsa tranzaksiyadan tashqarida
           o'qilib, keyin alohida-alohida yozilardi. Ikki kassir bitta qatorni
           bir vaqtda to'lasa, ikkalasi ham o'tib ketardi.

           Lekin "tranzaksiya ichida qayta o'qish" ning O'ZI yetarli emas va
           yangi xato tug'diradi: to'lov summasi (`received`, `methodSplit`)
           tashqi o'qishga tayanadi, ichki o'qish esa qatorni topmasligi
           mumkin (boshqa kassir to'lab bo'lgan). U holda chek YARATILADI,
           `ChargePayment` esa yaratilmaydi — kassada UYDIRMA chek paydo
           bo'ladi. Hozirgi kodda bunday holat yo'q, ya'ni sodda tuzatish
           ahvolni yomonlashtirardi.

           Shuning uchun: holat o'zgargan bo'lsa umuman to'lamaymiz —
           409 qaytaramiz va kassir ro'yxatni yangilaydi. Bu to'g'ri javob,
           chunki kassir bemordan olgan summa eski qarzga hisoblangan edi. */
        const before = await prisma.visitCharge.findMany({
            where: { id: { in: chargeIds }, clinicId, status: 'Unpaid' },
            select: { id: true, paidAmount: true, total: true, status: true },
        });
        if (before.length === 0) return res.status(400).json({ error: "To'lanmagan qator topilmadi" });
        const beforeFp = chargeFingerprint(before);

        const outcome = await prisma.$transaction(
            (tx: any) => applyChargePayment(tx, clinicId, {
                chargeIds, amount, method, methodLabel, perCharge, payments,
                /* «Kim oldi» — SERVER hal qiladi (2026-11-28): to'lovni tuzatishda
                   «o'z cheki» shu bo'yicha tekshiriladi, mijozdan kelgani ishonchsiz */
                receivedById: serverActorId(req) ?? receivedById ?? null, receivedByName, doctorId, doctorName,
                expectFingerprint: beforeFp,
            }),
            /* Tranzaksiya CHEGARASI. `timeout` — Prisma o'z taymeri;
               15 s klinika uchun juda ko'p, lekin sekin diskda ham yetadi. */
            { timeout: 15000, maxWait: 10000 },
        );

        /* Kassa izi — tranzaksiyadan TASHQARIDA va commit dan KEYIN.
           Ikki sabab: (1) jurnal yozuvi to'lovni to'xtatmasligi kerak —
           `writeAuditFor` xatoni o'zi yutadi; (2) tranzaksiya ichida bo'lsa
           rollback jurnalni ham o'chirib yuborardi, holbuki bekor bo'lgan
           urinish ham iz qoldirishi mumkin edi. Bu yerda esa jurnal faqat
           HAQIQATAN bo'lgan to'lov uchun yoziladi. */
        const a = outcome.audit;
        await writeAudit({
            clinicId, date: a.date || nowDate(), action: 'Payment', entityType: 'VisitCharge',
            entityId: a.chargeIds,
            summary: `${a.patientName}: ${Math.round(a.received)} (${a.methods}), ${a.rows} qator`,
            byName: receivedByName || null,
        });

        emitEvent(clinicId, 'charge.paid', { patientId: outcome.audit.patientId || null });
        res.json(outcome.payload);
    });

    /* ═══ AVANS TO'LDIRISH ════════════════════════════════════════════════

       Bemor oldindan pul qoldiradi. Bu XIZMAT UCHUN TO'LOV EMAS: hisob
       qatori yo'q, shifokor ulushi ham yo'q — pul shunchaki bemor hisobida
       turadi va keyin qatorlarni to'lashda `method: 'Balance'` bilan
       sarflanadi.

       NIMA UCHUN ALOHIDA ENDPOINT. Ilgari avans `POST /api/transactions`
       orqali yozilardi va u yerda balans O'ZGARISHI chek yaratilgandan
       KEYIN, alohida so'rov bilan bajarilardi:

           await prisma.patient.update(...).catch(err => console.error(...))

       Ya'ni balansni yangilash yiqilsa, chek qolib ketardi va pul BEMOR
       HISOBIGA TUSHMASDI — kassada bor, bemorda yo'q. Xato faqat jurnalga
       yozilardi. Bu yerda ikkalasi bitta tranzaksiyada: yo ikkisi ham, yo
       hech biri.

       Ikkinchi sabab: `POST /api/transactions` istalgan shakldagi chek
       yozadigan umumiy yo'l edi va uni interfeysdan chaqirish har xil
       joyda har xil natija berardi. Endi u faqat shu maqsad uchun. */
    route('post', '/api/payments/advance', async (req, res, clinicId) => {
        const { patientId, amount, method, receivedByName, note } = req.body || {};
        if (!patientId) return res.status(400).json({ error: "Bemor ko'rsatilishi kerak" });

        const sum = round(Number(amount));
        if (!(sum > 0)) return res.status(400).json({ error: "Summa noto'g'ri" });

        /* Avansni avansdan to'ldirib bo'lmaydi — bu o'z-o'ziga pul
           ko'chirish bo'lardi va balans ikki marta oshardi. */
        const payMethod = String(method || 'Cash');
        if (payMethod === 'Balance') {
            return res.status(400).json({ error: "Avansni avans hisobidan to'ldirib bo'lmaydi" });
        }

        const outcome = await prisma.$transaction(
            (tx: any) => applyAdvance(tx, clinicId, {
                patientId: String(patientId), amount: sum,
                method: payMethod, receivedByName,
            }),
            { timeout: 15000, maxWait: 10000 },
        );

        await writeAudit({
            clinicId, date: nowDate(), action: 'Advance', entityType: 'Transaction',
            entityId: outcome.receipt.id,
            summary: `${outcome.patientName}: avans +${Math.round(sum)} (${payMethod})`
                + (note ? ` — ${String(note).slice(0, 80)}` : ''),
            byName: receivedByName || null,
        });

        emitEvent(clinicId, 'charge.paid', { patientId: String(patientId) });
        res.json({ transaction: outcome.receipt, balance: outcome.balance });
    });

    /**
     * Qator bo'yicha QAYTARISH.
     *
     * Ilgari qaytarish faqat `CashMovement` orqali yozilardi — shunchaki summa,
     * hech qanday qatorga bog'lanmagan. Natijada qator `Paid` bo'lib qolardi,
     * garchi pul qaytarilgan bo'lsa ham.
     *
     * Rol: FAQAT CLINIC_ADMIN. Chegirmadan farqi printsipial — chegirma
     * to'lovdan OLDIN hisobni kamaytiradi, qaytarish esa yashikdan naqd
     * chiqaradi. Bu klassik suiiste'mol nuqtasi.
     */
    route('post', '/api/charges/:id/refund', async (req, res, clinicId) => {
        const user = (req as any).user;
        if (!actsAs(req, 'CLINIC_ADMIN')) {
            return res.status(403).json({ error: "Ruxsat yo'q — pulni qaytarishga ruxsatingiz yo'q" });
        }

        const { amount, method, reason } = req.body;

        /* Beshta yozuv (chek, ChargePayment, balans, qator, kassa harakati) —
           BITTA tranzaksiyada. Qator ham tranzaksiya ICHIDA o'qiladi: aks
           holda `paidAmount` eskirgan bo'lib, bir vaqtda ikki marta qaytarish
           to'langanidan ko'p pul chiqarishi mumkin edi. */
        const outcome = await prisma.$transaction(async (dbtx: any) => {

        const charge = await dbtx.visitCharge.findUnique({ where: { id: req.params.id } });
        if (!charge || charge.clinicId !== clinicId) throw new HttpError(404, 'Qator topilmadi');

        const paid = round(charge.paidAmount || 0);
        const back = amount != null ? round(Number(amount)) : paid;
        if (!(back > 0)) throw new HttpError(400, "Summa noto'g'ri");
        if (back > paid) throw new HttpError(400, `To'langan summadan ko'p (to'langan: ${paid})`);

        // Qaytarish ham chek: kassa kitobi pul harakatini ko'rishi kerak
        const tx = await dbtx.transaction.create({
            data: {
                clinicId,
                patientId: charge.patientId || null,
                patientName: charge.patientName,
                visitId: charge.visitId || null,
                date: nowDate(),
                amount: back,
                /* Usul 'Refund' — bu chek TUSHUM emas. Yashikdan chiqishni
                   pastdagi `CashMovement` bajaradi (u haqiqiy usulni saqlaydi).
                   Ilgari bu yerda 'Cash' turardi va qaytarish bir vaqtda
                   tushum ham, chiqim ham bo'lib, natijada kassa hisobida
                   qaytarilgan pul "yo'qolmasdi". */
                type: 'Refund',
                service: `Qaytarish: ${charge.name}`.slice(0, 200),
                status: 'Paid',
                receivedByName: user?.name || null,
            },
        });

        await dbtx.chargePayment.create({
            data: {
                clinicId, chargeId: charge.id, transactionId: tx.id,
                amount: -back, kind: 'Refund',
                createdByName: user?.name || null,
            },
        });

        /* Avansga QAYTARISH. Usul 'Balance' bo'lsa pul yashikdan chiqmaydi —
           bemorning hisobiga qaytadi va keyingi xizmatga ishlatiladi.
           Buni yozmasa, qaytarish "hech qayerga" ketardi. */
        if (String(method) === 'Balance' && charge.patientId) {
            await dbtx.patient.update({
                where: { id: charge.patientId },
                data: { balance: { increment: back } },
            });
        }

        const newPaid = round(paid - back);
        const updated = await dbtx.visitCharge.update({
            where: { id: charge.id },
            data: {
                paidAmount: newPaid,
                /* To'liq qaytarilsa qator yana to'lanmagan holatga qaytadi.
                   BEKOR QILINGAN qator esa bekorligicha qoladi: ilgari u shu
                   yerda 'Unpaid' ga aylanib, o'chirilgan muolaja kassaning
                   «to'lanmagan» ro'yxatida qayta tirilardi. Meros holatdagi
                   (bekor qilingan, lekin puli olingan) qatorning pulini
                   qaytarish esa mumkin bo'lib qoladi. */
                status: charge.status === 'Cancelled' ? 'Cancelled'
                    : newPaid >= charge.total - 0.001 ? 'Paid' : 'Unpaid',
                ...(newPaid <= 0.001 ? { paidAt: null } : {}),
            },
        });

        // Kassa harakati: inkassatsiya/qaytarish xarajat EMAS, alohida hisob
        const movement = await dbtx.cashMovement.create({
            data: {
                clinicId, date: nowDate(), type: 'Refund',
                amount: back, method: String(method || 'Cash'),
                note: reason ? String(reason).slice(0, 300) : `Qaytarish: ${charge.name}`,
                patientId: charge.patientId || null,
                transactionId: tx.id,
                createdByName: user?.name || null,
            },
        });

        return {
            payload: { charge: updated, transaction: tx, movement },
            audit: { patientName: charge.patientName, back, name: charge.name, id: charge.id },
        };

        }, { timeout: 15000, maxWait: 10000 });

        // Jurnal — commit dan keyin, to'lovdagi bilan bir xil sabab bo'yicha
        const a = outcome.audit;
        await writeAudit({
            clinicId, date: nowDate(), action: 'Refund', entityType: 'VisitCharge',
            entityId: a.id,
            summary: `${a.patientName}: ${Math.round(a.back)} qaytarildi (${a.name})${reason ? ' — ' + reason : ''}`,
            byName: user?.name || null,
        });

        emitEvent(clinicId, 'charge.changed', { reason: 'refund' });
        res.json(outcome.payload);
    });

    /**
     * Qatorga chegirma.
     *
     * Rol: CLINIC_ADMIN va RECEPTIONIST (В18 qarori). Registrator kassada
     * o'tiradi va chegirma oddiy kassa amali; har nafaqaxo'r uchun adminni
     * chaqirish kerak bo'lsa, chegirma tizimdan TASHQARIDA beriladi.
     *
     * To'langan qatorga chegirma berilmaydi: pul allaqachon olingan, buni
     * faqat qaytarish bilan yechish mumkin.
     */
    route('put', '/api/charges/:id/discount', async (req, res, clinicId) => {
        const user = (req as any).user;
        if (!actsAs(req, 'CLINIC_ADMIN')) {
            return res.status(403).json({ error: "Ruxsat yo'q" });
        }

        const charge = await prisma.visitCharge.findUnique({ where: { id: req.params.id } });
        if (!charge || charge.clinicId !== clinicId) return res.status(404).json({ error: 'Qator topilmadi' });
        if (charge.status === 'Paid') {
            return res.status(409).json({ error: "To'langan qatorga chegirma berilmaydi" });
        }
        if (charge.status === 'Cancelled') {
            return res.status(409).json({ error: 'Bekor qilingan qator' });
        }

        const discount = round(Number(req.body?.discount) || 0);
        if (discount < 0) return res.status(400).json({ error: "Chegirma noto'g'ri" });

        const gross = round(charge.unitPrice * (charge.quantity || 1));
        if (discount > gross) {
            return res.status(400).json({ error: `Chegirma narxdan ko'p (narx: ${gross})` });
        }
        /* Ruxsatlardagi chegirma chegarasi (masalan, 10% gacha) */
        const lim = discountWithinLimit(req, gross, discount);
        if (!lim.ok) return res.status(403).json(discountDenied(lim.max));
        const newTotal = round(gross - discount);
        if (newTotal < round(charge.paidAmount || 0)) {
            return res.status(400).json({ error: "Chegirmadan keyingi summa to'langandan kam bo'lib qoladi" });
        }

        /* Shartli yangilash: chegirma `paidAmount` ga qarab hisoblangan
           (yuqoridagi "to'langandan kam bo'lib qoladi" tekshiruvi). O'qish
           bilan yozish orasida qisman to'lov o'tsa, o'sha tekshiruv eskirgan
           bo'lib qoladi — shuning uchun yozuv aynan o'sha holatga shartlanadi. */
        const changed = await prisma.visitCharge.updateMany({
            where: { id: charge.id, clinicId, status: charge.status, paidAmount: charge.paidAmount },
            data: {
                discount, total: newTotal,
                status: newTotal <= round(charge.paidAmount || 0) + 0.001 ? 'Paid' : 'Unpaid',
            },
        });
        if (changed.count === 0) {
            return res.status(409).json({
                error: "Qator oradan o'zgardi (to'lov qabul qilingan bo'lishi mumkin). "
                    + 'Ro\'yxatni yangilab, chegirmani qaytadan bering.',
                code: 'CHARGE_CHANGED',
            });
        }
        const updated = await prisma.visitCharge.findUnique({ where: { id: charge.id } });

        await writeAudit({
            clinicId, date: nowDate(), action: 'Discount', entityType: 'VisitCharge',
            entityId: charge.id,
            summary: `${charge.patientName}, ${charge.name}: chegirma ${Math.round(charge.discount || 0)} → ${Math.round(discount)}`,
            byName: user?.name || null,
        });

        res.json(updated);
    });

    console.log('✅ Kassa endpointlari ulandi');
}
