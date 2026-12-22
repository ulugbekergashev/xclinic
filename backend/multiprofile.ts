/* ─────────────────────────────────────────────────────────────────────────────
   XClinic — ko'p profilli klinika endpointlari.

   server.ts allaqachon 6000 qatordan oshgan, shuning uchun yangi modullar shu
   yerda: bo'limlar, qabul shablonlari, laboratoriya, diagnostika, statsionar,
   dorixona.

   Xavfsizlik: barcha so'rovlar server.ts dagi `authenticateToken` va
   `getScopedClinicId` orqali o'tadi — clinicId hech qachon mijozdan olinmaydi.
   ───────────────────────────────────────────────────────────────────────────── */

import { actsAs, discountWithinLimit, discountDenied } from './permissions';
import type express from 'express';
import { resolveReferral, REFERRAL_VISIT_SELECT } from './referral';
import { emitEvent } from './events';
import { validateEncounterField } from '../shared/validation';
import { checkDrugAllergy, ALLERGY_OVERRIDE_PREFIX } from '../shared/allergyMatch';
import { parseTeeth } from '../shared/teeth';
import { checkPriorWork, continuationName } from './continuation';
import { createCharge, cancelChargesBySource, payStateBySource, unpaidGate, paidChargeWhere, HttpError, writeAuditFor } from './billing';
import { applyServiceRecipe, procedureTag, reverseMovementTx, withRetry } from './inventory';
import { chargeBedDays } from './inpatient';
import { som } from './money';
import { tashkentDateStr } from './tashkentTime';
import { logAccess } from './compliance';
import { touchLastVisit, recomputeLastVisit } from './patientVisits';
import { ageFromDob, referenceFor, flagFor, loadLabResultView, ensureLabParameters, staffKey } from './labResultView';
import { autoSendLabResult } from './patientDocSend';
import { ticketOf, withTickets, roomBoardRows } from './roomQueue';
import { checkLateEntry, isCalendarDate, lateCheckInTime } from './lateEntry';
import path from 'path';
import fs from 'fs';

type Deps = {
    prisma: any;
    authenticateToken: any;
    getScopedClinicId: (req: any) => string | null;
    /** server.ts dagi multer — fayllar AppData/uploads ga tushadi */
    upload: any;
    uploadsDir: string;
};

/** Diskdagi faylni o'chiradi — uploads/ papkasi o'chirilgan yozuvlar bilan shishmasin */
function removeUploadedFile(url: string | null | undefined, uploadsDir: string) {
    if (!url || !url.startsWith('/uploads/')) return;
    try {
        const p = path.join(uploadsDir, path.basename(url));
        if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch (e) { console.warn('Faylni o\'chirib bo\'lmadi:', e); }
}

// Sana Toshkent bo'yicha — navbat raqami va koyka haqi shu sanaga bog'lanadi
const nowDate = () => tashkentDateStr();

/* ageFromDob, referenceFor, flagFor — ./labResultView da (PDF ham o'qiydi) */

export function registerMultiprofileRoutes(app: express.Express, deps: Deps) {
    const { prisma, authenticateToken: auth, getScopedClinicId, upload, uploadsDir } = deps;

    /** Har bir endpoint uchun bir xil try/catch — takrorlanishni oldini oladi */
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
                console.error(`[${method.toUpperCase()} ${path}]`, e.message);
                res.status(500).json({ error: e.message || 'Server xatoligi' });
            }
        });
    };

    /** Yozuv shu klinikaga tegishliligini tekshiradi */
    const owns = async (model: string, id: string, clinicId: string) => {
        const rec = await prisma[model].findUnique({ where: { id } });
        return rec && rec.clinicId === clinicId ? rec : null;
    };

    /* Hamshira endi statsionar ekraniga kiradi (roli menyuga qo'shildi), va
       shu bilan quyidagi uchta amal ham unga ochilib qolgan edi: bu faylda
       rol umuman tekshirilmaydi. Palata ochish, yotqizish va CHIQARISH —
       hamshiraning ishi emas: chiqarishda epikriz yoziladi, ya'ni bu
       shifokor qarori. Qolgan rollarning huquqi o'zgarmaydi — bu yerda
       faqat NURSE qaytariladi. */
    const nurseDenied = (req: any, res: any) => {
        if (req?.user?.role !== 'NURSE' || req?.permAllowed === true) return false;
        res.status(403).json({ error: "Hamshirada bunga ruxsat yo'q" });
        return true;
    };

    /* QULFLANGAN QABUL (`POST /api/visits/:id/lock`, clinical.ts).
       Qulf ilgari faqat `lockedAt` yozardi va HECH QAYERDA tekshirilmasdi —
       imzolangan bayonni ham, xizmatlar ro'yxatini ham jimgina o'zgartirish
       mumkin edi. 409 — tushunarli sabab bilan. */
    const lockedVisit = (visit: any, res: any) => {
        if (!visit?.lockedAt) return false;
        res.status(409).json({
            error: `Qabul qulflangan${visit.lockedByName ? ` (${visit.lockedByName})` : ''} — bayon va xizmatlarni o'zgartirib bo'lmaydi`,
            code: 'VISIT_LOCKED',
        });
        return true;
    };

    /* Puli olingan qator bor — manba o'chirilmaydi, avval qaytarish. */
    const paidConflict = (rows: any[]) => ({
        error: `Bu buyurtma bo'yicha ${Math.round(rows.reduce((s, c) => s + (c.paidAmount || 0), 0))} so'm to'langan — `
            + "avval kassada qaytarishni rasmiylashtiring",
        code: 'CHARGE_HAS_PAYMENT',
    });

    // ═══ BO'LIMLAR ═══════════════════════════════════════════════════════════

    route('get', '/api/departments', async (req, res, clinicId) => {
        const items = await prisma.department.findMany({
            where: { clinicId },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        });
        res.json(items);
    });

    route('post', '/api/departments', async (req, res, clinicId) => {
        const { name, code, type, color, sortOrder } = req.body;
        if (!name || !code) return res.status(400).json({ error: 'Nom va kod majburiy' });
        const dept = await prisma.department.create({
            data: {
                clinicId, name, code: String(code).toUpperCase(),
                type: type || 'CLINICAL', color: color || null, sortOrder: sortOrder ?? 0,
            },
        });
        res.json(dept);
    });

    route('put', '/api/departments/:id', async (req, res, clinicId) => {
        if (!(await owns('department', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { name, code, type, color, sortOrder, isActive } = req.body;
        const dept = await prisma.department.update({
            where: { id: req.params.id },
            data: {
                ...(name !== undefined && { name }),
                ...(code !== undefined && { code: String(code).toUpperCase() }),
                ...(type !== undefined && { type }),
                ...(color !== undefined && { color }),
                ...(sortOrder !== undefined && { sortOrder }),
                ...(isActive !== undefined && { isActive }),
            },
        });
        res.json(dept);
    });

    route('delete', '/api/departments/:id', async (req, res, clinicId) => {
        if (!(await owns('department', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        // O'chirish o'rniga faolsizlantiramiz — eski qabullar bo'limga bog'langan
        // bo'lishi mumkin va ular tarixdan yo'qolmasligi kerak.
        await prisma.department.update({ where: { id: req.params.id }, data: { isActive: false } });
        res.json({ success: true, deactivated: true });
    });

    // ═══ QABUL BAYONI SHABLONLARI ════════════════════════════════════════════

    /* Shablonlar ro'yxati.
     *
     * `?patientId=` berilsa — BEMORGA MOS kelmaydigan shablonlar chiqarib
     * tashlanadi (migratsiya 0031). Sabab: ilgari erkak bemorda ginekologiya
     * shabloni ochilardi (audit B-09), chunki tanlov alifboga tushib
     * qolgandi va «Ginekolog ko'rigi» birinchi turardi.
     *
     * Filtrsiz ro'yxat ham kerak — Sozlamalarda shablonlarni tahrirlashda
     * hammasi ko'rinishi shart. Shuning uchun `patientId` majburiy emas.
     */
    route('get', '/api/encounter-templates', async (req, res, clinicId) => {
        const { departmentId, patientId } = req.query;
        const items = await prisma.encounterTemplate.findMany({
            where: { clinicId, ...(departmentId ? { departmentId: String(departmentId) } : {}) },
            orderBy: { name: 'asc' },
        });

        let filtered = items;
        if (patientId) {
            const patient = await prisma.patient.findFirst({
                where: { id: String(patientId), clinicId },
                select: { gender: true, dob: true },
            });
            if (patient) {
                const age = ageFromDob(patient.dob);
                filtered = items.filter((t: any) => {
                    if (t.gender && patient.gender && t.gender !== patient.gender) return false;
                    /* Yosh noma'lum bo'lsa chegara QO'LLANMAYDI: tug'ilgan
                       sanasi kiritilmagan bemorda hamma shablon yopilib
                       qolsa, shifokor hech narsa yoza olmaydi. */
                    if (age === null) return true;
                    if (t.minAge !== null && t.minAge !== undefined && age < t.minAge) return false;
                    if (t.maxAge !== null && t.maxAge !== undefined && age > t.maxAge) return false;
                    return true;
                });
            }
        }

        res.json(filtered.map((t: any) => ({ ...t, fields: safeParse(t.fields, []) })));
    });

    route('post', '/api/encounter-templates', async (req, res, clinicId) => {
        const { departmentId, name, fields, isDefault, gender, minAge, maxAge } = req.body;
        if (!departmentId || !name) return res.status(400).json({ error: "Bo'lim va nom majburiy" });
        const tpl = await prisma.encounterTemplate.create({
            data: {
                clinicId, departmentId, name,
                fields: JSON.stringify(fields || []),
                isDefault: !!isDefault,
                gender: normalizeGender(gender),
                minAge: normalizeAge(minAge),
                maxAge: normalizeAge(maxAge),
            },
        });
        res.json({ ...tpl, fields: safeParse(tpl.fields, []) });
    });

    route('put', '/api/encounter-templates/:id', async (req, res, clinicId) => {
        if (!(await owns('encounterTemplate', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { name, fields, isDefault, gender, minAge, maxAge } = req.body;
        const tpl = await prisma.encounterTemplate.update({
            where: { id: req.params.id },
            data: {
                ...(name !== undefined && { name }),
                ...(fields !== undefined && { fields: JSON.stringify(fields) }),
                ...(isDefault !== undefined && { isDefault }),
                ...(gender !== undefined && { gender: normalizeGender(gender) }),
                ...(minAge !== undefined && { minAge: normalizeAge(minAge) }),
                ...(maxAge !== undefined && { maxAge: normalizeAge(maxAge) }),
            },
        });
        res.json({ ...tpl, fields: safeParse(tpl.fields, []) });
    });

    route('delete', '/api/encounter-templates/:id', async (req, res, clinicId) => {
        if (!(await owns('encounterTemplate', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        await prisma.encounterTemplate.delete({ where: { id: req.params.id } });
        res.json({ success: true });
    });

    // ═══ QABUL (VISIT) ═══════════════════════════════════════════════════════
    // denta7 da Visit modeli bor edi, lekin CRUD yo'q edi — stomatologik oqim
    // tish kartasi orqali ishlardi. Endi Visit markaziy tugun, shuning uchun
    // to'liq CRUD kerak.

    route('get', '/api/visits', async (req, res, clinicId) => {
        const { patientId, date, departmentId, doctorId, status } = req.query;
        // `status=open` — registratura ochgan, hali yakunlanmagan qabullar.
        // Shifokorning kunlik navbati aynan shu.
        const statusFilter = status === 'open'
            ? { status: { in: ['Waiting', 'In Progress'] } }
            : status ? { status: String(status) } : {};

        const items = await prisma.visit.findMany({
            where: {
                clinicId,
                ...(patientId ? { patientId: String(patientId) } : {}),
                ...(date ? { date: String(date) } : {}),
                ...(departmentId ? { departmentId: String(departmentId) } : {}),
                ...(doctorId ? { doctorId: String(doctorId) } : {}),
                ...statusFilter,
            },
            include: {
                /* Telefondagi shifokor ro'yxati (2026-11-26): faol allergiyalar va
                   «yangi bemor» uchun qabullar soni. Allergiyani bu rollar
                   kartada baribir ko'radi — yangi ma'lumot ochilmaydi. */
                patient: { include: {
                    allergies: { where: { isActive: true }, select: { substance: true, severity: true } },
                    _count: { select: { visits: { where: { status: { not: 'Cancelled' } } } } },
                } },
                department: true, procedures: true, diagnoses: { include: { icd10: true } },
                labOrders: { include: { items: true } },
                studies: true,
                prescriptions: { include: { items: true } },
                transactions: true,
            },
            orderBy: [{ date: 'desc' }, { queueNumber: 'asc' }],
        });
        res.json(items);
    });

    /** Bitta qabul — shifokorning ish stoli shuni ochadi */
    route('get', '/api/visits/:id', async (req, res, clinicId) => {
        const visit = await prisma.visit.findUnique({
            where: { id: req.params.id },
            include: {
                patient: true, department: true, template: true, procedures: true,
                diagnoses: { include: { icd10: true } },
                labOrders: { include: { items: true } },
                studies: { include: { files: true } },
                prescriptions: { include: { items: true } },
                transactions: true,
                /* Yo'naltirish — ikki tomoni (migratsiya 0040): kim yubordi
                   va bu qabuldan kimga yuborildi, javobi bilan. */
                referredFrom: { select: REFERRAL_VISIT_SELECT },
                referredVisits: { select: REFERRAL_VISIT_SELECT, orderBy: { checkInTime: 'asc' } },
            },
        });
        if (!visit || visit.clinicId !== clinicId) return res.status(404).json({ error: 'Qabul topilmadi' });
        /* Qabul kartasi — eng to'liq tibbiy yozuv (tashxis, tahlillar,
           retseptlar). Kim ochganini yozmaslik mumkin emas. */
        logAccess(prisma, req, {
            action: 'View', entityType: 'Visit',
            entityId: visit.id, patientId: visit.patientId, clinicId,
        });
        res.json(visit);
    });

    route('post', '/api/visits', async (req, res, clinicId) => {
        const { patientId, appointmentId, date, departmentId, doctorId, doctorName,
                templateId, examData, complaints, vitalSigns, notes, diagnosis, treatmentPlan, status } = req.body;
        if (!patientId) return res.status(400).json({ error: 'Bemor majburiy' });

        const patient = await prisma.patient.findUnique({ where: { id: patientId } });
        if (!patient || patient.clinicId !== clinicId) return res.status(403).json({ error: "Ruxsat yo'q" });

        const referral = await resolveReferral(prisma, req.body, clinicId, patientId);
        if ('error' in referral) return res.status(referral.status).json({ error: referral.error, code: 'BAD_REFERRAL' });

        const today = nowDate();
        const visitDate = date || today;
        if (!isCalendarDate(visitDate)) return res.status(400).json({ error: "Sana noto'g'ri" });

        /* O'TGAN SANA (9-band, `lateEntry.ts`): shifokor yoza olmaydi; rahbar
           bo'lmasa — ko'pi bilan 31 kun va kassasi yopilmagan kun. */
        const isLate = visitDate < today;
        if (isLate) {
            const owner = req.user?.role === 'CLINIC_ADMIN' || !!req.perms?.owner;
            const dayClosed = !owner && !!(await prisma.cashRegisterDay.findFirst({
                where: { clinicId, date: visitDate, isClosed: true }, select: { id: true },
            }));
            const refusal = checkLateEntry({ date: visitDate, today, role: req.user?.role, owner, dayClosed });
            if (refusal) return res.status(refusal.status).json({ error: refusal.error, code: refusal.code });
        }

        /* TAKRORIY QABUL. Ilgari tekshiruv yo'q edi: registratura bir kunda
           ikki marta bosса, o'sha bemorga o'sha bo'limda IKKINCHI qabul va
           ikkinchi navbat raqami ochilardi — konsultatsiya ikki marta
           hisobga tushardi (GAP-ANALYSIS, 1-sahna, 9-band).

           BOSHQA bo'limga ochish bemalol: ko'p profilli klinikada bemor bir
           kunda terapevt va UZI ga borishi normal.

           Jimgina biriktirib qo'ymaydi: 409 va mavjud qabulning id si
           qaytadi, qarorni odam qabul qiladi. `force: true` bilan ataylab
           ikkinchisini ochish mumkin (masalan ertalab va kechqurun ikki
           alohida murojaat). */
        if (!req.body?.force) {
            const open = await prisma.visit.findFirst({
                where: {
                    clinicId, patientId, date: visitDate,
                    departmentId: departmentId || null,
                    /* O'tgan sanali qabul doim «Yakunlangan» ochiladi — ikki marta
                       kiritilmasin, yakunlanganlari ham sanaladi */
                    status: { notIn: isLate ? ['Cancelled'] : ['Completed', 'Cancelled'] },
                },
                select: { id: true, queueNumber: true, status: true, doctorName: true },
            });
            if (open) {
                return res.status(409).json({
                    error: visitDate === today
                        ? "Bu bemorga bugun shu bo'limda qabul allaqachon ochilgan"
                        : `Bu bemorga ${visitDate} kuni shu bo'limda qabul allaqachon ochilgan`,
                    visitId: open.id,
                    queueNumber: open.queueNumber,
                    status: open.status,
                });
            }
        }

        // Navbat raqami: har bo'limda har kuni 1 dan boshlanadi.
        // Registratura talonga shu raqamni bosadi, shifokor shu tartibda chaqiradi.
        const last = await prisma.visit.findFirst({
            where: { clinicId, date: visitDate, departmentId: departmentId || null },
            orderBy: { queueNumber: 'desc' },
            select: { queueNumber: true },
        });
        /* O'tgan sanali qabul navbatsiz: talon, tablo va chaqiruv yo'q */
        const queueNumber = isLate ? null : (last?.queueNumber || 0) + 1;
        /* O'tgan kunda «kutayotgan» bemor bo'lmaydi — tarix yozuvi yopiq turadi */
        const visitStatus = isLate ? (status === 'Cancelled' ? 'Cancelled' : 'Completed') : (status || 'Waiting');

        const visit = await prisma.visit.create({
            data: {
                clinicId, patientId,
                appointmentId: appointmentId || null,
                date: visitDate,
                queueNumber,
                departmentId: departmentId || null,
                doctorId: doctorId || null, doctorName: doctorName || null,
                templateId: templateId || null,
                examData: examData || null,
                complaints: complaints || null,
                vitalSigns: vitalSigns || null,
                notes: notes || null,
                diagnosis: diagnosis || null,
                treatmentPlan: treatmentPlan || null,
                ...referral.data,
                // Registratura ochsa — navbatda kutadi; shifokor o'zi ochsa — darhol ish boshlanadi
                status: visitStatus,
                ...(visitStatus === 'In Progress' && { startedAt: new Date() }),
                ...(isLate && { lateEnteredAt: new Date(), checkInTime: lateCheckInTime(visitDate) }),
            },
            include: { patient: true, department: true, procedures: true },
        });
        emitEvent(clinicId, 'visit.created', { visitId: visit.id, departmentId: visit.departmentId });
        if (isLate) {
            /* Iz: kim, qachon, qaysi kunga. Kassa jurnaliga — chunki shu kuni
               olingan to'lov o'sha kunning kassasiga tushadi. */
            await writeAuditFor(prisma, {
                clinicId, date: visitDate, action: 'LateEntry', entityType: 'Visit', entityId: visit.id,
                summary: `${visit.patient?.lastName || ''} ${visit.patient?.firstName || ''}`.trim()
                    + `: ${visitDate} sanasiga qabul kech kiritildi (${today})`,
                byName: req.user?.name || null,
            });
        }
        /* «Oxirgi tashrif» — Xabarlar segmenti, «uzoq kelmaganlar»
           avtomatikasi va Bemorlar hisoboti shunga tayanadi. Ilgari hech
           qachon yangilanmasdi. Xato qabulni to'xtatmaydi. */
        await touchLastVisit(prisma, patientId, visitDate).catch((e: any) => console.error('lastVisit:', e?.message));
        res.json(visit);
    });

    /** Qabulga xizmat qo'shish — narx kassaga shu orqali tushadi */
    route('post', '/api/visits/:id/procedures', async (req, res, clinicId) => {
        const visit = await owns('visit', req.params.id, clinicId);
        if (!visit) return res.status(403).json({ error: "Ruxsat yo'q" });
        if (lockedVisit(visit, res)) return;

        const { serviceId, procedureName, price, discount, notes, doctorId, doctorName } = req.body;

        // Narx xizmatlar ro'yxatidan olinadi — mijoz yuborgan qiymatga ishonmaymiz
        let basePrice = Number(price) || 0;
        let name = procedureName;
        if (serviceId) {
            const svc = await prisma.service.findUnique({ where: { id: Number(serviceId) } });
            if (svc && svc.clinicId === clinicId) {
                basePrice = svc.price;
                name = name || svc.name;
            }
        }
        if (!name) return res.status(400).json({ error: 'Xizmat nomi majburiy' });

        /* TISHLAR (klinika so'rovi 2026-12-16): stomatolog nechta tishga
           qilsa, narx shuncha marta. Tish raqamlari FDI bo'yicha (11–48,
           sut tishlari 51–85), takrori olib tashlanadi. Qatorda soni =
           tishlar soni, nomida raqamlar — chek va kartada qaysi tish
           ekani ko'rinadi. Tish berilmasa — avvalgidek bitta. */
        const teeth = parseTeeth(req.body?.teeth);
        if (teeth === null) return res.status(400).json({ error: "Tish raqami noto'g'ri" });
        const qty = Math.max(1, teeth.length);
        if (teeth.length) name = `${name} (tish ${teeth.join(', ')})`;

        /* DAVOMI (2026-12-22, `continuation.ts`): oldin puli yozilgan ishning
           keyingi bosqichi. Ish qabulda yoziladi, kassaga qator tushmaydi,
           retsept bo'yicha material ham qayta chiqmaydi. */
        if (req.body?.continuationOf) {
            if (!serviceId) return res.status(400).json({ error: 'Davomi uchun xizmat tanlanishi kerak' });
            const chk = await checkPriorWork(prisma, {
                clinicId, patientId: visit.patientId,
                procedureId: req.body.continuationOf,
                serviceId: Number(serviceId),
                excludeVisitId: visit.id,
            });
            if (chk.ok === false) return res.status(chk.status).json({ error: chk.error, code: 'BAD_CONTINUATION' });
            const cont = await prisma.treatmentProcedure.create({
                data: {
                    visitId: visit.id,
                    /* Tish tanlanmasa — oldingi ishning nomi (unda tishlar bor) */
                    procedureName: continuationName(teeth.length ? name : chk.prior.procedureName, chk.prior),
                    serviceId: Number(serviceId),
                    departmentId: visit.departmentId,
                    basePrice: 0, discount: 0, finalPrice: 0,
                    notes: notes || `Davomi: «${chk.prior.procedureName}»`,
                    doctorId: doctorId || visit.doctorId || '',
                    doctorName: doctorName || visit.doctorName || '',
                    status: 'Completed',
                },
            });
            emitEvent(clinicId, 'charge.changed', { reason: 'procedure', visitId: visit.id });
            return res.json(cont);
        }

        const gross = basePrice * qty;

        const disc = Number(discount) || 0;
        const lim = discountWithinLimit(req, gross, disc);
        if (!lim.ok) return res.status(403).json(discountDenied(lim.max));
        const proc = await prisma.treatmentProcedure.create({
            data: {
                visitId: visit.id,
                procedureName: name,
                serviceId: serviceId ? Number(serviceId) : null,
                departmentId: visit.departmentId,
                basePrice: gross, discount: disc, finalPrice: Math.max(0, gross - disc),
                notes: notes || null,
                doctorId: doctorId || visit.doctorId || '',
                doctorName: doctorName || visit.doctorName || '',
                status: 'Completed',
            },
        });

        // Retsept bo'yicha materiallar avtomatik ombordan chiqadi.
        // Bunsiz hech kim har shpritsni qo'lda yozmaydi va qoldiq yolg'on bo'ladi.
        if (serviceId) {
            try {
                await applyServiceRecipe(prisma, {
                    clinicId, serviceId: Number(serviceId),
                    visitId: visit.id,
                    userName: doctorName || visit.doctorName || null,
                    // O'chirilganda aynan shu chiqim omborga qaytadi
                    procedureId: proc.id,
                    times: qty,
                });
            } catch (e: any) {
                // Ombor xatosi xizmat qo'shishni to'xtatmasligi kerak
                console.error('Retsept bo\'yicha chiqim xatosi:', e.message);
            }
        }

        // Kassaga boradigan "qog'oz" shu yerda tug'iladi
        const patient = await prisma.patient.findUnique({ where: { id: visit.patientId } });
        await createCharge(prisma, {
            clinicId, visitId: visit.id, patientId: visit.patientId,
            patientName: patient ? `${patient.lastName} ${patient.firstName}` : '',
            source: 'Service', sourceId: proc.id,
            // Xizmat katalogidagi id — shifokor ulushi shunga qarab hisoblanadi
            serviceId: proc.serviceId ?? null,
            name, quantity: qty, unitPrice: basePrice, discount: disc,
            createdByName: doctorName || visit.doctorName || null,
            doctorId: proc.doctorId || null,
            doctorName: proc.doctorName || null,
        });

        emitEvent(clinicId, 'charge.changed', { reason: 'procedure', visitId: visit.id });
        res.json(proc);
    });

    route('delete', '/api/visit-procedures/:id', async (req, res, clinicId) => {
        const proc = await prisma.treatmentProcedure.findUnique({
            where: { id: req.params.id }, include: { visit: true },
        });
        if (!proc || proc.visit.clinicId !== clinicId) return res.status(403).json({ error: "Ruxsat yo'q" });
        if (lockedVisit(proc.visit, res)) return;

        /* Puli olingan xizmat o'chirilmaydi — qisman to'langani ham. Ilgari
           qator jimgina bekor bo'lardi va olingan pul hech qayerda
           «qaytarish kerak» bo'lib ko'rinmasdi. */
        const paid = await prisma.visitCharge.findMany({
            where: { clinicId, ...paidChargeWhere('Service', proc.id) },
            select: { paidAmount: true },
        });
        if (paid.length) return res.status(409).json(paidConflict(paid));

        /* RETSEPT BO'YICHA CHIQQAN MATERIAL OMBORGA QAYTADI.

           Xizmat qo'shilganda retsept materiallarni ombordan yechadi, lekin
           o'chirilganda ular qaytmasdi: xato qo'shilgan xizmat har safar
           omborda «yo'qolgan» material qoldirardi.

           Qaysi chiqim shu muolajaniki — izohdagi yorliq (`procedureTag`).
           Yorliqsiz eski chiqimlar faqat bitta holatda qaytariladi: qabulda
           shu xizmatdan BOSHQA muolaja yo'q — aks holda qaysi chiqim
           qaysinikiligini aniqlab bo'lmaydi va ular joyida qoladi.

           Qator bekor qilish, material qaytarish va o'chirish — BITTA
           tranzaksiyada: yarmi bajarilgan o'chirish bo'lmaydi. */
        let reversed = 0;
        try {
            reversed = await withRetry('Muolajani o\'chirish', () => prisma.$transaction(async (tx: any) => {
                const cancelled = await cancelChargesBySource(tx, 'Service', proc.id);
                // O'qish bilan shu yer orasida to'lov o'tgan bo'lsa — hammasi qaytadi
                if (cancelled.blocked > 0) {
                    const rows = await tx.visitCharge.findMany({
                        where: { clinicId, ...paidChargeWhere('Service', proc.id) },
                        select: { paidAmount: true },
                    });
                    const c = paidConflict(rows);
                    throw new HttpError(409, c.error, { code: c.code });
                }

                let count = 0;
                if (proc.serviceId != null) {
                    const outs = await tx.stockMovement.findMany({
                        where: {
                            clinicId, visitId: proc.visitId, serviceId: proc.serviceId,
                            type: 'Out', reason: 'Service',
                        },
                        select: { id: true, note: true },
                    });
                    const tag = procedureTag(proc.id);
                    let mine = outs.filter((m: any) => String(m.note || '').includes(tag));
                    if (mine.length === 0) {
                        const siblings = await tx.treatmentProcedure.count({
                            where: { visitId: proc.visitId, serviceId: proc.serviceId, id: { not: proc.id } },
                        });
                        if (siblings === 0) {
                            mine = outs.filter((m: any) => !String(m.note || '').includes('muolaja:'));
                        }
                    }
                    for (const m of mine) {
                        const r = await reverseMovementTx(tx, clinicId, m.id, {
                            note: `Muolaja o'chirildi: ${proc.procedureName}`,
                            userName: req.user?.name || null,
                        });
                        if (r.code === 200) count++;
                        // 409 — allaqachon qo'lda bekor qilingan: o'tkazib yuboriladi
                    }
                }

                await tx.treatmentProcedure.delete({ where: { id: proc.id } });
                return count;
            }, { timeout: 20000, maxWait: 10000 }));
        } catch (e: any) {
            if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...(e.payload || {}) });
            throw e;
        }

        emitEvent(clinicId, 'charge.changed', { reason: 'procedure-deleted', visitId: proc.visitId });
        res.json({ success: true, stockReversed: reversed });
    });

    route('put', '/api/visits/:id', async (req, res, clinicId) => {
        const current = await owns('visit', req.params.id, clinicId);
        if (!current) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { departmentId, doctorId, doctorName, templateId, examData, complaints,
                vitalSigns, notes, diagnosis, treatmentPlan, status, objectiveText } = req.body;

        /* TIBBIY MAYDONLAR va NAVBAT MAYDONLARI.

           Bitta marshrut ikki xil ishni qiladi: registratura navbatni
           yuritadi (holat, shifokor, bo'lim), shifokor esa bayon yozadi.
           Ilgari ular ajratilmagan edi — registrator tashxisni ham, qulflangan
           bayonni ham qayta yoza olardi. */
        const body = req.body || {};
        const CLINICAL = ['templateId', 'examData', 'complaints', 'vitalSigns', 'notes', 'diagnosis', 'treatmentPlan', 'objectiveText'];
        const clinicalSent = CLINICAL.filter((k) => body[k] !== undefined);
        /* Shikoyat va vital ko'rsatkichlar — qabulxonada ham yoziladi
           (bemor kelganda «nima bezovta qilyapti», bosim). Bayon, izoh,
           tashxis va reja — faqat shifokor. Qulf esa hammasiga amal qiladi. */
        const RECEPTION_OK = ['complaints', 'vitalSigns'];
        const doctorOnlySent = clinicalSent.filter((k) => !RECEPTION_OK.includes(k));

        /* «Bugun» ochib berilgan laborant ham registrator kabi — bayonga tegmaydi */
        /* Bayon, tashxis va reja — faqat shifokor va ega (asl roli bo'yicha).
           Navbatni yuritishga ruxsat berilgan boshqa xodim ularga tegmaydi. */
        const asReception = !['DOCTOR', 'CLINIC_ADMIN'].includes(req.user?.role);
        if (asReception && doctorOnlySent.length) {
            return res.status(403).json({
                error: "Registrator faqat navbatni yuritadi (holat, shifokor, bo'lim) — bayon va tashxis shifokorniki",
                code: 'CLINICAL_FIELDS_DENIED',
                fields: clinicalSent,
            });
        }

        /* Qulflangan qabulda bayon ham, uning MUALLIFI (shifokor, bo'lim) ham
           o'zgarmaydi — imzolangan hujjat shu. Holat (navbat) o'zgarishi
           mumkin: u hujjat emas. */
        if (current.lockedAt) {
            const authorSent = ['departmentId', 'doctorId', 'doctorName'].filter((k) => body[k] !== undefined);
            if (clinicalSent.length || authorSent.length) {
                return res.status(409).json({
                    error: `Qabul qulflangan${current.lockedByName ? ` (${current.lockedByName})` : ''} — bayonni o'zgartirib bo'lmaydi`,
                    code: 'VISIT_LOCKED',
                    fields: [...clinicalSent, ...authorSent],
                });
            }
        }

        /* YOPILGAN QABUL JIMGINA QAYTA OCHILMAYDI VA QAYTA YOZILMAYDI.

           Qabul varag'i endi o'zi saqlanadi: shifokorning ochiq turgan
           kartasi qabul boshqa kompyuterda yakunlangani yoki bekor
           qilinganini hali bilmasligi mumkin. Uning kechikkan yozuvi
           holatni «Qabulda» ga qaytarsa, bekor qilingan qabul (hisob
           qatorlari allaqachon bekor) yana navbatga chiqardi; bayonni
           o'zgartirsa — yopilgan hujjat orqadan tahrirlanardi.

           Ilovada yopilgan qabulni qayta ochadigan yo'l yo'q, ya'ni bu
           to'siq hech qaysi mavjud oqimni buzmaydi. Holatning O'ZI qayta
           yuborilsa (yakunlangan → yakunlangan) — o'tadi. */
        const closedNow = current.status === 'Completed' || current.status === 'Cancelled';
        if (closedNow && (clinicalSent.length || (status !== undefined && status !== current.status))) {
            return res.status(409).json({
                error: current.status === 'Completed'
                    ? "Qabul yakunlangan — uni o'zgartirib bo'lmaydi"
                    : "Qabul bekor qilingan — uni o'zgartirib bo'lmaydi",
                code: 'VISIT_CLOSED',
            });
        }

        /* KO'RIK BAYONIDAGI KO'RSATKICHLAR (S3.2, audit B-10).

           Auditdagi 500 °C harorat va −40 puls AYNAN shu yo'ldan kirgan:
           «Ko'rik bayoni → KO'RSATKICHLAR». `examData` — shablon
           maydonlarining JSON'i va u hech qanday tekshiruvsiz saqlanardi.

           Front ham tekshiradi, lekin u yagona qo'riqchi bo'la olmaydi:
           `curl` bilan istalgan qiymat yuborish mumkin. Qoida bitta
           joydan — `shared/validation.ts`. */
        const raw = examData !== undefined ? examData : null;
        if (raw) {
            let parsed: any = raw;
            if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch { parsed = null; } }
            if (parsed && typeof parsed === 'object') {
                for (const [key, value] of Object.entries(parsed)) {
                    const check = validateEncounterField(key, value);
                    if (!check.ok) {
                        return res.status(400).json({
                            error: check.error, code: 'VITAL_OUT_OF_RANGE', field: key,
                        });
                    }
                }
            }
        }

        /* QABULNI YAKUNLASHDA NAZORAT (S3.7, audit B-12).

           Audit: «Qabulni yakunlash tashxissiz, ko'rsatkichsiz, bayonsiz,
           105 000 so'm to'lanmagan va tahlil natijasi Kutilmoqda holatida —
           tasdiqlashsiz o'tadi».

           TAQIQ EMAS, TANLOV. Bemor qarzga qolishi mumkin, natija ertaga
           kelishi mumkin — bular haqiqiy holatlar. Lekin shifokor ularni
           BILIB yopishi kerak, bilmay emas. Shuning uchun 409 va sabablar
           ro'yxati; `force: true` bilan yopiladi va sabab `notes` ga
           yoziladi.

           Server tomonda, chunki front yagona qo'riqchi bo'la olmaydi. */
        if (status === 'Completed' && req.body?.force !== true) {
            const [diagCount, unpaid, pendingLabs, pendingStudies] = await Promise.all([
                prisma.patientDiagnosis.count({ where: { visitId: req.params.id } }),
                prisma.visitCharge.aggregate({
                    where: { visitId: req.params.id, status: 'Unpaid' },
                    _sum: { total: true, paidAmount: true }, _count: { _all: true },
                }),
                prisma.labOrder.count({ where: { visitId: req.params.id, status: { notIn: ['Completed', 'Cancelled'] } } }),
                prisma.diagnosticStudy.count({ where: { visitId: req.params.id, status: { notIn: ['Completed', 'Cancelled'] } } }),
            ]);

            const due = (unpaid._sum.total || 0) - (unpaid._sum.paidAmount || 0);
            const reasons: { code: string; text: string }[] = [];
            if (diagCount === 0) reasons.push({ code: 'NO_DIAGNOSIS', text: "Tashxis qo'yilmagan" });
            if (due > 0) reasons.push({ code: 'UNPAID', text: `To'lanmagan: ${Math.round(due).toLocaleString('uz-UZ')} so'm` });
            if (pendingLabs > 0) reasons.push({ code: 'LAB_PENDING', text: `${pendingLabs} ta tahlil natijasi kelmagan` });
            if (pendingStudies > 0) reasons.push({ code: 'STUDY_PENDING', text: `${pendingStudies} ta tekshiruv yakunlanmagan` });

            if (reasons.length) {
                return res.status(409).json({
                    error: 'Qabulni yakunlashdan oldin tekshiring',
                    code: 'VISIT_INCOMPLETE',
                    reasons,
                });
            }
        }

        /* QABULNI BEKOR QILISH.

           `Cancelled` holati kodning hamma filtrida bor edi, lekin uni
           qo'yadigan joy yo'q edi — xato ochilgan qabul navbatda abadiy
           osilib turardi. Endi qo'yiladi, lekin ikkita shart bilan:

             1. Pul o'tgan bo'lsa — YO'Q. Qaytarish kassaning ishi
                (`POST /api/charges/:id/refund`), qabulni jimgina yopib
                pulni osmonda qoldirib bo'lmaydi.
             2. To'lanmagan qatorlar BEKOR QILINADI, aks holda ular
                kassaning «to'lanmagan» ro'yxatida abadiy qolardi. */
        if (status === 'Cancelled') {
            const paid = await prisma.visitCharge.aggregate({
                where: { visitId: req.params.id, status: { not: 'Cancelled' } },
                _sum: { paidAmount: true },
            });
            if ((paid._sum.paidAmount || 0) > 0) {
                return res.status(409).json({
                    error: "To'lov o'tgan qabulni bekor qilib bo'lmaydi — kassada qaytarish rasmiylashtiriladi",
                    code: 'VISIT_HAS_PAYMENT',
                });
            }
            await prisma.visitCharge.updateMany({
                where: { visitId: req.params.id, status: 'Unpaid' },
                data: { status: 'Cancelled' },
            });
            emitEvent(clinicId, 'charge.changed', { reason: 'visit-cancelled', visitId: req.params.id });
        }

        /* Sabab bilan yopilgan bo'lsa — u YOZIB QOLADI. «Nega tashxissiz
           yopilgan?» degan savol keyin ham javobsiz qolmasin.

           QO'SHILADI, ALMASHTIRILMAYDI. Ilgari bu yerda `notes: closeNote`
           turardi va u qabulning BUTUN izohini o'chirib yuborardi —
           shifokor yozgan matn yakunlash sababi bilan almashib ketardi. */
        let closeNote: string | null = null;
        // Qulflangan qabul allaqachon yopilgan — izohga hech narsa qo'shilmaydi
        if (status === 'Completed' && req.body?.force === true && req.body?.closeReason && !current.lockedAt) {
            const reason = String(req.body.closeReason).slice(0, 200);
            const cur = await prisma.visit.findUnique({
                where: { id: req.params.id }, select: { notes: true },
            });
            const prev = (cur?.notes || '').trim();
            closeNote = (prev ? `${prev}\n${reason}` : reason).slice(0, 2000);
        }

        const visit = await prisma.visit.update({
            where: { id: req.params.id },
            data: {
                ...(closeNote && { notes: closeNote }),
                ...(departmentId !== undefined && { departmentId }),
                ...(doctorId !== undefined && { doctorId }),
                ...(doctorName !== undefined && { doctorName }),
                ...(templateId !== undefined && { templateId }),
                ...(examData !== undefined && { examData }),
                ...(objectiveText !== undefined && { objectiveText: objectiveText === null ? null : String(objectiveText).slice(0, 8000) }),
                ...(complaints !== undefined && { complaints }),
                ...(vitalSigns !== undefined && { vitalSigns }),
                ...(notes !== undefined && { notes }),
                ...(diagnosis !== undefined && { diagnosis }),
                ...(treatmentPlan !== undefined && { treatmentPlan }),
                ...(status !== undefined && { status }),
                ...(status === 'Called' && { calledAt: new Date() }),
                /* Kabinetga kirgan vaqt — faqat holat HAQIQATAN o'zgarganda.
                   Shifokor kartani qayta ochsa ham so'rov «In Progress» bilan
                   keladi; har safar yangilansa xaritadagi taymer noldan
                   boshlanardi. Navbatga qaytarilsa tozalanadi. */
                ...(status === 'In Progress' && current.status !== 'In Progress' && { startedAt: new Date() }),
                ...(status === 'Waiting' && { startedAt: null }),
                ...(status === 'AwaitingResults' && { awaitingSince: new Date() }),
                // Natija kelib bemor qaytganda kutish vaqti tozalanadi
                ...(status === 'In Progress' && { awaitingSince: null }),
                ...(status === 'Completed' && { checkOutTime: new Date() }),
            },
            include: { procedures: true, department: true },
        });
        /* ─── KALENDARDAGI YOZUV QABUL BILAN BIRGA YURADI ────────────────

           `Appointment.status === 'Completed'` ni hech qanday kod
           qo'ymasdi: davomat hisoboti, qabuldan keyingi eslatma va baho
           so'rovi — hammasi jonli ma'lumotda o'lik edi.

           Bekor qilishda yozuv KUTISHGA qaytadi: qabul xato ochilgan
           bo'lishi mumkin va bemor baribir kutayotgan bo'ladi. Yozuvni
           butunlay bekor qilish — kalendarning o'z ishi. */
        if (visit.appointmentId && (status === 'Completed' || status === 'Cancelled')) {
            await prisma.appointment.updateMany({
                where: {
                    id: visit.appointmentId,
                    clinicId,
                    ...(status === 'Completed'
                        ? { status: { notIn: ['Completed', 'Cancelled'] } }
                        : { status: 'Checked-In' }),
                },
                data: { status: status === 'Completed' ? 'Completed' : 'Pending' },
            });
        }
        /* Adashib ochilgan qabul bekor qilinsa «oxirgi tashrif» qolgan
           qabullardan qayta hisoblanadi — aks holda bemor yarim yil
           «yo'qolgan» ro'yxatiga tushmay qolardi. */
        if (status === 'Cancelled') {
            await recomputeLastVisit(prisma, visit.patientId).catch((e: any) => console.error('lastVisit:', e?.message));
        }

        emitEvent(clinicId, 'visit.status', { visitId: visit.id, status: visit.status });
        res.json(visit);
    });

    /** Navbatni chaqirish — tablo shu holatni ko'rsatadi */
    route('post', '/api/visits/:id/call', async (req, res, clinicId) => {
        const visit = await owns('visit', req.params.id, clinicId);
        if (!visit) return res.status(403).json({ error: "Ruxsat yo'q" });
        const updated = await prisma.visit.update({
            where: { id: visit.id },
            data: { status: 'Called', calledAt: new Date() },
            include: { patient: true, department: true },
        });
        emitEvent(clinicId, 'visit.status', { visitId: updated.id, status: 'Called' });
        res.json(updated);
    });

    /**
     * Bugungi navbat tablosi — kutish zali ekrani uchun.
     * Autentifikatsiyasiz ochiladi: tablo alohida kompyuterda, login qilmasdan
     * turadi. Shuning uchun faqat navbat raqami va bo'lim beriladi —
     * bemor ismi yoki boshqa shaxsiy ma'lumot chiqmaydi.
     */
    app.get('/api/queue-board/:clinicId', async (req: any, res: any) => {
        try {
            const visits = await prisma.visit.findMany({
                where: {
                    clinicId: req.params.clinicId,
                    date: nowDate(),
                    status: { in: ['Waiting', 'Called', 'In Progress'] },
                },
                include: { department: { select: { name: true, color: true, code: true } } },
                orderBy: [{ status: 'asc' }, { queueNumber: 'asc' }],
            });
            /* UZI, laboratoriya kabi xonalarga chaqirilganlar ham (0049) —
               o'sha talon bilan, xona nomi bilan */
            const rooms = await roomBoardRows(prisma, req.params.clinicId);
            res.json([...visits.map((v: any) => ({
                queueNumber: v.queueNumber,
                /* TALON YORLIG'I (S5.6, audit B-1 tablo).

                   Navbat raqami HAR BO'LIMDA 1 dan boshlanadi (yuqoridagi
                   `POST /api/visits` ga qarang) — ya'ni to'rt bo'limda bir
                   vaqtda to'rtta «2» turadi va tabloga qaragan bemor
                   qaysi biri o'ziniki ekanini bilmaydi.

                   Yorliq bo'lim kodi bilan: K-02, P-02. Kod yo'q bo'lsa
                   raqamning o'zi qoladi — bo'lim majburiy emas. */
                ticket: ticketOf(v),
                status: v.status,
                calledAt: v.calledAt,
                department: v.department?.name || null,
                color: v.department?.color || null,
                // `doctorName` ATAYLAB yuborilmaydi: tablo autentifikatsiyasiz
                // ochiladi, ya'ni bu maydon ko'chadan ko'rinadigan ma'lumot
                // bo'lardi. Yuqoridagi izoh shaxsiy ma'lumot chiqmasligini
                // aytadi, lekin kod uni yuborib turgan edi — izoh bilan kod
                // mos kelmayotgan holat tuzatildi.
            })), ...rooms]);
        } catch (e: any) {
            res.status(500).json({ error: e.message });
        }
    });

    route('delete', '/api/visits/:id', async (req, res, clinicId) => {
        if (!(await owns('visit', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        // Bog'langan yozuvlar tarixdan yo'qolmasligi kerak — faqat bo'sh qabul o'chadi
        const [proc, tx, lab] = await Promise.all([
            prisma.treatmentProcedure.count({ where: { visitId: req.params.id } }),
            prisma.transaction.count({ where: { visitId: req.params.id } }),
            prisma.labOrder.count({ where: { visitId: req.params.id } }),
        ]);
        if (proc + tx + lab > 0) {
            return res.status(409).json({ error: "Qabulga xizmat, to'lov yoki tahlil bog'langan — o'chirib bo'lmaydi" });
        }

        /* Qabul o'chirilsa kalendardagi yozuv KUTISHGA qaytadi.

           Ilgari u «Cheked-In» bo'lib qolardi: bemor «kelgan», qabuli
           esa yo'q. Registratura uni ro'yxatda ko'rmasdi va ikkinchi
           marta belgilay ham olmasdi — yozuv boshi berk ko'chada
           qolardi. */
        const visitRow = await prisma.visit.findUnique({
            where: { id: req.params.id },
            select: { appointmentId: true },
        });
        await prisma.$transaction(async (tx: any) => {
            await tx.visit.delete({ where: { id: req.params.id } });
            if (visitRow?.appointmentId) {
                await tx.appointment.updateMany({
                    where: { id: visitRow.appointmentId, clinicId, status: 'Checked-In' },
                    data: { status: 'Pending' },
                });
            }
        });
        res.json({ success: true });
    });

    // ═══ LABORATORIYA: KATALOG ═══════════════════════════════════════════════

    route('get', '/api/lab-tests', async (req, res, clinicId) => {
        const items = await prisma.labTest.findMany({
            where: { clinicId },
            include: { parameters: { orderBy: { sortOrder: 'asc' } } },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        });
        res.json(items);
    });

    route('post', '/api/lab-tests', async (req, res, clinicId) => {
        const { name, code, sampleType, price, cost, turnaroundHours, departmentId, parameters } = req.body;
        if (!name || !code) return res.status(400).json({ error: 'Nom va kod majburiy' });
        const test = await prisma.labTest.create({
            data: {
                clinicId, name, code: String(code).toUpperCase(),
                sampleType: sampleType || 'Qon',
                price: Number(price) || 0, cost: Number(cost) || 0,
                turnaroundHours: Number(turnaroundHours) || 24,
                departmentId: departmentId || null,
                parameters: {
                    create: (parameters || []).map((p: any, i: number) => ({
                        name: p.name, unit: p.unit || null,
                        refLow: p.refLow ?? null, refHigh: p.refHigh ?? null,
                        refText: p.refText || null, sex: p.sex || null,
                        ageMin: p.ageMin ?? null, ageMax: p.ageMax ?? null,
                        sortOrder: i,
                    })),
                },
            },
        });
        await ensureLabParameters(prisma, [test.id]);
        res.json(await prisma.labTest.findUnique({ where: { id: test.id }, include: { parameters: { orderBy: { sortOrder: 'asc' } } } }));
    });

    route('put', '/api/lab-tests/:id', async (req, res, clinicId) => {
        if (!(await owns('labTest', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { name, sampleType, price, cost, turnaroundHours, isActive, departmentId, parameters } = req.body;

        // Ko'rsatkichlar berilgan bo'lsa — to'liq almashtiramiz. Eski natijalar
        // parameterId orqali bog'langani uchun ular tegilmaydi.
        if (Array.isArray(parameters)) {
            const used = await prisma.labResult.findMany({
                where: { parameter: { testId: req.params.id } },
                select: { parameterId: true },
            });
            const usedIds = new Set(used.map((r: any) => r.parameterId));
            await prisma.labTestParameter.deleteMany({
                where: { testId: req.params.id, id: { notIn: Array.from(usedIds) as string[] } },
            });
            for (let i = 0; i < parameters.length; i++) {
                const p = parameters[i];
                const data = {
                    name: p.name, unit: p.unit || null,
                    refLow: p.refLow ?? null, refHigh: p.refHigh ?? null,
                    refText: p.refText || null, sex: p.sex || null,
                    ageMin: p.ageMin ?? null, ageMax: p.ageMax ?? null,
                    sortOrder: i,
                };
                if (p.id && usedIds.has(p.id)) {
                    await prisma.labTestParameter.update({ where: { id: p.id }, data });
                } else {
                    await prisma.labTestParameter.create({ data: { ...data, testId: req.params.id } });
                }
            }
            await ensureLabParameters(prisma, [req.params.id]);
        }

        const test = await prisma.labTest.update({
            where: { id: req.params.id },
            data: {
                ...(name !== undefined && { name }),
                ...(sampleType !== undefined && { sampleType }),
                ...(price !== undefined && { price: Number(price) }),
                ...(cost !== undefined && { cost: Number(cost) }),
                ...(turnaroundHours !== undefined && { turnaroundHours: Number(turnaroundHours) }),
                ...(isActive !== undefined && { isActive }),
                ...(departmentId !== undefined && { departmentId }),
            },
            include: { parameters: { orderBy: { sortOrder: 'asc' } } },
        });
        res.json(test);
    });

    route('delete', '/api/lab-tests/:id', async (req, res, clinicId) => {
        if (!(await owns('labTest', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const usedCount = await prisma.labOrderItem.count({ where: { testId: req.params.id } });
        if (usedCount > 0) {
            // Yo'llanmalarda ishlatilgan — o'chirmaymiz, faolsizlantiramiz
            await prisma.labTest.update({ where: { id: req.params.id }, data: { isActive: false } });
            return res.json({ success: true, deactivated: true });
        }
        await prisma.labTest.delete({ where: { id: req.params.id } });
        res.json({ success: true });
    });

    // ═══ LABORATORIYA: NATIJALAR ═════════════════════════════════════════════

    /** Yo'llanma + bemorga moslangan normalar bilan to'liq natija */
    route('get', '/api/lab-orders/:id/results', async (req, res, clinicId) => {
        const own = await prisma.labOrder.findFirst({
            where: { id: req.params.id, clinicId }, select: { items: { select: { testId: true } } },
        });
        if (!own) return res.status(404).json({ error: 'Topilmadi' });
        // Ko'rsatkichsiz tahlil — natija yoziladigan bitta maydon beriladi
        await ensureLabParameters(prisma, own.items.map((i: any) => i.testId));
        const view = await loadLabResultView(prisma, req.params.id, clinicId);
        if (!view) return res.status(404).json({ error: 'Topilmadi' });
        res.json(view);
    });

    /** Natijalarni saqlash — bayroq shu yerda hisoblanadi va saqlanadi */
    route('post', '/api/lab-orders/:id/results', async (req, res, clinicId) => {
        const order = await prisma.labOrder.findUnique({
            where: { id: req.params.id },
            include: { patient: true, items: true },
        });
        if (!order || order.clinicId !== clinicId) return res.status(404).json({ error: 'Topilmadi' });

        const { results, enteredBy, force } = req.body as {
            results: { orderItemId: string; parameterId: string; value: string; note?: string }[];
            enteredBy?: string;
            force?: boolean;
        };
        if (!Array.isArray(results)) return res.status(400).json({ error: 'results massiv bo\'lishi kerak' });

        // Laboratoriya to'lovsiz natija bermaydi — bu yerda blok o'rinli
        // (shifokorda esa faqat ogohlantirish: shoshilinch holatda kutdirib bo'lmaydi).
        if (!force) {
            const unpaid = await prisma.visitCharge.findFirst({
                where: { source: 'Lab', sourceId: order.id, status: 'Unpaid' },
            });
            if (unpaid) {
                return res.status(402).json({
                    error: "Tahlil to'lanmagan. Bemorni kassaga yo'naltiring.",
                    due: unpaid.total - (unpaid.paidAmount || 0),
                    chargeId: unpaid.id,
                });
            }
        }

        /* KIM KIRITDI — xodimda serverdagi ismi (mijoz yuborgan nom emas):
           «o'z natijasini tasdiqlay olmaydi» qoidasi aynan shu nomga tayanadi.
           Ega boshqa xodim nomidan kiritishi mumkin (namoyish ma'lumoti). */
        const me = (req as any).user;
        const enteredByName = me?.role && me.role !== 'CLINIC_ADMIN' && me?.name ? String(me.name) : (enteredBy || me?.name || null);
        const enteredById = staffKey(me);
        const ownItems = new Set(order.items.map((i: any) => i.id));
        /* Biror qiymat haqiqatan o'zgardimi — tasdiqlangan natija tuzatilsa,
           tasdiq bekor bo'ladi (pastda) */
        let changed = false;
        const sex = order.patient?.gender || null;
        const age = ageFromDob(order.patient?.dob);

        for (const r of results) {
            if (!ownItems.has(r.orderItemId)) continue;   // begona yo'llanma qatori
            const param = await prisma.labTestParameter.findUnique({ where: { id: r.parameterId } });
            if (!param) continue;

            // Normani bemorga moslab tanlaymiz (jins/yosh varianti bo'lishi mumkin)
            const siblings = await prisma.labTestParameter.findMany({ where: { testId: param.testId, name: param.name } });
            const ref = referenceFor(siblings.length ? siblings : [param], sex, age);

            const raw = String(r.value ?? '').trim();
            const num = raw === '' ? null : Number(raw.replace(',', '.'));
            const valueNum = num != null && !isNaN(num) ? num : null;

            const existing = await prisma.labResult.findFirst({
                where: { orderItemId: r.orderItemId, parameterId: r.parameterId },
            });
            /* BO'SH QIYMAT = O'CHIRISH. Ilgari ekran bo'sh maydonni umuman
               yubormasdi: xato kiritilgan raqamni o'chirib bo'lmasdi, faqat
               boshqasiga almashtirish mumkin edi (2026-11-29). */
            if (raw === '') {
                if (existing) {
                    await prisma.labResult.delete({ where: { id: existing.id } });
                    changed = true;
                }
                continue;
            }
            const data = {
                value: raw, valueNum,
                // Jins/yosh yo'q, norma esa shunga bog'liq — baho qo'yilmaydi
                flag: ref ? flagFor(valueNum, ref) : '',
                note: r.note || null,
                enteredBy: enteredByName,
                enteredById,
                enteredAt: new Date(),
            };
            if (existing) {
                /* O'zgarmagan qiymat qayta yozilmaydi: `enteredAt` yangilansa,
                   bemorga ketgan varaq «tuzatildi» deb qayta yuborilardi */
                if (existing.value === raw && (existing.note || null) === data.note) continue;
                await prisma.labResult.update({ where: { id: existing.id }, data });
            } else {
                await prisma.labResult.create({ data: { ...data, orderItemId: r.orderItemId, parameterId: r.parameterId } });
            }
            changed = true;
        }

        /* TASDIQLANGAN NATIJA TUZATILDI — tasdiq bekor (migratsiya 0045).
           Ikkinchi xodim tasdiqlagan raqam endi boshqa: yangisini ham kimdir
           ko'rib chiqishi kerak. Bemorga ketgan bo'lsa, qayta yuborishda
           «TUZATILDI» belgisi avvalgidek qo'yiladi. */
        if (changed) {
            /* Shartsiz: so'rov boshida o'qilgan `order.verifiedAt` eskirgan
               bo'lishi mumkin — saqlash davomida kimdir tasdiqlagan bo'lsa ham
               yangi raqam tasdiqsiz qoladi */
            await prisma.labOrder.updateMany({
                where: { id: order.id, verifiedAt: { not: null } },
                data: { verifiedAt: null, verifiedByName: null, verifiedById: null },
            });
        }

        /* Tahlil HAMMA ko'rsatkichi kiritilganda bajarilgan. Ilgari bitta
           raqam yetardi: chala tahlil «Tayyor» ga o'tib, shifokor uni to'liq
           deb ko'rardi (2026-11-29). Ko'rsatkich nomi bo'yicha sanaladi —
           jins/yosh variantlari bitta ko'rsatkich (`loadLabResultView` kabi). */
        for (const item of order.items) {
            const params = await prisma.labTestParameter.findMany({ where: { testId: item.testId }, select: { id: true, name: true } });
            const nameOf = new Map(params.map((p: any) => [p.id, p.name]));
            const need = new Set(params.map((p: any) => p.name));
            const rows = await prisma.labResult.findMany({ where: { orderItemId: item.id }, select: { parameterId: true, value: true } });
            const have = new Set(rows.filter((x: any) => String(x.value ?? '').trim() !== '').map((x: any) => nameOf.get(x.parameterId)).filter(Boolean));
            const done = need.size > 0 ? [...need].every(n => have.has(n)) : rows.length > 0;
            const status = done ? 'Completed' : 'Pending';
            if (item.status !== status) {
                await prisma.labOrderItem.update({ where: { id: item.id }, data: { status } });
            }
        }
        const pending = await prisma.labOrderItem.count({ where: { orderId: order.id, status: { not: 'Completed' } } });
        if (pending > 0 && order.status === 'Completed') {
            // Natija o'chirildi — yo'llanma yana ishlanmoqda
            await prisma.labOrder.update({ where: { id: order.id }, data: { status: 'Collected', completedAt: null } });
        }
        if (pending === 0) {
            await prisma.labOrder.update({
                where: { id: order.id },
                data: { status: 'Completed', completedAt: new Date() },
            });
            /* Klinika yoqgan bo'lsa natija bemorga o'zi ketadi — faqat HAMMA
               ko'rsatkich kiritilganda va bir buyurtma bir marta
               (autoSendLabResult o'zi tekshiradi). Tuzatish qayta yubormaydi. */
            void autoSendLabResult(prisma, clinicId, order.id);
        }

        emitEvent(clinicId, 'lab.result', { orderId: order.id, patientId: order.patientId || null });
        res.json({ success: true });
    });

    // ═══ DIAGNOSTIKA ═════════════════════════════════════════════════════════

    route('get', '/api/studies', async (req, res, clinicId) => {
        const { patientId, status } = req.query;
        const items = await prisma.diagnosticStudy.findMany({
            where: {
                clinicId,
                ...(patientId ? { patientId: String(patientId) } : {}),
                ...(status ? { status: String(status) } : {}),
            },
            include: { files: true },
            orderBy: { orderedAt: 'desc' },
        });

        /* TO'LANDIMI — laboratoriya ro'yxatidagi bilan AYNAN bir xil
           hisob (`payStateBySource`). Diagnostikada bu yo'q edi: UZI ni
           kim to'lagan, kim to'lamagan — ekrandan bilib bo'lmasdi. */
        const pay = await payStateBySource(
            prisma, clinicId, 'Study', items.map((s: any) => s.id));

        // Talon raqami (T-05) — Diagnostika navbatida va tabloda (0049)
        res.json(await withTickets(prisma, items.map((s: any) => {
            const p = pay.get(s.id);
            // Qator umuman yo'q bo'lsa (eski yozuv) — holat noma'lum
            return { ...s, paid: p ? p.paid : null, due: p ? p.due : null };
        })));
    });

    route('post', '/api/studies', async (req, res, clinicId) => {
        const { patientId, patientName, visitId, departmentId, serviceId, modality, name, price, orderedById, orderedByName } = req.body;
        if (!patientId || !modality || !name) return res.status(400).json({ error: 'Bemor, tur va nom majburiy' });

        /* NARX KATALOGDAN. Xizmat ko'rsatilgan bo'lsa narx mijozdan emas,
           xizmatlar ro'yxatidan olinadi — muolaja qo'shishdagi qoida bilan
           bir xil. Ilgari brauzer yuborgan `price` to'g'ridan-to'g'ri kassaga
           tushardi. Katalogsiz (qo'lda) tekshiruvda narx hamon qo'lda. */
        let unitPrice = Number(price) || 0;
        if (serviceId != null && serviceId !== '') {
            const svc = await prisma.service.findUnique({ where: { id: Number(serviceId) } });
            if (!svc || svc.clinicId !== clinicId) return res.status(404).json({ error: 'Xizmat topilmadi' });
            unitPrice = Number(svc.price) || 0;
        }

        const study = await prisma.diagnosticStudy.create({
            data: {
                clinicId, patientId, patientName: patientName || '',
                visitId: visitId || null, departmentId: departmentId || null,
                serviceId: serviceId != null && serviceId !== '' ? Number(serviceId) : null,
                modality, name, price: unitPrice,
                orderedById: orderedById || null, orderedByName: orderedByName || null,
            },
            include: { files: true },
        });

        // Bemor tekshiruvga ketdi — qabul navbatdan chiqadi, lekin YOPILMAYDI.
        // Aks holda shifokor ro'yxati soxta band bo'lib turadi.
        if (study.visitId) {
            await prisma.visit.updateMany({
                where: { id: study.visitId, status: { in: ['Waiting', 'Called', 'In Progress'] } },
                data: { status: 'AwaitingResults', awaitingSince: new Date() },
            });
        }

        await createCharge(prisma, {
            clinicId, visitId: study.visitId, patientId: study.patientId,
            patientName: study.patientName,
            source: 'Study', sourceId: study.id,
            serviceId: study.serviceId ?? null,
            name: study.name, unitPrice: study.price,
            createdByName: study.orderedByName,
            // Tekshiruvni BAJARGAN emas, BUYURGAN shifokor: ulush buyurtmachiga
            doctorId: study.orderedById || null,
            doctorName: study.orderedByName || null,
        });

        res.json(study);
    });

    route('put', '/api/studies/:id', async (req, res, clinicId) => {
        if (!(await owns('diagnosticStudy', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { status, findings, conclusion, performedById, performedByName, price } = req.body;

        /* ─── NATIJA TO'LOVDAN KEYIN ──────────────────────────────

           Laboratoriyada bu to'siq bor edi (402), diagnostikada esa YO'Q:
           UZI xulosasini to'lovsiz yozib, chop etib berish mumkin edi va
           qator «To'lanmagan» bo'lib qolaverardi. Bemor natijani olib
           ketgach, pulni undirish deyarli imkonsiz.

           To'siq faqat NATIJAGA: holatni «Bajarilmoqda» ga o'tkazish,
           narxni tuzatish yoki bekor qilish — to'lovsiz ham mumkin. */
        /* QORALAMA TO'SIQSIZ (2026-11-29). Diagnost tavsifni bemor apparat
           ostida yotganda yozadi — ilgari to'lov bo'lmasa bu matn ham 402
           bilan qaytarilar va yo'qolardi. To'siq NATIJANI BERISHGA:
           «Tayyor» qilish yoki tayyor xulosani o'zgartirish. Chop etish
           ekranda to'lovgacha yopiq. */
        const current = await prisma.diagnosticStudy.findUnique({ where: { id: req.params.id }, select: { status: true } });
        const writesResult = status === 'Completed'
            || ((conclusion !== undefined || findings !== undefined) && current?.status === 'Completed');
        if (writesResult) {
            const gate = await unpaidGate(prisma, clinicId, 'Study', req.params.id);
            if (gate) {
                return res.status(402).json({
                    error: "Tekshiruv to'lanmagan. Bemorni kassaga yo'naltiring.",
                    ...gate,
                });
            }
        }
        /* NARX O'ZGARSA — KASSADAGI QATOR HAM. Ilgari faqat tekshiruvning
           o'zidagi raqam o'zgarardi, kassa esa eski summani undirardi.
           Puli olingan qatorga tegilmaydi: narxni tuzatish endi qaytarish
           orqali bo'ladi (409). Tekshiruv va qator bitta tranzaksiyada. */
        const newPrice = price !== undefined ? Math.max(0, som(Number(price) || 0)) : undefined;
        let result: any;
        try {
            result = await prisma.$transaction(async (tx: any) => {
                const before = await tx.diagnosticStudy.findUnique({ where: { id: req.params.id } });
                let chargeChanged = false;
                if (newPrice !== undefined && newPrice !== som(before.price || 0)) {
                    const paid = await tx.visitCharge.findMany({
                        where: { clinicId, ...paidChargeWhere('Study', before.id) },
                        select: { paidAmount: true },
                    });
                    if (paid.length) {
                        const c = paidConflict(paid);
                        throw new HttpError(409, c.error, { code: c.code });
                    }
                    const open = await tx.visitCharge.findMany({
                        where: { clinicId, source: 'Study', sourceId: before.id, status: 'Unpaid' },
                    });
                    for (const c of open) {
                        const total = som(Math.max(0, newPrice * (c.quantity || 1) - (c.discount || 0)));
                        const r = await tx.visitCharge.updateMany({
                            where: { id: c.id, status: 'Unpaid', paidAmount: { lt: 0.5 } },
                            data: total > 0
                                ? { unitPrice: newPrice, total }
                                : { unitPrice: newPrice, total: 0, status: 'Cancelled' },
                        });
                        if (r.count === 0) throw new HttpError(409, "Qator oradan to'landi — ro'yxatni yangilang", { code: 'CHARGE_CHANGED' });
                        chargeChanged = true;
                    }
                    /* Narx 0 bo'lgani uchun qator umuman ochilmagan tekshiruv —
                       endi narx paydo bo'ldi, kassaga ham tushadi. */
                    const anyActive = await tx.visitCharge.count({
                        where: { clinicId, source: 'Study', sourceId: before.id, status: { not: 'Cancelled' } },
                    });
                    if (anyActive === 0 && newPrice > 0) {
                        await createCharge(tx, {
                            clinicId, visitId: before.visitId, patientId: before.patientId,
                            patientName: before.patientName,
                            source: 'Study', sourceId: before.id,
                            serviceId: before.serviceId ?? null,
                            name: before.name, unitPrice: newPrice,
                            createdByName: before.orderedByName,
                            doctorId: before.orderedById || null,
                            doctorName: before.orderedByName || null,
                        });
                        chargeChanged = true;
                    }
                }
                const study = await tx.diagnosticStudy.update({
                    where: { id: req.params.id },
                    data: {
                        ...(status !== undefined && { status }),
                        ...(findings !== undefined && { findings }),
                        ...(conclusion !== undefined && { conclusion }),
                        ...(performedById !== undefined && { performedById }),
                        ...(performedByName !== undefined && { performedByName }),
                        ...(newPrice !== undefined && { price: newPrice }),
                        ...(status === 'Completed' && { performedAt: new Date() }),
                    },
                    include: { files: true },
                });
                return { study, chargeChanged };
            }, { timeout: 15000, maxWait: 10000 });
        } catch (e: any) {
            if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...(e.payload || {}) });
            throw e;
        }
        const study = result.study;
        if (result.chargeChanged) emitEvent(clinicId, 'charge.changed', { reason: 'study-price', studyId: study.id });
        emitEvent(clinicId, 'study.result', { studyId: study.id, patientId: study.patientId || null });
        res.json(study);
    });

    route('delete', '/api/studies/:id', async (req, res, clinicId) => {
        if (!(await owns('diagnosticStudy', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });

        /* TAYYOR XULOSA — tibbiy hujjat, o'chirilmaydi (2026-11-29). Ilgari
           narxi 0 bo'lgan tayyor xulosa rasmlari bilan birga istalgan
           shifokor qo'lida yo'qolishi mumkin edi. */
        const st = await prisma.diagnosticStudy.findUnique({ where: { id: req.params.id }, select: { status: true } });
        if (st?.status === 'Completed') {
            return res.status(409).json({ error: "Tayyor xulosani o'chirib bo'lmaydi", code: 'STUDY_COMPLETED' });
        }

        /* Puli olingan tekshiruv o'chirilmaydi (qisman to'langani ham) —
           avval kassada qaytarish. Tekshiruv FAYLLARDAN OLDIN: 409 bo'lsa
           rasmlar diskda joyida qolishi kerak. */
        const paid = await prisma.visitCharge.findMany({
            where: { clinicId, ...paidChargeWhere('Study', req.params.id) },
            select: { paidAmount: true },
        });
        if (paid.length) return res.status(409).json(paidConflict(paid));

        const files = await prisma.diagnosticFile.findMany({ where: { studyId: req.params.id } });
        try {
            await prisma.$transaction(async (tx: any) => {
                const cancelled = await cancelChargesBySource(tx, 'Study', req.params.id);
                if (cancelled.blocked > 0) {
                    const c = paidConflict(await tx.visitCharge.findMany({
                        where: { clinicId, ...paidChargeWhere('Study', req.params.id) },
                        select: { paidAmount: true },
                    }));
                    throw new HttpError(409, c.error, { code: c.code });
                }
                await tx.diagnosticStudy.delete({ where: { id: req.params.id } });
            }, { timeout: 15000, maxWait: 10000 });
        } catch (e: any) {
            if (e instanceof HttpError) return res.status(e.status).json({ error: e.message, ...(e.payload || {}) });
            throw e;
        }
        // Fayllar diskda ham qolib ketmasin — o'chirish muvaffaqiyatli bo'lgach
        for (const f of files) removeUploadedFile(f.url, uploadsDir);
        res.json({ success: true });
    });

    /** Tekshiruv rasmi (UZI surati, EKG lentasi va h.k.) */
    app.post('/api/studies/:id/files', auth, upload.single('photo'), async (req: any, res: any) => {
        try {
            const clinicId = getScopedClinicId(req);
            if (!clinicId) return res.status(400).json({ error: 'clinicId aniqlanmadi' });
            if (!req.file) return res.status(400).json({ error: 'Fayl yuborilmadi' });

            const study = await prisma.diagnosticStudy.findUnique({ where: { id: req.params.id } });
            if (!study || study.clinicId !== clinicId) {
                removeUploadedFile(`/uploads/${req.file.filename}`, uploadsDir);
                return res.status(403).json({ error: "Ruxsat yo'q" });
            }

            const file = await prisma.diagnosticFile.create({
                data: {
                    studyId: req.params.id,
                    url: `/uploads/${req.file.filename}`,
                    kind: (req.file.mimetype || '').startsWith('image/') ? 'image' : 'file',
                    caption: req.body?.caption || null,
                },
            });
            res.json(file);
        } catch (e: any) {
            console.error('[POST /api/studies/:id/files]', e.message);
            res.status(500).json({ error: e.message || 'Fayl yuklanmadi' });
        }
    });

    route('delete', '/api/study-files/:id', async (req, res, clinicId) => {
        const file = await prisma.diagnosticFile.findUnique({
            where: { id: req.params.id }, include: { study: true },
        });
        if (!file || file.study.clinicId !== clinicId) return res.status(403).json({ error: "Ruxsat yo'q" });
        removeUploadedFile(file.url, uploadsDir);
        await prisma.diagnosticFile.delete({ where: { id: req.params.id } });
        res.json({ success: true });
    });

    // ═══ STATSIONAR ══════════════════════════════════════════════════════════

    route('get', '/api/wards', async (req, res, clinicId) => {
        const items = await prisma.ward.findMany({
            /* O'chirilgan (arxivdagi) palata xaritada ham, yotqizishda ham yo'q */
            where: { clinicId, isActive: true },
            include: {
                beds: {
                    orderBy: { label: 'asc' },
                    include: {
                        admissions: {
                            where: { status: 'Active' },
                            select: { id: true, patientId: true, patientName: true, admittedAt: true },
                        },
                    },
                },
            },
            orderBy: { name: 'asc' },
        });
        res.json(items);
    });

    route('post', '/api/wards', async (req, res, clinicId) => {
        if (nurseDenied(req, res)) return;
        const { name, floor, kind, dailyRate, departmentId, bedCount } = req.body;
        if (!name) return res.status(400).json({ error: 'Nom majburiy' });
        const ward = await prisma.ward.create({
            data: {
                clinicId, name, floor: floor || null, kind: kind || 'Umumiy',
                dailyRate: Number(dailyRate) || 0, departmentId: departmentId || null,
                beds: { create: Array.from({ length: Number(bedCount) || 0 }, (_, i) => ({ label: `${i + 1}-koyka` })) },
            },
            include: { beds: true },
        });
        res.json(ward);
    });

    route('put', '/api/wards/:id', async (req, res, clinicId) => {
        if (!(await owns('ward', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { name, floor, kind, dailyRate, isActive, departmentId } = req.body;
        const ward = await prisma.ward.update({
            where: { id: req.params.id },
            data: {
                ...(name !== undefined && { name }),
                ...(floor !== undefined && { floor }),
                ...(kind !== undefined && { kind }),
                ...(dailyRate !== undefined && { dailyRate: Number(dailyRate) }),
                ...(isActive !== undefined && { isActive }),
                ...(departmentId !== undefined && { departmentId }),
            },
            include: { beds: true },
        });
        res.json(ward);
    });

    /* PALATANI O'CHIRISH (2026-12-18, egasining ro'yxati 8-band:
       «palatalarni stasionardan o'chirish funksiyasi»).

       · bemor yotgan palata — o'chirilmaydi (avval chiqarish yoki ko'chirish);
       · koykalarida hech qachon bemor yotmagan — butunlay o'chadi;
       · tarixi bor — ARXIVGA (isActive=false): xaritada, yotqizishda va
         koyka hisobida yo'q, lekin eski yotqizishlar o'z palatasini ko'rsatadi.
       Foydalanuvchi uchun ikkalasi ham bir xil — palata ro'yxatdan yo'qoladi. */
    route('delete', '/api/wards/:id', async (req, res, clinicId) => {
        if (nurseDenied(req, res)) return;
        if (!(await owns('ward', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const ward = await prisma.ward.findUnique({
            where: { id: req.params.id },
            include: { beds: { include: {
                admissions: { select: { id: true, status: true } },
                /* Ko'chirishda Admission.bedId yangi koykaga o'tadi — eski koyka
                   faqat ko'chirish yozuvida qoladi va o'chirilmaydi (FK) */
                _count: { select: { transferFrom: true, transferTo: true } },
            } } },
        });
        if (!ward || !ward.isActive) return res.status(404).json({ error: 'Palata topilmadi' });
        const lying = ward.beds.filter((b: any) => b.admissions.some((a: any) => a.status === 'Active'));
        if (lying.length) {
            return res.status(409).json({
                error: `Palatada bemor yotibdi (${lying.map((b: any) => b.label).join(', ')}) — avval chiqaring yoki boshqa palataga ko'chiring`,
                code: 'WARD_OCCUPIED',
            });
        }
        const hasHistory = ward.beds.some((b: any) =>
            b.admissions.length > 0 || b._count.transferFrom > 0 || b._count.transferTo > 0);
        if (hasHistory) {
            await prisma.$transaction([
                prisma.bed.updateMany({ where: { wardId: ward.id }, data: { status: 'Blocked' } }),
                prisma.ward.update({ where: { id: ward.id }, data: { isActive: false } }),
            ]);
            return res.json({ success: true, archived: true });
        }
        await prisma.$transaction([
            prisma.bed.deleteMany({ where: { wardId: ward.id } }),
            prisma.ward.delete({ where: { id: ward.id } }),
        ]);
        res.json({ success: true, archived: false });
    });

    route('get', '/api/admissions', async (req, res, clinicId) => {
        const { status, patientId } = req.query;
        const items = await prisma.admission.findMany({
            where: {
                clinicId,
                ...(status ? { status: String(status) } : {}),
                ...(patientId ? { patientId: String(patientId) } : {}),
            },
            include: {
                bed: { include: { ward: true } },
                rounds: { orderBy: { date: 'desc' } },
                medicationOrders: true,
            },
            orderBy: { admittedAt: 'desc' },
        });
        res.json(items);
    });

    route('post', '/api/admissions', async (req, res, clinicId) => {
        if (nurseDenied(req, res)) return;
        const { patientId, patientName, departmentId, doctorId, doctorName, bedId, reason, diagnosis, dailyRate } = req.body;
        if (!patientId) return res.status(400).json({ error: 'Bemor majburiy' });

        /* BITTA BEMOR — BITTA FAOL YOTISH.

           Ilgari faqat KOYKA tekshirilardi («Koyka band»), bemorning o'zi
           emas. Natijada bir bemorni ikkinchi koykaga ham yotqizish mumkin
           edi va bazada aynan shunday ikkita holat topildi: ikki bemor
           ikki koykada. Oqibati pulga tegadi — koyka-kun ikki marta
           hisoblanadi, bandlik soni esa yolg'on ko'rsatadi. */
        const openAdmission = await prisma.admission.findFirst({
            where: { clinicId, patientId, status: 'Active' },
            include: { bed: { include: { ward: true } } },
        });
        if (openAdmission) {
            const where = openAdmission.bed
                ? ` (${openAdmission.bed.ward?.name || '?'}, ${openAdmission.bed.label || '?'})`
                : '';
            return res.status(409).json({
                error: `Bemor allaqachon yotibdi${where}. Avval chiqaring, keyin yangi yotqizing.`,
                code: 'PATIENT_ALREADY_ADMITTED',
                admissionId: openAdmission.id,
            });
        }

        // Koyka band bo'lmasligi kerak — aks holda ikki bemor bir koykada qoladi
        if (bedId) {
            const bed = await prisma.bed.findUnique({ where: { id: bedId }, include: { ward: true } });
            if (!bed || bed.ward.clinicId !== clinicId) return res.status(400).json({ error: 'Koyka topilmadi' });
            if (bed.status === 'Occupied') return res.status(409).json({ error: 'Koyka band' });
            if (!bed.ward.isActive) return res.status(409).json({ error: "Bu palata o'chirilgan" });
        }

        const admission = await prisma.admission.create({
            data: {
                clinicId, patientId, patientName: patientName || '',
                departmentId: departmentId || null,
                doctorId: doctorId || null, doctorName: doctorName || null,
                bedId: bedId || null, reason: reason || null, diagnosis: diagnosis || null,
                dailyRate: Number(dailyRate) || 0,
                lastChargedDate: nowDate(),
            },
            include: { bed: { include: { ward: true } } },
        });
        if (bedId) await prisma.bed.update({ where: { id: bedId }, data: { status: 'Occupied' } });
        res.json(admission);
    });

    route('put', '/api/admissions/:id', async (req, res, clinicId) => {
        const existing = await owns('admission', req.params.id, clinicId);
        if (!existing) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { diagnosis, doctorId, doctorName, dailyRate, bedId } = req.body;

        if (bedId !== undefined && bedId !== existing.bedId) {
            if (bedId) {
                const bed = await prisma.bed.findUnique({ where: { id: bedId }, include: { ward: true } });
                if (!bed || bed.ward.clinicId !== clinicId) return res.status(400).json({ error: 'Koyka topilmadi' });
                if (bed.status === 'Occupied') return res.status(409).json({ error: 'Koyka band' });
                if (!bed.ward.isActive) return res.status(409).json({ error: "Bu palata o'chirilgan" });
                await prisma.bed.update({ where: { id: bedId }, data: { status: 'Occupied' } });
            }
            if (existing.bedId) await prisma.bed.update({ where: { id: existing.bedId }, data: { status: 'Free' } });
        }

        const admission = await prisma.admission.update({
            where: { id: req.params.id },
            data: {
                ...(diagnosis !== undefined && { diagnosis }),
                ...(doctorId !== undefined && { doctorId }),
                ...(doctorName !== undefined && { doctorName }),
                ...(dailyRate !== undefined && { dailyRate: Number(dailyRate) }),
                ...(bedId !== undefined && { bedId: bedId || null }),
            },
            include: { bed: { include: { ward: true } } },
        });
        res.json(admission);
    });

    /** Chiqarish — koyka bo'shaydi */
    route('post', '/api/admissions/:id/discharge', async (req, res, clinicId) => {
        if (nurseDenied(req, res)) return;
        const existing = await owns('admission', req.params.id, clinicId);
        if (!existing) return res.status(403).json({ error: "Ruxsat yo'q" });
        if (existing.status === 'Discharged') return res.status(400).json({ error: 'Allaqachon chiqarilgan' });

        /* KOYKA HAQI — CHIQARISHNING O'ZIDA, ROLDAN QAT'I NAZAR.

           Ilgari buni ekran qilardi: avval `charge-bed-days`, keyin
           `discharge`. Lekin `charge-bed-days` shifokorga YOPIQ (403), va
           ekran xatoni yutardi — shifokor chiqargan bemorning oxirgi kunlari
           hisobga tushmay qolardi. Chiqarish esa shifokorga ochiq.

           Hisob qarz tekshiruvidan OLDIN: «qancha qarz» degan savol
           yozilmagan kunlarsiz yolg'on bo'lardi. Qayta chaqirish xavfsiz —
           `chargeBedDays` idempotent (yozilgan kun qayta yozilmaydi). */
        const userName = (req as any).user?.name || null;
        await chargeBedDays(prisma, existing.id, userName);

        /* QARZ BILAN CHIQARISH.
           Taqiqlamaymiz: bemorni pul uchun ushlab turish — tibbiy ham,
           huquqiy ham to'g'ri emas. Lekin JIMGINA ham o'tkazmaymiz: qarz
           bo'lsa chiqarish `confirmDebt: true` ni talab qiladi, ya'ni
           odam ataylab tasdiqlaydi va bu qaror uning qo'lida bo'ladi
           (GAP-ANALYSIS, 3-sahna, 10-band). */
        if (!req.body?.confirmDebt) {
            const open = await prisma.visitCharge.findMany({
                where: { clinicId, admissionId: existing.id, status: 'Unpaid' },
                select: { total: true, paidAmount: true },
            });
            const due = Math.round(open.reduce((s: number, c: any) => s + (c.total - (c.paidAmount || 0)), 0));
            if (due > 0) {
                return res.status(409).json({
                    error: `Yotish bo'yicha to'lanmagan qarz: ${due}`,
                    due,
                    count: open.length,
                    needsConfirm: true,
                });
            }
        }

        /* Epikrizning to'rt qismi (migratsiya 0019). `dischargeSummary`
           hamon qabul qilinadi — eski mijoz buzilmaydi va eski yotishlarning
           matni joyida qoladi. */
        const b = req.body || {};
        const admission = await prisma.admission.update({
            where: { id: req.params.id },
            data: {
                status: 'Discharged',
                dischargedAt: new Date(),
                dischargeSummary: b.dischargeSummary || null,
                admissionDiagnosis: b.admissionDiagnosis || existing.admissionDiagnosis || null,
                finalDiagnosis: b.finalDiagnosis || null,
                treatmentGiven: b.treatmentGiven || null,
                recommendations: b.recommendations || null,
            },
        });
        if (existing.bedId) await prisma.bed.update({ where: { id: existing.bedId }, data: { status: 'Cleaning' } });

        /* Yarim tun chegarasi: hisob 23:59 da, chiqarish 00:00 dan keyin
           bo'lsa, chiqarilgan kun yozilmay qolardi. Endi hisob
           `dischargedAt` gacha — yozilgan kunlar takrorlanmaydi. */
        await chargeBedDays(prisma, existing.id, userName);
        res.json(admission);
    });

    route('post', '/api/admissions/:id/rounds', async (req, res, clinicId) => {
        const adm = await owns('admission', req.params.id, clinicId);
        if (!adm) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { date, doctorId, doctorName, vitalSigns, notes, plan } = req.body;
        const round = await prisma.inpatientRound.create({
            data: {
                admissionId: req.params.id, date: date || nowDate(),
                doctorId: doctorId || null, doctorName: doctorName || null,
                vitalSigns: vitalSigns ? JSON.stringify(vitalSigns) : null,
                notes: notes || null, plan: plan || null,
            },
        });

        /* Ko'rsatkichlar QO'SHIMCHA ravishda `VitalSign` ga yoziladi
           (migratsiya 0017). JSON maydon joyida qoladi: eski ekranlar
           ilgarigidek o'qiydi, harorat grafigi esa yangi jadvaldan quriladi.
           Xato bo'lsa obhod yozuvi baribir saqlanib qoladi. */
        try {
            const map: Record<string, string> = {
                temp: 'Temp', temperature: 'Temp',
                bpSys: 'BpSys', systolic: 'BpSys',
                bpDia: 'BpDia', diastolic: 'BpDia',
                pulse: 'Pulse', heartRate: 'Pulse',
                weight: 'Weight', height: 'Height',
                spo2: 'SpO2', oxygen: 'SpO2',
            };
            const units: Record<string, string> = {
                Temp: '°C', BpSys: 'mmHg', BpDia: 'mmHg', Pulse: 'urish/min',
                Weight: 'kg', Height: 'sm', SpO2: '%',
            };
            for (const [key, raw] of Object.entries(vitalSigns || {})) {
                const kind = map[key];
                /* Bo'sh maydon — o'lchov EMAS. Ilgari `Number('') === 0` bo'lib, harorat
                   varag'iga «0°» yozilardi va grafik pastga qulardi (2026-11-29). */
                if (raw === null || raw === undefined || String(raw).trim() === '') continue;
                const value = Number(String(raw).replace(',', '.'));
                if (!kind || !isFinite(value) || value <= 0) continue;
                await prisma.vitalSign.create({
                    data: {
                        clinicId, patientId: adm.patientId,
                        admissionId: adm.id,
                        kind, value, unit: units[kind] || null,
                        measuredByName: doctorName || (req as any).user?.name || null,
                    },
                });
            }
        } catch (e: any) {
            console.error("Obhod ko'rsatkichlarini yozib bo'lmadi:", e?.message || e);
        }

        res.json(round);
    });

    route('post', '/api/admissions/:id/medications', async (req, res, clinicId) => {
        if (!(await owns('admission', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { medicationId, name, dosage, route: adminRoute, frequency, startDate, endDate } = req.body;
        if (!name) return res.status(400).json({ error: 'Dori nomi majburiy' });
        const order = await prisma.medicationOrder.create({
            data: {
                admissionId: req.params.id, medicationId: medicationId || null, name,
                dosage: dosage || null, route: adminRoute || null, frequency: frequency || null,
                startDate: startDate || nowDate(), endDate: endDate || null,
            },
        });
        res.json(order);
    });

    // ═══ RETSEPT ═════════════════════════════════════════════════════════════

    route('get', '/api/prescriptions', async (req, res, clinicId) => {
        const { patientId } = req.query;
        const items = await prisma.prescription.findMany({
            where: { clinicId, ...(patientId ? { patientId: String(patientId) } : {}) },
            include: { items: true },
            orderBy: { createdAt: 'desc' },
        });
        res.json(items);
    });

    route('post', '/api/prescriptions', async (req, res, clinicId) => {
        const { patientId, patientName, visitId, doctorId, doctorName, date, notes, items } = req.body;
        if (!patientId) return res.status(400).json({ error: 'Bemor majburiy' });
        const list: any[] = Array.isArray(items) ? items : [];

        /* ALLERGIYA (2026-11-26). Ekran ogohlantiradi; server ham tekshiradi —
           eski ekran, to'plam yoki boshqa yo'l tekshiruvni chetlab o'tmasin.
           To'xtatmaydi: shifokor «Baribir yozish» desa (`allergyAck`) yoziladi,
           kim qachon o'tkazgani jurnalga va retsept izohiga tushadi. */
        const allergies = await prisma.patientAllergy.findMany({
            where: { patientId: String(patientId), clinicId, isActive: true },
            select: { substance: true, severity: true, isActive: true },
        });
        /* Ombordagi dori bo'lsa — uning ta'sir etuvchi moddasi ham (ekran ham
           shunday solishtiradi; savdo nomi allergiyani ko'rsatmasligi mumkin) */
        const medIds = list.map((i: any) => i?.medicationId).filter(Boolean).map(String);
        const meds = medIds.length
            ? await prisma.inventoryItem.findMany({ where: { id: { in: medIds }, clinicId }, select: { id: true, activeIngredient: true } })
            : [];
        const ingredientOf = (id: any) => meds.find((m: any) => m.id === id)?.activeIngredient || null;
        const hits = list.flatMap((i: any) => checkDrugAllergy(String(i?.name || ''), allergies, ingredientOf(i?.medicationId))
            .map(h => ({ drug: String(i.name), ack: !!i.allergyAck, reason: i.allergyReason ? String(i.allergyReason).replace(/\s+/g, ' ').trim().slice(0, 120) : null, ...h })));
        const unacked = hits.filter(h => !h.ack);
        if (unacked.length) {
            return res.status(409).json({
                error: `Bemorda allergiya bor: ${unacked.map(h => `${h.drug} ↔ ${h.allergy}`).join('; ')}`,
                code: 'ALLERGY', hits: unacked,
            });
        }
        const overrideNote = hits.length
            ? `${ALLERGY_OVERRIDE_PREFIX} ${hits.map(h => `${h.drug} ↔ ${h.allergy}${h.reason ? ` (${h.reason})` : ''}`).join('; ')}`
            : null;

        const rx = await prisma.prescription.create({
            data: {
                clinicId, patientId, patientName: patientName || '',
                visitId: visitId || null, doctorId: doctorId || null, doctorName: doctorName || null,
                date: date || nowDate(), notes: [notes, overrideNote].filter(Boolean).join('\n') || null,
                items: {
                    create: list.map((i: any) => ({
                        medicationId: i.medicationId || null, name: i.name,
                        dosage: i.dosage || null, frequency: i.frequency || null,
                        durationDays: i.durationDays ? Number(i.durationDays) : null,
                        instructions: i.instructions || null,
                        mealTiming: ['before', 'with', 'after'].includes(i.mealTiming) ? i.mealTiming : null,
                    })),
                },
            },
            include: { items: true },
        });
        if (hits.length) {
            logAccess(prisma, req, { action: 'Create', entityType: 'AllergyOverride', entityId: rx.id, patientId: String(patientId), clinicId });
        }
        res.json(rx);
    });

    route('delete', '/api/prescriptions/:id', async (req, res, clinicId) => {
        if (!(await owns('prescription', req.params.id, clinicId))) return res.status(403).json({ error: "Ruxsat yo'q" });
        await prisma.prescription.delete({ where: { id: req.params.id } });
        res.json({ success: true });
    });

    // ═══ OMBOR: PARTIYA VA MUDDAT ════════════════════════════════════════════

    route('get', '/api/inventory/:id/batches', async (req, res, clinicId) => {
        const item = await owns('inventoryItem', req.params.id, clinicId);
        if (!item) return res.status(403).json({ error: "Ruxsat yo'q" });
        const batches = await prisma.inventoryBatch.findMany({
            where: { itemId: req.params.id },
            orderBy: { expiryDate: 'asc' },
        });
        res.json(batches);
    });

    route('post', '/api/inventory/:id/batches', async (req, res, clinicId) => {
        const item = await owns('inventoryItem', req.params.id, clinicId);
        if (!item) return res.status(403).json({ error: "Ruxsat yo'q" });
        const { batchNumber, expiryDate, quantity, cost } = req.body;
        const qty = Number(quantity) || 0;

        /* YAGONA JURNAL INVARIANTI (migratsiya 0028).

           Bu yerda ilgari ikkita amal bor edi: partiya yaratilardi va
           `item.quantity` oshirilardi — lekin `StockMovement` YOZILMASDI.
           0028 dan keyin qoldiq harakatlar yig'indisiga teng bo'lishi
           shart, ya'ni har partiya kirimi jimgina invariantni buzardi.
           Yaxlitlik tekshiruvi buni «item invarianti» xatosi deb
           ko'rsatadi.

           Ikkinchi kamchiligi: uchta amal alohida edi — o'rtada uzilsa
           partiya yaratilib, qoldiq oshmay qolardi. Endi tranzaksiyada,
           `/stock-movements/in` bilan bir xil tartibda. */
        const batch = await prisma.$transaction(async (tx: any) => {
            const created = await tx.inventoryBatch.create({
                data: {
                    itemId: req.params.id, batchNumber: batchNumber || null,
                    expiryDate: expiryDate || null, quantity: qty, cost: Number(cost) || 0,
                },
            });
            if (qty > 0) {
                await tx.stockMovement.create({
                    data: {
                        clinicId, itemId: req.params.id, batchId: created.id,
                        type: 'In', quantity: qty, reason: 'Purchase',
                        note: batchNumber ? `Partiya ${batchNumber}` : null,
                        userName: req.user?.name || null,
                    },
                });
                await tx.inventoryItem.update({
                    where: { id: req.params.id },
                    data: { quantity: { increment: qty } },
                });
            }
            return created;
        }, { timeout: 15000, maxWait: 10000 });

        res.json(batch);
    });

    /** Muddati o'tgan yoki yaqinlashgan partiyalar — Ombor sahifasidagi ogohlantirish */
    route('get', '/api/inventory-expiring', async (req, res, clinicId) => {
        const days = Number(req.query.days) || 60;
        // Chegara ham Toshkent kuni bo'yicha: expiryDate matn sifatida saqlanadi
        const limit = tashkentDateStr(days);
        const batches = await prisma.inventoryBatch.findMany({
            where: {
                quantity: { gt: 0 },
                expiryDate: { not: null, lte: limit },
                item: { clinicId },
            },
            include: { item: true },
            orderBy: { expiryDate: 'asc' },
        });
        const today = nowDate();
        res.json(batches.map((b: any) => ({
            ...b,
            expired: !!b.expiryDate && b.expiryDate < today,
        })));
    });

    console.log("✅ Ko'p profil endpointlari ulandi");
}

/* ─── Shablon chegaralari (migratsiya 0031) ──────────────────────────────── */

/* `ageFromDob` shu faylning yuqorisida allaqachon bor (tahlil normasi
   uchun yozilgan) — shablon chegarasi ham o'shani ishlatadi. */

/** Faqat 'Male' yoki 'Female'; qolgani `null` — «hammaga mos». */
function normalizeGender(v: any): string | null {
    const s = String(v ?? '').trim();
    return s === 'Male' || s === 'Female' ? s : null;
}

/** Yosh chegarasi: 0–130 oralig'idagi butun son yoki `null`. */
function normalizeAge(v: any): number | null {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n)) return null;
    const i = Math.trunc(n);
    return i >= 0 && i <= 130 ? i : null;
}

function safeParse<T>(raw: string | null, fallback: T): T {
    try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
}
