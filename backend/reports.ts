/* ─────────────────────────────────────────────────────────────────────────────
   XClinic — moliyaviy hisobot.

   denta7 dagi hisobot stomatologiya uchun edi: bitta shifokorlar kesimi va
   laboratoriya XARAJAT sifatida (protezni tashqi laboratoriyaga yasatasiz).
   Ko'p profilli klinikada ikkalasi ham noto'g'ri:

   - Asosiy savol "qaysi bo'lim qancha keltirdi" — bo'lim o'lchovi shart.
   - Laboratoriya o'zimizniki, u DAROMAD keltiradi, xarajat emas.

   Daromad `VisitCharge` dan olinadi — bu haqiqiy tushum daftari: kim nima
   buyurdi, qancha, to'landimi. `Transaction` esa kassa harakati bo'lib qoladi.
   ───────────────────────────────────────────────────────────────────────────── */

import { actsAs } from './permissions';
import type express from 'express';
import { som } from './money';
import { tashkentDateStr, tashkentMonthStart, tashkentRangeBounds, TASHKENT_OFFSET_MS } from './tashkentTime';
import { financialSnapshot } from './snapshot';
import { pickRate, chargeRateTarget } from './payroll';
import { patientReport } from './patientVisits';
import { previousPeriod } from './period';
import { serviceReport, recipeCostByService, catalogMatcher, chargeDepartmentId, periodChargesWhere } from './serviceReport';
import { loadPaidSplit } from './paidSplit';

/* ─── XARAJATNI QAYSI HISOB QABUL QILADI ───────────────────────────────────
   'Lab' — meros toifa. denta7 da laboratoriya tashqi pudratchi edi va unga
   to'lov haqiqiy xarajat edi. Bu yerda laboratoriya O'Z bo'limimiz va
   daromad keltiradi: uni yana xarajat deb yozish bir pulni ikki marta
   yeydi.

   Qoida BITTA joyda turadi: umumiy hisobot ham, bo'limlar hisoboti ham
   shundan o'qiydi. Ilgari faqat umumiy hisobot istisno qilardi. */
export const isCountedExpense = (category: string): boolean => category !== 'Lab';

/** Kassaga va hisobotga tushadigan xarajat — faqat TASDIQLANGANI (migratsiya
 *  0048). Tasdiq kutayotgan va rad etilgani hech qayerda sanalmaydi. Har bir
 *  xarajat o'qilishi shu shartdan o'tadi: kassa, hisobotlar, byudjet, AI. */
export const BOOKED_EXPENSE = { status: 'Approved' } as const;

/** Bo'limlar bo'yicha xarajat — Hisobot → Bo'limlar bilan AYNAN bir qoida
 *  (byudjetdagi «sarflandi» o'sha son bilan bir xil bo'lsin). */
export async function departmentExpenseTotals(prisma: any, clinicId: string, from: string, to: string): Promise<Map<string | null, number>> {
    const rows = await prisma.expense.findMany({
        where: { clinicId, date: { gte: from, lte: to }, ...BOOKED_EXPENSE },
        select: { amount: true, departmentId: true, category: true },
    });
    const out = new Map<string | null, number>();
    for (const e of rows) {
        if (!isCountedExpense(e.category)) continue;
        const k = e.departmentId || null;
        out.set(k, round(out.get(k) || 0) + (e.amount || 0));
    }
    for (const [k, v] of out) out.set(k, round(v));
    return out;
}

type Deps = {
    prisma: any;
    authenticateToken: any;
    getScopedClinicId: (req: any) => string | null;
};

/* Pul — BUTUN so'm, `money.ts` dagi yagona qoida. Ilgari bu yerda
   o'zining nusxasi turardi va modullar orasida aniqlik farq qilardi. */
const round = som;
const today = () => tashkentDateStr();

const monthStart = () => tashkentMonthStart();

/** `Date` ni Toshkent kunining `YYYY-MM-DD` ko'rinishiga o'giradi */
const toTashkentDay = (d: Date) =>
    new Date(d.getTime() + TASHKENT_OFFSET_MS).toISOString().split('T')[0];

/** Manba turlarining o'zbekcha nomi — hisobot sarlavhalarida ishlatiladi */
const SOURCE_LABELS: Record<string, string> = {
    Service: 'Xizmatlar',
    Lab: 'Laboratoriya',
    Study: 'Diagnostika',
    Medication: 'Dorilar',
    Bed: 'Statsionar',
    Other: 'Boshqa',
};

export function registerReportRoutes(app: express.Express, deps: Deps) {
    const { prisma, authenticateToken: auth, getScopedClinicId } = deps;

    const route = (method: 'get' | 'post', path: string,
        handler: (req: any, res: any, clinicId: string) => Promise<any>) => {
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

    /**
     * Asosiy moliyaviy hisobot.
     *
     * Har bir hisob qatori qaysi bo'limga tegishli ekanini qabul orqali topamiz;
     * qabulsiz qatorlar (to'g'ridan-to'g'ri kelgan bemor) "Bo'limsiz" ga tushadi.
     */
    route('get', '/api/reports/summary', async (req, res, clinicId) => {
        const from = String(req.query.from || monthStart());
        const to = String(req.query.to || today());
        res.json(await summaryReport(prisma, clinicId, from, to));
    });

    /** Qarzdorlar — bemor bo'yicha, davrga bog'liq emas */
    route('get', '/api/reports/debtors', async (req, res, clinicId) => {
        const groups = await debtorGroups(prisma, clinicId);
        const byPatient = new Map<string, any>(groups.map((g: any) => [g.patientId || `noname:${g.patientName}`, g]));

        /* Telefon — egasi qarzdorga shu yerdan qo'ng'iroq qiladi (Moliya
           rejasi 7). Bitta so'rov, bemor sonicha emas. */
        /* Faqat egaga: bu manzilni Bemorlar va xabar oynasi ham chaqiradi —
           hamshira yoki laborantga telefon shu yo'l bilan ketmasin. */
        const perms = (req as any).perms;
        const isOwner = (req as any).user?.role === 'CLINIC_ADMIN'
            || (!!perms?.menu('dashboard') && !!perms?.flag('patients', 'phone'));
        const ids = isOwner ? Array.from(byPatient.values()).map(g => g.patientId).filter(Boolean) : [];
        const phones = ids.length
            ? await prisma.patient.findMany({ where: { clinicId, id: { in: ids } }, select: { id: true, phone: true } })
            : [];
        const phoneOf = new Map(phones.map((p: any) => [p.id, p.phone || null]));

        const list = Array.from(byPatient.values())
            .map(g => ({ ...g, phone: g.patientId ? phoneOf.get(g.patientId) || null : null }))
            .sort((a, b) => b.due - a.due);
        res.json({ total: round(list.reduce((s, g) => s + g.due, 0)), patients: list });
    });

    /* ═══ RELIZ 5: uch hisobot ════════════════════════════════════════════════

       Uchtasi ham bitta savolga javob beradi: PUL QAYERGA KETDI. Hozir
       hisobotda faqat umumiy tushum bor, ya'ni "nima uchun bu oy kam
       chiqdi" degan savolga javob yo'q. */

    /** Faqat klinika egasi ko'radigan hisobotlar */
    const ownerOnly = (req: any, res: any) => {
        if (!actsAs(req, 'CLINIC_ADMIN')) {
            res.status(403).json({ error: "Ruxsat yo'q" });
            return false;
        }
        return true;
    };

    /** `from`/`to` — YYYY-MM-DD; berilmasa shu oy boshidan bugungacha */
    const period = (req: any) => {
        const from = String(req.query.from || monthStart());
        const to = String(req.query.to || today());
        return { from, to };
    };

    const WRITEOFF_REASONS: Record<string, string> = {
        Expired: 'Muddati o\'tgan',
        Damaged: 'Buzilgan',
        Inventory: 'Inventarizatsiya',
        Service: 'Xizmatga ishlatilgan',
        Manual: 'Qo\'lda',
        Purchase: 'Kirim',
    };

    /**
     * CHIQIMLAR: nima behuda ketdi.
     *
     * Nima uchun kerak. Ombor ekranida qoldiq ko'rinadi, lekin "oyda 4 mln
     * so'mlik dori muddati o'tib tashlandi" degan raqam hech qayerda yo'q
     * (GAP-ANALYSIS B71). Bu esa aynan boshqarish qarori chiqadigan raqam.
     *
     * Xizmatga ishlatilgan material ham ko'rsatiladi, lekin ALOHIDA: u
     * behuda ketmagan, u tushum keltirgan.
     */
    route('get', '/api/reports/writeoffs', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);
        const { start, end } = tashkentRangeBounds(from, to);

        const moves = await prisma.stockMovement.findMany({
            where: {
                clinicId,
                quantity: { lt: 0 },
                createdAt: { gte: start, lte: end },
            },
            include: {
                item: { select: { id: true, name: true, unit: true, price: true } },
                batch: { select: { cost: true } },
            },
            orderBy: { createdAt: 'desc' },
        });

        const byReason = new Map<string, { reason: string; label: string; qty: number; cost: number; count: number }>();
        const byItem = new Map<string, { itemId: string; name: string; unit: string | null; qty: number; cost: number }>();
        let totalCost = 0, serviceCost = 0, wasteCost = 0;

        for (const m of moves) {
            const qty = Math.abs(m.quantity || 0);
            /* Zarar TANNARXDA hisoblanadi, sotish narxida emas: yo'qolgan
               tovarning qiymati — uni sotib olishga ketgan pul. Partiya
               tannarxi bo'lmasa pozitsiya narxiga tushamiz. */
            const unit = m.batch?.cost ?? m.item?.price ?? 0;
            const cost = round(qty * unit);
            totalCost = round(totalCost + cost);
            if (m.reason === 'Service') serviceCost = round(serviceCost + cost);
            else wasteCost = round(wasteCost + cost);

            const rk = String(m.reason || 'Manual');
            if (!byReason.has(rk)) {
                byReason.set(rk, { reason: rk, label: WRITEOFF_REASONS[rk] || rk, qty: 0, cost: 0, count: 0 });
            }
            const r = byReason.get(rk)!;
            r.qty = round(r.qty + qty); r.cost = round(r.cost + cost); r.count++;

            const ik = m.itemId;
            if (!byItem.has(ik)) {
                byItem.set(ik, { itemId: ik, name: m.item?.name || '—', unit: m.item?.unit || null, qty: 0, cost: 0 });
            }
            const it = byItem.get(ik)!;
            it.qty = round(it.qty + qty); it.cost = round(it.cost + cost);
        }

        res.json({
            from, to,
            totalCost, serviceCost, wasteCost,
            byReason: Array.from(byReason.values()).sort((a, b) => b.cost - a.cost),
            byItem: Array.from(byItem.values()).sort((a, b) => b.cost - a.cost).slice(0, 50),
            movementCount: moves.length,
        });
    });

    /**
     * SHIFOKORLAR: kim qancha keltirdi.
     *
     * Daromad `VisitCharge` dan olinadi va qatorning O'Z shifokoriga yoziladi
     * (`doctorId`, migratsiya 0007). Ilgari to'lov chekka bog'langan edi va
     * bitta chekdagi bir necha shifokorning ishi bittasiga yozilardi (C11).
     *
     * "Hisoblangan ulush" — DoctorServiceRate bo'yicha, stavka yo'q bo'lsa
     * `Doctor.percentage`.
     */
    route('get', '/api/reports/doctors', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);

        const bounds = tashkentRangeBounds(from, to);
        const [charges, doctors, rates, payments] = await Promise.all([
            prisma.visitCharge.findMany({
                where: {
                    clinicId,
                    status: { not: 'Cancelled' },
                    OR: [
                        { visit: { date: { gte: from, lte: to } } },
                        // Qabulsiz qatorlar (statsionar, to'g'ridan-to'g'ri xizmat)
                        { visitId: null, createdAt: { gte: bounds.start, lte: bounds.end } },
                    ],
                },
                select: {
                    doctorId: true, doctorName: true, serviceId: true, source: true,
                    total: true, paidAmount: true, patientId: true, visitId: true,
                },
            }),
            prisma.doctor.findMany({
                where: { clinicId, status: { not: 'Deleted' } },
                select: { id: true, firstName: true, lastName: true, percentage: true, departmentId: true },
            }),
            prisma.doctorServiceRate.findMany({ where: { clinicId } }),
            /* Hisoblangan ulush AYNAN vedomost bilan bir xil manbadan
               olinadi — `ChargePayment`, ya'ni pul kirgan payt (payroll.ts,
               computePayroll). Ilgari bu yerda `paidAmount` bo'yicha
               hisoblangan edi va ikki ekranda IKKI XIL raqam chiqishi
               mumkin edi: qisman to'lov va boshqa oyda to'langan qarz
               ikkisida boshqacha tushardi. */
            prisma.chargePayment.findMany({
                where: { clinicId, createdAt: { gte: bounds.start, lte: bounds.end } },
                include: {
                    charge: {
                        select: {
                            doctorId: true, serviceId: true, status: true,
                            visit: { select: { departmentId: true } },
                            service: { select: { departmentId: true, categoryId: true } },
                        },
                    },
                },
            }),
        ]);

        /* Stavka tanlash `payroll.ts` dan — VEDOMOST BILAN BIR XIL
           funksiya. Ilgari bu yerda uning qatorma-qator nusxasi turardi
           (`rateFor`) va ikkalasi ayri ketishi mumkin edi: bitta joyda
           tuzatilgan xato ikkinchisida qolib, hisobot va vedomost bitta
           shifokor uchun boshqa-boshqa foiz ko'rsatardi. */

        const rows = new Map<string, any>();
        const UNASSIGNED = 'unassigned';

        for (const c of charges) {
            const key = c.doctorId || UNASSIGNED;
            if (!rows.has(key)) {
                const doc = doctors.find((d: any) => d.id === c.doctorId);
                rows.set(key, {
                    doctorId: c.doctorId || null,
                    name: doc ? `${doc.lastName} ${doc.firstName}` : (c.doctorName || 'Belgilanmagan'),
                    departmentId: doc?.departmentId || null,
                    revenue: 0, paid: 0, due: 0, accrued: 0,
                    chargeCount: 0, patients: new Set<string>(), visits: new Set<string>(),
                    bySource: {} as Record<string, number>,
                });
            }
            const r = rows.get(key);
            /* Bitta qabul — bitta chek; qabulsiz qator o'zi alohida chek */
            r.visits.add(c.visitId || `line:${key}:${r.chargeCount}`);
            const paid = round(c.paidAmount || 0);
            r.revenue = round(r.revenue + c.total);
            r.paid = round(r.paid + paid);
            r.due = round(r.due + (c.total - paid));
            r.chargeCount++;
            if (c.patientId) r.patients.add(c.patientId);
            r.bySource[c.source] = round((r.bySource[c.source] || 0) + c.total);

        }

        /* Ulush — to'lovlar bo'yicha. Qaytarish manfiy summa bilan yotadi,
           ya'ni ulush o'zi kamayadi. */
        for (const p of payments) {
            const c = p.charge;
            if (!c?.doctorId || c.status === 'Cancelled') continue;
            if (!rows.has(c.doctorId)) {
                const doc = doctors.find((d: any) => d.id === c.doctorId);
                rows.set(c.doctorId, {
                    doctorId: c.doctorId,
                    name: doc ? `${doc.lastName} ${doc.firstName}` : 'Belgilanmagan',
                    departmentId: doc?.departmentId || null,
                    revenue: 0, paid: 0, due: 0, accrued: 0,
                    chargeCount: 0, patients: new Set<string>(), visits: new Set<string>(),
                    bySource: {} as Record<string, number>,
                });
            }
            const r = rows.get(c.doctorId);
            const doc = doctors.find((d: any) => d.id === c.doctorId);
            const { percent } = pickRate(
                rates, c.doctorId, chargeRateTarget(c, doc), doc?.percentage ?? 0,
            );
            r.accrued = round(r.accrued + (p.amount || 0) * (percent / 100));
        }
        // Manfiy ulush ko'rsatilmaydi — payroll bilan bir xil qoida
        for (const r of rows.values()) r.accrued = Math.max(0, round(r.accrued));

        const list = Array.from(rows.values())
            .map((r: any) => ({
                ...r,
                patientCount: r.patients.size,
                /* O'RTACHA CHEK = bir qabulga to'g'ri keladigan summa (2026-11-23).
                   Ilgari xizmat QATORI bo'yicha bo'linardi: uch xizmatli bitta
                   qabul «uchta chek» bo'lib, chek uch baravar kichik chiqardi.
                   `/compare` ham shu qoida bilan. */
                avgCheck: r.visits.size > 0 ? round(r.revenue / r.visits.size) : 0,
                patients: undefined,
                visits: undefined,
            }))
            .sort((a, b) => b.revenue - a.revenue);

        res.json({
            from, to,
            totals: {
                revenue: round(list.reduce((s, r) => s + r.revenue, 0)),
                paid: round(list.reduce((s, r) => s + r.paid, 0)),
                due: round(list.reduce((s, r) => s + r.due, 0)),
                accrued: round(list.reduce((s, r) => s + r.accrued, 0)),
            },
            doctors: list,
        });
    });

    /** XIZMATLAR — har xizmat: soni, summa, chegirma, material (`serviceReport.ts`) */
    route('get', '/api/reports/services', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);
        res.json(await serviceReport(prisma, clinicId, from, to));
    });

    /**
     * BO'LIMLAR: daromad, xarajat, foyda, koyka bandligi.
     *
     * Xarajat `Expense.departmentId` dan olinadi (migratsiya 0022). Bo'limsiz
     * xarajatlar ALOHIDA qatorda: ularni bo'limlarga taqsimlash — soxta
     * aniqlik, chunki taqsimlash qoidasini klinika o'zi belgilaydi.
     */
/* BO'LIM BYUDJETI (2026-11-26, migratsiya 0048). Faqat byudjeti belgilangan
       bo'limlar; «sarflandi» — Bo'limlar hisobotidagi xarajat bilan bitta
       funksiya (`departmentExpenseTotals`). Oy — YYYY-MM, bo'lmasa joriy. */
    route('get', '/api/reports/department-budget', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const raw = String(req.query.month || '');
        const now = new Date(Date.now() + 5 * 3600e3);
        const month = /^\d{4}-\d{2}$/.test(raw) ? raw : now.toISOString().slice(0, 7);
        const [y, m] = month.split('-').map(Number);
        const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const from = `${month}-01`, to = `${month}-${String(last).padStart(2, '0')}`;
        const [departments, spent] = await Promise.all([
            prisma.department.findMany({
                where: { clinicId, monthlyBudget: { gt: 0 } },
                select: { id: true, name: true, color: true, monthlyBudget: true, sortOrder: true },
                orderBy: { sortOrder: 'asc' },
            }),
            departmentExpenseTotals(prisma, clinicId, from, to),
        ]);
        res.json({
            month,
            rows: departments.map((d: any) => ({
                departmentId: d.id, name: d.name, color: d.color,
                budget: round(d.monthlyBudget || 0), spent: spent.get(d.id) || 0,
            })),
        });
    });

    route('get', '/api/reports/departments', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);
        const { start, end } = tashkentRangeBounds(from, to);

        const [charges, expenses, departments, beds, admissions] = await Promise.all([
            prisma.visitCharge.findMany({
                where: periodChargesWhere(clinicId, from, to),
                select: {
                    id: true, transactionId: true,
                    total: true, paidAmount: true, source: true, patientId: true, visitId: true,
                    visit: { select: { departmentId: true } },
                    admission: { select: { departmentId: true } },
                },
            }),
            prisma.expense.findMany({
                where: { clinicId, date: { gte: from, lte: to }, ...BOOKED_EXPENSE },
                select: { amount: true, departmentId: true, category: true },
            }),
            prisma.department.findMany({
                where: { clinicId },
                select: { id: true, name: true, type: true, color: true, isActive: true },
            }),
            prisma.bed.count({ where: { ward: { clinicId, isActive: true } } }),
            prisma.admission.findMany({
                where: {
                    clinicId,
                    admittedAt: { lte: end },
                    OR: [{ dischargedAt: null }, { dischargedAt: { gte: start } }],
                },
                select: { departmentId: true, admittedAt: true, dischargedAt: true },
            }),
        ]);

        const rows = new Map<string, any>();
        const NONE = 'none';
        const ensure = (id: string | null) => {
            const key = id || NONE;
            if (!rows.has(key)) {
                const d = departments.find((x: any) => x.id === id);
                rows.set(key, {
                    departmentId: id, name: d?.name || "Bo'limsiz",
                    type: d?.type || null, color: d?.color || null,
                    revenue: 0, paid: 0, paidCash: 0, paidNonCash: 0, paidFromBalance: 0,
                    expense: 0, profit: 0, bedDays: 0,
                    patientSet: new Set<string>(), checkSet: new Set<string>(),
                });
            }
            return rows.get(key);
        };

        /* BEMORLAR va O'RTACHA CHEK (2026-11-26) — o'sha qatorlardan,
           Shifokorlar tabidagi qoida bilan: bitta qabul — bitta chek,
           qabulsiz qator (koyka-kun, dori) o'zi alohida chek. Bir bemor
           uch bo'limga borsa — har bo'limda bittadan, klinika jamida esa
           BITTA (bo'limlar yig'indisi emas). */
        /* NAQD / NAQDSIZ (2026-12-23, Maruf): «To'langan» usul bo'yicha —
           paidSplit.ts. Uchala bo'lak yig'indisi aynan `paid`. */
        const split = await loadPaidSplit(prisma, clinicId, charges);
        const allPatients = new Set<string>();
        let line = 0;
        for (const c of charges) {
            const r = ensure(chargeDepartmentId(c));
            r.revenue = round(r.revenue + c.total);
            r.paid = round(r.paid + (c.paidAmount || 0));
            const s = split.get(c.id);
            if (s) {
                r.paidCash = round(r.paidCash + s.cash);
                r.paidNonCash = round(r.paidNonCash + s.nonCash);
                r.paidFromBalance = round(r.paidFromBalance + s.fromBalance);
            }
            if (c.patientId) { r.patientSet.add(c.patientId); allPatients.add(c.patientId); }
            r.checkSet.add(c.visitId || `line:${line++}`);
        }
        for (const e of expenses) {
            /* Umumiy hisobot bilan BITTA qoida. Ilgari bu yer hamma
               xarajatni qo'shardi va meros 'Lab' qatorlari tufayli bir xil
               davr uchun ikki ekran ikki xil foyda ko'rsatardi. */
            if (!isCountedExpense(e.category)) continue;
            const r = ensure(e.departmentId || null);
            r.expense = round(r.expense + (e.amount || 0));
        }

        // Koyka-kunlar: davr ichida yotgan kunlar soni
        for (const a of admissions) {
            const s = Math.max(new Date(a.admittedAt).getTime(), start.getTime());
            const e = Math.min(a.dischargedAt ? new Date(a.dischargedAt).getTime() : end.getTime(), end.getTime());
            if (e < s) continue;
            const days = Math.max(1, Math.ceil((e - s) / 864e5));
            ensure(a.departmentId || null).bedDays += days;
        }

        for (const r of rows.values()) {
            r.profit = round(r.revenue - r.expense);
            r.patients = r.patientSet.size;
            r.checks = r.checkSet.size;
            r.avgCheck = r.checks > 0 ? round(r.revenue / r.checks) : 0;
            delete r.patientSet; delete r.checkSet;
        }

        // Davrdagi kunlar soni — bandlikni foizda ko'rsatish uchun
        const periodDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 864e5));
        const totalBedDays = Array.from(rows.values()).reduce((s, r) => s + r.bedDays, 0);

        res.json({
            from, to,
            totals: {
                revenue: round(Array.from(rows.values()).reduce((s, r) => s + r.revenue, 0)),
                paid: round(Array.from(rows.values()).reduce((s, r) => s + r.paid, 0)),
                paidCash: round(Array.from(rows.values()).reduce((s, r) => s + r.paidCash, 0)),
                paidNonCash: round(Array.from(rows.values()).reduce((s, r) => s + r.paidNonCash, 0)),
                paidFromBalance: round(Array.from(rows.values()).reduce((s, r) => s + r.paidFromBalance, 0)),
                expense: round(Array.from(rows.values()).reduce((s, r) => s + r.expense, 0)),
                profit: round(Array.from(rows.values()).reduce((s, r) => s + r.profit, 0)),
                bedDays: totalBedDays,
                bedCount: beds,
                patients: allPatients.size,
                /* Bandlik = yotilgan kunlar / (koyka soni × davr kunlari).
                   Koyka bo'lmasa foiz ham yo'q — nolga bo'lishdan himoya. */
                occupancy: beds > 0 ? round((totalBedDays / (beds * periodDays)) * 100) : null,
            },
            departments: Array.from(rows.values()).sort((a, b) => b.revenue - a.revenue),
        });
    });

    /**
     * DAVRLARNI SOLISHTIRISH.
     *
     * Nima uchun. Hisobot bitta davrni ko'rsatadi: "shu oy 40 mln". Bu raqam
     * O'ZI hech narsa aytmaydi — ko'pmi yoki kammi? Javob faqat oldingi davr
     * bilan yonma-yon turganda paydo bo'ladi (GAP-ANALYSIS, 5-sahna, 7-band).
     *
     * Oldingi davr — SHU UZUNLIKDAGI oldingi oraliq, "o'tgan oy" emas:
     * foydalanuvchi 10 kunlik davrni tanlasa, oldingi 10 kun bilan
     * solishtiriladi. Aks holda 10 kun 30 kun bilan taqqoslanib, "tushum
     * uch marta kamaydi" degan bema'nilik chiqadi.
     *
     * Alohida endpoint: to'liq hisobot og'ir (retseptlar, tannarx), va uni
     * har safar ikki marta hisoblash kerak emas.
     */
    route('get', '/api/reports/compare', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);

        /* OYNING BOSHIDAN — O'TGAN OYNING O'SHA KUNLARI (2026-11-22, egasi
           nigohidagi maslahatchi). «1–22 noyabr» oldin «10–31 oktyabr» bilan
           solishtirilardi — ega buni o'qiy olmaydi. Endi «1–22 oktyabr».
           Qoida `period.ts` da — Bemorlar tabi ham shuni ishlatadi. */
        const pp = previousPeriod(from, to);
        if (!pp) return res.status(400).json({ error: "Davr noto'g'ri" });
        const prevFrom = pp.from, prevTo = pp.to;
        /* Davr uzunligi KUNLARDA, ikkala chegara ham kiradi */
        const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5) + 1;

        /** Bitta davrning asosiy raqamlari */
        const measure = async (a: string, b: string) => {
            const { start, end } = tashkentRangeBounds(a, b);
            const [charges, expenses, payments, visits] = await Promise.all([
                prisma.visitCharge.findMany({
                    where: {
                        clinicId,
                        status: { not: 'Cancelled' },
                        OR: [
                            { visit: { date: { gte: a, lte: b } } },
                            { visitId: null, createdAt: { gte: start, lte: end } },
                        ],
                    },
                    select: { total: true, paidAmount: true, patientId: true, visitId: true },
                }),
                prisma.expense.findMany({
                    where: { clinicId, date: { gte: a, lte: b }, ...BOOKED_EXPENSE },
                    select: { amount: true, category: true },
                }),
                prisma.chargePayment.findMany({
                    where: { clinicId, createdAt: { gte: start, lte: end } },
                    select: { amount: true },
                }),
                prisma.visit.count({ where: { clinicId, date: { gte: a, lte: b } } }),
            ]);

            const revenue = round(charges.reduce((s: number, c: any) => s + c.total, 0));
            const collected = round(payments.reduce((s: number, p: any) => s + (p.amount || 0), 0));
            /* Xarajat — «Sof foyda» dagi bilan bir xil: eski stomatologik
               «Lab» yozuvlari sanalmaydi (`isCountedExpense`). */
            const expense = round(expenses
                .filter((e: any) => isCountedExpense(e.category))
                .reduce((s: number, e: any) => s + (e.amount || 0), 0));
            const patients = new Set(charges.map((c: any) => c.patientId).filter(Boolean)).size;

            return {
                from: a, to: b, days,
                revenue,
                collected,
                due: round(revenue - charges.reduce((s: number, c: any) => s + (c.paidAmount || 0), 0)),
                expense,
                /* SOF FOYDA = TUSHUM − XARAJAT — `/reports/summary` bilan bir xil */
                profit: round(revenue - expense),
                visits,
                patients,
                /* Bir qabulga to'g'ri keladigan summa — `/doctors` bilan bir xil */
                avgCheck: (() => {
                    const checks = new Set(charges.map((c: any, i: number) => c.visitId || `line:${i}`)).size;
                    return checks > 0 ? round(revenue / checks) : 0;
                })(),
            };
        };

        const [current, previous] = await Promise.all([
            measure(from, to),
            measure(prevFrom, prevTo),
        ]);

        /* Foiz o'zgarish. Oldingi davr NOL bo'lsa foiz yo'q: "cheksiz o'sish"
           degan raqam ma'nosiz, ekranda "yangi" deb ko'rsatiladi. */
        const pct = (now: number, before: number) =>
            before > 0 ? round(((now - before) / before) * 100) : null;

        const keys = ['revenue', 'collected', 'due', 'expense', 'profit', 'visits', 'patients', 'avgCheck'] as const;
        const delta: Record<string, { abs: number; pct: number | null }> = {};
        for (const k of keys) {
            delta[k] = {
                abs: round((current as any)[k] - (previous as any)[k]),
                pct: pct((current as any)[k], (previous as any)[k]),
            };
        }

        res.json({ current, previous, delta });
    });

    /**
     * OYLAR BO'YICHA — bir yil, o'n ikki qator (2026-11-23, Moliya rejasi 6).
     *
     * Egasi «qaysi oy yaxshi edi» ni ko'rish uchun har oyni alohida tanlab
     * chiqardi. Endi Umumiy tab ostida bitta jadval. Har ustun `/compare`
     * dagi `measure()` qoidasi bilan: xizmatlar — qabul sanasi bo'yicha,
     * olindi — to'lov vaqti bo'yicha, xarajat — `isCountedExpense`,
     * sof foyda = xizmatlar − xarajat. Bitta so'rovda, oy bo'yicha guruhlab.
     */
    route('get', '/api/reports/months', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const year = Number(req.query.year) || Number(today().slice(0, 4));
        if (!Number.isInteger(year) || year < 2000 || year > 2100) {
            return res.status(400).json({ error: "Yil noto'g'ri" });
        }
        const from = `${year}-01-01`;
        const to = `${year}-12-31`;
        const { start, end } = tashkentRangeBounds(from, to);

        const [charges, payments, expenses] = await Promise.all([
            prisma.visitCharge.findMany({
                where: {
                    clinicId,
                    status: { not: 'Cancelled' },
                    OR: [
                        { visit: { date: { gte: from, lte: to } } },
                        { visitId: null, createdAt: { gte: start, lte: end } },
                    ],
                },
                select: { total: true, createdAt: true, visit: { select: { date: true } } },
            }),
            prisma.chargePayment.findMany({
                where: { clinicId, createdAt: { gte: start, lte: end } },
                select: { amount: true, createdAt: true },
            }),
            prisma.expense.findMany({
                where: { clinicId, date: { gte: from, lte: to }, ...BOOKED_EXPENSE },
                select: { amount: true, category: true, date: true },
            }),
        ]);

        const months = Array.from({ length: 12 }, (_, i) => ({
            month: `${year}-${String(i + 1).padStart(2, '0')}`,
            revenue: 0, collected: 0, expense: 0, profit: 0,
        }));
        const slot = (day: string) => months[Number(day.slice(5, 7)) - 1];

        for (const c of charges) {
            const m = slot(c.visit?.date || toTashkentDay(c.createdAt));
            if (m) m.revenue += c.total || 0;
        }
        for (const p of payments) {
            const m = slot(toTashkentDay(p.createdAt));
            if (m) m.collected += p.amount || 0;
        }
        for (const e of expenses) {
            if (!isCountedExpense(e.category)) continue;
            const m = slot(String(e.date));
            if (m) m.expense += e.amount || 0;
        }
        for (const m of months) {
            m.revenue = round(m.revenue); m.collected = round(m.collected);
            m.expense = round(m.expense); m.profit = round(m.revenue - m.expense);
        }

        const sum = (k: 'revenue' | 'collected' | 'expense' | 'profit') => round(months.reduce((s, m) => s + m[k], 0));
        res.json({
            year, months,
            totals: { revenue: sum('revenue'), collected: sum('collected'), expense: sum('expense'), profit: sum('profit') },
        });
    });

    /**
     * SMENA SVODI: laboratoriya va diagnostika.
     *
     * Nima uchun. Kun oxirida kassa yopiladi, lekin laboratoriya bo'yicha
     * hech qanday svod yo'q: necha proba olindi, nechtasi bajarildi, nechtasi
     * to'lanmagan (GAP-ANALYSIS, 4-sahna, 9 va 10-bandlar). Laborantning
     * kunlik ishi hech qayerda ko'rinmaydi.
     *
     * BRAK VA QAYTA BAJARISH bu yerda YO'Q va o'ylab topilmadi: sxemada
     * bunday tushuncha umuman yo'q. Uni qo'shish — alohida qaror (probani
     * bekor qilish sababi kerak), va soxta raqam ko'rsatishdan ko'ra
     * yo'qligini aytgan ma'qul.
     */
    route('get', '/api/reports/lab-shift', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const date = String(req.query.date || today());
        const { start, end } = tashkentRangeBounds(date, date);

        const [orders, studies] = await Promise.all([
            prisma.labOrder.findMany({
                where: { clinicId, orderedAt: { gte: start, lte: end } },
                select: {
                    id: true, status: true, totalPrice: true, priority: true,
                    orderedAt: true, sampleCollectedAt: true, completedAt: true,
                    technicianName: true,
                },
            }),
            prisma.diagnosticStudy.findMany({
                where: { clinicId, orderedAt: { gte: start, lte: end } },
                select: { id: true, status: true, price: true, modality: true, performedByName: true },
            }),
        ]);

        /* To'lov holati hisob qatorlaridan olinadi — pul bitta joyda turadi */
        const ids = orders.map((o: any) => o.id);
        const studyIds = studies.map((s: any) => s.id);
        const charges = (ids.length + studyIds.length) > 0
            ? await prisma.visitCharge.findMany({
                where: {
                    clinicId,
                    OR: [
                        { source: 'Lab', sourceId: { in: ids } },
                        { source: 'Study', sourceId: { in: studyIds } },
                    ],
                    status: { not: 'Cancelled' },
                },
                select: { source: true, sourceId: true, total: true, paidAmount: true, status: true },
            })
            : [];

        const dueOf = (src: string, idList: string[]) => {
            const rows = charges.filter((c: any) => c.source === src && idList.includes(String(c.sourceId)));
            const unpaid = rows.filter((c: any) => c.status !== 'Paid');
            return {
                unpaidCount: unpaid.length,
                unpaidSum: round(unpaid.reduce((s: number, c: any) => s + (c.total - (c.paidAmount || 0)), 0)),
            };
        };

        const countBy = (rows: any[], field = 'status') => {
            const m: Record<string, number> = {};
            for (const r of rows) m[String(r[field])] = (m[String(r[field])] || 0) + 1;
            return m;
        };

        /* Bajarish vaqti: proba olishdan natijagacha. Laborantning tezligi —
           "kechikdi" degan shikoyatga javob beradigan yagona raqam. */
        const done = orders.filter((o: any) => o.status === 'Completed' && o.completedAt);
        const turnarounds = done
            .map((o: any) => {
                const from = o.sampleCollectedAt || o.orderedAt;
                return (new Date(o.completedAt).getTime() - new Date(from).getTime()) / 3600e3;
            })
            .filter((h: number) => isFinite(h) && h >= 0);
        const avgHours = turnarounds.length > 0
            ? round(turnarounds.reduce((a: number, b: number) => a + b, 0) / turnarounds.length)
            : null;

        res.json({
            date,
            lab: {
                total: orders.length,
                byStatus: countBy(orders),
                collected: orders.filter((o: any) => o.sampleCollectedAt).length,
                // Proba olinmagan — bemor kelmagan yoki unutilgan
                notCollected: orders.filter((o: any) => !o.sampleCollectedAt && o.status !== 'Cancelled').length,
                urgent: orders.filter((o: any) => o.priority === 'Urgent').length,
                revenue: round(orders.reduce((s: number, o: any) => s + (o.totalPrice || 0), 0)),
                avgTurnaroundHours: avgHours,
                byTechnician: countBy(orders.filter((o: any) => o.technicianName), 'technicianName'),
                ...dueOf('Lab', ids),
            },
            studies: {
                total: studies.length,
                byStatus: countBy(studies),
                byModality: countBy(studies, 'modality'),
                revenue: round(studies.reduce((s: number, x: any) => s + (x.price || 0), 0)),
                ...dueOf('Study', studyIds),
            },
            /* Ekranda aytiladi: brak hisobga olinmaydi, chunki sxemada yo'q */
            notTracked: ['brak', 'qayta bajarish'],
        });
    });


    /* ─── BOSH SAHIFA RAQAMLARI (FIX-PLAN 10.4) ───────────────────────────
       Ilgari bu raqamlarni brauzer sanardi — buning uchun unga BUTUN
       tranzaksiyalar va bemorlar ro'yxati kerak edi (o'lchov: 41 MB).

       Endi server sanaydi va bir necha yuz bayt qaytaradi. Bu 10.3 bilan
       BIRGA ketishi shart edi: ekranlarga to'liq ro'yxat berilmay qo'yilsa,
       brauzerdagi hisob avtomatik yolg'on bo'lardi. */
    /* YAGONA MANBA (S2.1).

       Bosh sahifa, Bemorlar KPI kartalari, Kassa va Hisobot — to'rttasi ham
       shu endpointdan o'qiydi. Ilgari har biri o'zi sanardi va natijada
       bitta qarz to'rt xil raqam bo'lib chiqardi (0 / 0 / 0 / 11 501 043).

       Yangi ko'rsatkich qo'shilsa u ham `snapshot.ts` ga qo'shiladi —
       ekranda sanalgan har qanday son jimgina yolg'on. */
    route('get', '/api/reports/snapshot', async (req, res, clinicId) => {
        const from = req.query.from ? String(req.query.from) : undefined;
        const to = req.query.to ? String(req.query.to) : undefined;
        const snap = await financialSnapshot(prisma, clinicId, from, to);
        /* Pulni ko'rmaydigan rol (hamshira, laborant yoki ega yopgan
           shifokor/registrator) — faqat bemor sonlari. `hideMoney` ni
           server.ts dagi umumiy tekshiruv qo'yadi. */
        if (req.hideMoney) {
            return res.json({ range: snap.range, patients: snap.patients, debt: null, period: null });
        }
        res.json(snap);
    });

    /* Eski manzil. Bosh sahifaning avvalgi javob SHAKLI saqlanadi, lekin
       raqamlar endi `snapshot.ts` dan keladi — ya'ni ikki ekran o'rtasidagi
       farq mumkin emas. */
    route('get', '/api/reports/dashboard', async (req, res, clinicId) => {
        const today = tashkentDateStr();
        const monthStart = today.slice(0, 8) + '01';

        /* Bemor sanog'i va qarz `snapshot.ts` dan keladi — bu yerda qayta
           sanalmaydi. Faqat BUGUNGI kassa harakati shu yerda qoladi: u
           `Transaction` dan o'qiladi (haqiqiy pul kirimi), snapshot esa
           `VisitCharge` dan (buyurilgan xizmat). Ikkisi turli savolga
           javob beradi va ataylab ajratilgan.

           `Balance` ham CHIQARILADI. Avansdan to'lov — yangi pul emas: u
           avans qabul qilingan kuni ('Avans' cheki) allaqachon tushum bo'lib
           sanalgan. Ilgari u ikkinchi marta qo'shilardi va avans bilan
           ishlaydigan klinikada «bugungi tushum» shishib ko'rinardi. */
        const notNewCash = { notIn: ['Refund', 'Balance'] };
        const [todayAppointments, todayVisits, todayPaid, monthPaid, snap, unpaid] = await Promise.all([
            prisma.appointment.count({ where: { clinicId, date: today } }),
            prisma.visit.count({ where: { clinicId, date: today } }),
            prisma.transaction.aggregate({
                where: { clinicId, status: 'Paid', date: today, type: notNewCash },
                _sum: { amount: true }, _count: { _all: true },
            }),
            prisma.transaction.aggregate({
                where: { clinicId, status: 'Paid', date: { gte: monthStart }, type: notNewCash },
                _sum: { amount: true },
            }),
            financialSnapshot(prisma, clinicId, monthStart, today),
            /* Qarz YOSHI: «qancha» degan raqamning o'zi qaror chiqarmaydi.
               30 kundan oshgan qarz — bu allaqachon qo'ng'iroq qilinadigan
               ro'yxat, va u umumiy summadan butunlay boshqa narsa. */
            prisma.visitCharge.findMany({
                where: { clinicId, status: 'Unpaid' },
                select: {
                    patientId: true, patientName: true, total: true, paidAmount: true,
                    createdAt: true, visit: { select: { date: true } },
                },
            }),
        ]);

        /* Qarzdorlar bemor kesimida: qator emas, ODAM sanaladi. */
        const debtByPatient = new Map<string, { due: number; oldest: string }>();
        for (const c of unpaid) {
            const key = c.patientId || `noname:${c.patientName}`;
            const day = c.visit?.date || toTashkentDay(c.createdAt);
            const g = debtByPatient.get(key) || { due: 0, oldest: day };
            g.due = round(g.due + (c.total - (c.paidAmount || 0)));
            if (day < g.oldest) g.oldest = day;
            debtByPatient.set(key, g);
        }
        const debtors = Array.from(debtByPatient.values()).filter(g => g.due > 0);
        const overdue30 = debtors.filter(g => {
            const days = Math.round(
                (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${g.oldest}T00:00:00Z`)) / 864e5);
            return days >= 30;
        });

        res.json({
            date: today,
            patients: {
                total: snap.patients.total,
                active: snap.patients.active,
                newLast7Days: snap.patients.newLast7Days,
            },
            today: {
                appointments: todayAppointments,
                visits: todayVisits,
                revenue: round(todayPaid._sum.amount || 0),
                payments: todayPaid._count._all,
            },
            month: { revenue: round(monthPaid._sum.amount || 0) },
            debt: snap.debt,
            /* Qarzning YOSHI — bosh sahifadagi qizil kartada ko'rinadi */
            debtors: {
                patients: debtors.length,
                overdue30: overdue30.length,
                overdue30Sum: round(overdue30.reduce((s: number, g: any) => s + g.due, 0)),
            },
            period: snap.period,
        });
    });

    /* BEMORLAR — kelgan / yangi / qaytgan, yangi bemorlar qaytdimi (shifokor
       bo'yicha) va yo'qolganlar ro'yxati. Hisob `patientVisits.ts` da — AI
       yordamchi ham o'shani o'qiydi, raqamlar ikki xil chiqmasin. */
    route('get', '/api/reports/patients', async (req, res, clinicId) => {
        if (!ownerOnly(req, res)) return;
        const { from, to } = period(req);
        res.json(await patientReport(prisma, clinicId, from, to));
    });

    /* ─────────────────────────────────────────────────────────────────
       DAVOMAT VA KUNLAR HISOBOTI.

       Bu savolga javob beradi: «qaysi kunlarda mijoz yaxshi kelyapti?»
       Klinika uchun bu jadval tuzishning asosi — kam keladigan kunga
       ko'p shifokor qo'yish ham, gavjum kunga kam qo'yish ham zarar.

       Ilgari kalendar bo'yicha hech qanday statistika yig'ilmasdi:
       `/api/reports/dashboard` faqat BUGUNGI yozuvlar sonini berardi,
       tarix bo'yicha kesim umuman yo'q edi.

       Uch kesim beriladi:
         · hafta kuni — dushanbadan yakshanbagacha, kuniga o'rtacha
         · kun        — kunma-kun qator (grafik uchun)
         · soat       — kunning qaysi soatida gavjum

       KELDI / KELMADI — `Appointment.status` bo'yicha:
         Completed, Checked-In → keldi
         No-Show               → kelmadi
         Cancelled             → bekor qilingan; kelmaganga QO'SHILMAYDI,
                                 chunki oldindan ogohlantirgan bemor bilan
                                 shunchaki kelmagani bir xil emas
       Qolganlari (Pending, Confirmed) — hali hal bo'lmagan.

       TUSHUM tashrifning SANASIGA bog'lanadi (`visit.date`), yozuv
       yaratilgan vaqtga emas: kechqurun kiritilgan qator aks holda
       keyingi kunga tushib ketardi va kunlar kesimi buzilardi. */
    route('get', '/api/reports/attendance', async (req, res, clinicId) => {
        const from = String(req.query.from || monthStart());
        const to = String(req.query.to || today());

        const [appts, charges, visits] = await Promise.all([
            prisma.appointment.findMany({
                where: { clinicId, date: { gte: from, lte: to } },
                select: { date: true, time: true, status: true, doctorId: true, doctorName: true },
            }),
            /* Faqat davr ichidagi qabullar qatori. Ilgari klinikaning BUTUN
               tarixi o'qilib, keyin JS da kesilardi — baza o'sgan sari sekinlashardi. */
            prisma.visitCharge.findMany({
                where: { clinicId, status: { not: 'Cancelled' }, visit: { is: { date: { gte: from, lte: to } } } },
                select: { total: true, visit: { select: { date: true } } },
            }),
            prisma.visit.findMany({
                where: { clinicId, date: { gte: from, lte: to } },
                select: { date: true },
            }),
        ]);

        const ARRIVED = new Set(['Completed', 'Checked-In']);

        type Cell = { booked: number; arrived: number; noShow: number; cancelled: number; revenue: number; visits: number };
        const cell = (): Cell => ({ booked: 0, arrived: 0, noShow: 0, cancelled: 0, revenue: 0, visits: 0 });

        const byDay: Record<string, Cell> = {};
        const dayOf = (d: string): Cell => {
            if (!byDay[d]) byDay[d] = cell();
            return byDay[d];
        };

        for (const a of appts) {
            const c = dayOf(a.date);
            c.booked++;
            if (ARRIVED.has(a.status)) c.arrived++;
            else if (a.status === 'No-Show') c.noShow++;
            else if (a.status === 'Cancelled') c.cancelled++;
        }
        for (const v of visits) dayOf(v.date).visits++;
        for (const ch of charges) {
            const d = ch.visit ? ch.visit.date : null;
            if (!d || d < from || d > to) continue;
            dayOf(d).revenue += ch.total || 0;
        }

        /* Hafta kuni. `new Date('2026-08-29T00:00:00Z')` — ATAYLAB UTC:
           sof `new Date('2026-08-29')` lokal zonada o'qilsa kun bir
           kunga surilib ketishi mumkin va butun kesim siljiydi. */
        const WD = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
        type WCell = Cell & { days: Set<string> };
        const wd: Record<number, WCell> = {};
        for (const date of Object.keys(byDay)) {
            const c = byDay[date];
            const k = new Date(date + 'T00:00:00Z').getUTCDay();
            if (!wd[k]) wd[k] = Object.assign(cell(), { days: new Set<string>() });
            const w = wd[k];
            w.booked += c.booked; w.arrived += c.arrived; w.noShow += c.noShow;
            w.cancelled += c.cancelled; w.revenue += c.revenue; w.visits += c.visits;
            w.days.add(date);
        }
        /* Dushanbadan boshlanadi — O'zbekistonda ish haftasi shunday. */
        const order = [1, 2, 3, 4, 5, 6, 0];
        const byWeekday = order.map(k => {
            const w = wd[k];
            const days = w ? w.days.size : 0;
            return {
                weekday: k,
                name: WD[k],
                days,
                booked: w ? w.booked : 0,
                arrived: w ? w.arrived : 0,
                noShow: w ? w.noShow : 0,
                cancelled: w ? w.cancelled : 0,
                visits: w ? w.visits : 0,
                revenue: round(w ? w.revenue : 0),
                avgVisits: days ? Math.round((w.visits / days) * 10) / 10 : 0,
                avgRevenue: days ? round(w.revenue / days) : 0,
            };
        });

        const hours: Record<number, { booked: number; arrived: number }> = {};
        for (const a of appts) {
            const h = Number(String(a.time).split(':')[0]);
            if (isNaN(h)) continue;
            if (!hours[h]) hours[h] = { booked: 0, arrived: 0 };
            hours[h].booked++;
            if (ARRIVED.has(a.status)) hours[h].arrived++;
        }
        const byHour: { hour: number; booked: number; arrived: number }[] = [];
        for (let h = 7; h <= 20; h++) {
            byHour.push({ hour: h, booked: hours[h] ? hours[h].booked : 0, arrived: hours[h] ? hours[h].arrived : 0 });
        }

        const docs: Record<string, { doctorId: string; doctorName: string; booked: number; arrived: number; noShow: number }> = {};
        for (const a of appts) {
            if (!docs[a.doctorId]) docs[a.doctorId] = { doctorId: a.doctorId, doctorName: a.doctorName, booked: 0, arrived: 0, noShow: 0 };
            const d = docs[a.doctorId];
            d.booked++;
            if (ARRIVED.has(a.status)) d.arrived++;
            else if (a.status === 'No-Show') d.noShow++;
        }
        const byDoctor = Object.keys(docs).map(k => docs[k])
            .map(d => ({ ...d, noShowRate: d.booked ? Math.round((d.noShow / d.booked) * 1000) / 10 : 0 }))
            .sort((a, b) => b.booked - a.booked);

        const tot = { booked: 0, arrived: 0, noShow: 0, cancelled: 0, revenue: 0, visits: 0 };
        for (const k of Object.keys(byDay)) {
            const c = byDay[k];
            tot.booked += c.booked; tot.arrived += c.arrived; tot.noShow += c.noShow;
            tot.cancelled += c.cancelled; tot.revenue += c.revenue; tot.visits += c.visits;
        }

        /* Eng gavjum va eng bo'sh kun hisobotning birinchi qatorida
           turadi — qaror aynan shu ikkitasidan boshlanadi. */
        const ranked = byWeekday.filter(w => w.days > 0).sort((a, b) => b.avgVisits - a.avgVisits);

        res.json({
            range: { from, to, days: Object.keys(byDay).length },
            totals: {
                booked: tot.booked,
                arrived: tot.arrived,
                noShow: tot.noShow,
                cancelled: tot.cancelled,
                visits: tot.visits,
                revenue: round(tot.revenue),
                arrivalRate: tot.booked ? Math.round((tot.arrived / tot.booked) * 1000) / 10 : 0,
                noShowRate: tot.booked ? Math.round((tot.noShow / tot.booked) * 1000) / 10 : 0,
            },
            best: ranked.length ? ranked[0] : null,
            worst: ranked.length > 1 ? ranked[ranked.length - 1] : null,
            byWeekday,
            byDay: Object.keys(byDay).map(date => {
                const c = byDay[date];
                return { date, ...c, revenue: round(c.revenue) };
            }).sort((a, b) => a.date.localeCompare(b.date)),
            byHour,
            byDoctor,
        });
    });

    console.log('✅ Hisobot endpointlari ulandi');
}

/**
 * Asosiy moliyaviy hisobot — `/api/reports/summary` va rahbar Telegram boti
 * (ownerBot.ts) BITTA funksiyadan: botdagi raqam ilovadagi bilan aynan bir xil.
 * Har bir hisob qatori qaysi bo'limga tegishli ekanini qabul orqali topamiz;
 * qabulsiz qatorlar (to'g'ridan-to'g'ri kelgan bemor) "Bo'limsiz" ga tushadi.
 */
export async function summaryReport(prisma: any, clinicId: string, from: string, to: string) {
    const { start: rangeStart, end: rangeEnd } = tashkentRangeBounds(from, to);

    const [charges, expenses, departments, services, costByService, doctors] = await Promise.all([
        prisma.visitCharge.findMany({
            where: {
                clinicId,
                status: { not: 'Cancelled' },
                /* Ilgari shu yerda `new Date(from)` va `new Date(to + 'T23:59:59')`
                   edi. ECMAScript qoidasi bo'yicha birinchisi UTC, ikkinchisi
                   LOKAL vaqt deb o'qiladi — ya'ni bir filtrning ikki chegarasi
                   turli zonalarda o'lchanardi va davr boshidagi 5 soat
                   hisobotga tushmasdi. Endi ikkalasi ham Toshkent kuni. */
                /* QAYSI KUNGA TUSHADI (2026-11-23, Moliya rejasi 4-vazifa):
                   qabul sanasi bo'yicha, qabulsiz qator — yozilgan Toshkent
                   kuni bo'yicha. `/compare`, `/doctors`, `/departments` ham
                   aynan shunday. Ilgari bu yer faqat `createdAt` ni olardi:
                   kechagi qabulga bugun qo'shilgan xizmat Umumiy da bugunga,
                   Shifokorlar da kechaga tushardi — raqamlar mos kelmasdi. */
                OR: [
                    { visit: { date: { gte: from, lte: to } } },
                    { visitId: null, createdAt: { gte: rangeStart, lte: rangeEnd } },
                ],
            },
            include: {
                visit: { select: { departmentId: true, doctorId: true, doctorName: true, date: true } },
                admission: { select: { departmentId: true } },
            },
        }),
        prisma.expense.findMany({
            where: { clinicId, date: { gte: from, lte: to }, ...BOOKED_EXPENSE },
        }),
        prisma.department.findMany({ where: { clinicId } }),
        prisma.service.findMany({ where: { clinicId } }),
        recipeCostByService(prisma, clinicId),
        prisma.doctor.findMany({ where: { clinicId } }),
    ]);

    /* Xizmat tannarxi retseptdan — Xizmatlar tabi bilan BITTA qoida
       (2026-11-26): katalog id si bo'yicha (meros qatorda — nomi, faqat
       «Service» manbasida), sarflanadigan material, × soni. Ilgari nomi
       bo'yicha butun manbalarda qidirilardi va soni hisobga olinmasdi. */
    const catalogOf = catalogMatcher(services);

    const deptName = new Map<string, string>();
    for (const d of departments) deptName.set(d.id, d.name);

    // ─── Yig'indilar ────────────────────────────────────────────────────
    let revenue = 0, collected = 0, due = 0, materialCost = 0;

    const byDept = new Map<string, any>();
    const bySource = new Map<string, any>();
    const byDoctor = new Map<string, any>();
    const daily = new Map<string, { date: string; revenue: number; collected: number }>();

    for (const c of charges) {
        const total = c.total || 0;
        const paid = c.paidAmount || 0;
        revenue += total;
        collected += paid;
        due += total - paid;

        // Tannarx — faqat retsepti bor xizmatlarda
        const svc = c.source === 'Lab' ? undefined : catalogOf(c);
        const cost = svc ? (costByService.get(svc.id) || 0) * (c.quantity || 1) : 0;
        materialCost += cost;

        /* Statsionar qatori yotish bo'limiga — Bo'limlar tabi bilan bitta qoida */
        const dKey = chargeDepartmentId(c) || 'none';
        if (!byDept.has(dKey)) {
            byDept.set(dKey, {
                departmentId: dKey === 'none' ? null : dKey,
                name: dKey === 'none' ? "Bo'limsiz" : (deptName.get(dKey) || "Noma'lum"),
                revenue: 0, collected: 0, due: 0, cost: 0, count: 0,
            });
        }
        const d = byDept.get(dKey);
        d.revenue += total; d.collected += paid; d.due += total - paid; d.cost += cost; d.count++;

        const sKey = c.source || 'Other';
        if (!bySource.has(sKey)) {
            bySource.set(sKey, { source: sKey, label: SOURCE_LABELS[sKey] || sKey, revenue: 0, count: 0 });
        }
        const s = bySource.get(sKey);
        s.revenue += total; s.count++;

        const docName = c.visit?.doctorName || null;
        if (docName) {
            if (!byDoctor.has(docName)) byDoctor.set(docName, { doctorName: docName, revenue: 0, count: 0 });
            const dr = byDoctor.get(docName);
            dr.revenue += total; dr.count++;
        }

        // Qabul sanasi bo'lmasa — yozuv vaqtini TOSHKENT kuniga o'giramiz,
        // aks holda tunda kiritilgan qator kechagi kunga tushardi
        const day = (c.visit?.date) || toTashkentDay(c.createdAt);
        if (!daily.has(day)) daily.set(day, { date: day, revenue: 0, collected: 0 });
        const dd = daily.get(day)!;
        dd.revenue += total; dd.collected += paid;
    }

    // ─── Xarajatlar ─────────────────────────────────────────────────────
    let doctorShare = 0, otherExpenses = 0, legacyLabExpense = 0;
    const expenseByCategory = new Map<string, number>();

    for (const e of expenses) {
        const amt = e.amount || 0;
        if (!isCountedExpense(e.category)) { legacyLabExpense += amt; continue; }
        if (e.category === 'DoctorShare') doctorShare += amt;
        else otherExpenses += amt;
        /* Shifokor ulushi ham ro'yxatda (2026-11-26). Ilgari u «Xarajat»
           plitkasiga kirardi-yu, toifalar ro'yxatidan tushib qolardi:
           ulush to'langan oyda ro'yxat yig'indisi plitkadan kam chiqardi. */
        expenseByCategory.set(e.category, round((expenseByCategory.get(e.category) || 0) + amt));
    }

    const grossProfit = round(revenue - materialCost);
    /* SOF FOYDA = TUSHUM − XARAJAT (egasining qoidasi, 2026-11-14).
       Material tannarxi bu yerda AYIRILMAYDI: ombor xaridi baribir
       `Inventory` xarajati bo'lib yoziladi va ikki marta ayirilardi.
       `/reports/compare` dagi «Foyda» ham aynan shu formula bilan. */
    const netProfit = round(revenue - doctorShare - otherExpenses);

    const deptList = Array.from(byDept.values()).map(d => ({
        ...d,
        revenue: round(d.revenue), collected: round(d.collected),
        due: round(d.due), cost: round(d.cost),
        margin: round(d.revenue - d.cost),
        marginPercent: d.revenue > 0 ? Math.round(((d.revenue - d.cost) / d.revenue) * 100) : 0,
    })).sort((a, b) => b.revenue - a.revenue);

    /* `due` — DAVR ichida qolgan qarz, `openDebt` — ayni damdagi umumiy
       qarz. Audit ikkalasini bitta «QARZ» yorlig'i ostida ko'rib,
       «raqamlar mos kelmaydi» degan edi. Ular haqiqatan turli narsa;
       endi ikkalasi ham qaytadi va interfeys ularni ajratib yozadi.
       `openDebt` bosh sahifadagi raqam bilan AYNAN bir xil bo'ladi —
       ikkalasi ham `snapshot.ts` dan. */
    const snap = await financialSnapshot(prisma, clinicId, from, to);

    return {
        period: { from, to },
        openDebt: snap.debt,
        totals: {
            revenue: round(revenue),
            collected: round(collected),
            due: round(due),
            materialCost: round(materialCost),
            grossProfit,
            doctorShare: round(doctorShare),
            otherExpenses: round(otherExpenses),
            netProfit,
            legacyLabExpense: round(legacyLabExpense),
        },
        byDepartment: deptList,
        bySource: Array.from(bySource.values())
            .map(s => ({ ...s, revenue: round(s.revenue) }))
            .sort((a, b) => b.revenue - a.revenue),
        byDoctor: Array.from(byDoctor.values())
            .map(d => ({ ...d, revenue: round(d.revenue) }))
            .sort((a, b) => b.revenue - a.revenue),
        expenseByCategory: Array.from(expenseByCategory.entries())
            .map(([category, amount]) => ({ category, amount }))
            .sort((a, b) => b.amount - a.amount),
        daily: Array.from(daily.values())
            .map(d => ({ ...d, revenue: round(d.revenue), collected: round(d.collected) }))
            .sort((a, b) => a.date.localeCompare(b.date)),
        doctorCount: doctors.length,
    };
}

/** Qarzdorlar — bemor bo'yicha, davrga bog'liq emas (ilova va rahbar boti) */
export async function debtorGroups(prisma: any, clinicId: string) {
    const charges = await prisma.visitCharge.findMany({
        where: { clinicId, status: 'Unpaid' },
        include: { visit: { select: { date: true, departmentId: true } } },
        orderBy: { createdAt: 'asc' },
    });

    const byPatient = new Map<string, any>();
    for (const c of charges) {
        const key = c.patientId || `noname:${c.patientName}`;
        if (!byPatient.has(key)) {
            byPatient.set(key, {
                patientId: c.patientId, patientName: c.patientName,
                due: 0, count: 0, oldestDate: c.visit?.date || toTashkentDay(c.createdAt),
            });
        }
        const g = byPatient.get(key);
        g.due = round(g.due + (c.total - (c.paidAmount || 0)));
        g.count++;
    }
    return Array.from(byPatient.values()).sort((a: any, b: any) => b.due - a.due);
}
