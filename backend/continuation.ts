/* ─────────────────────────────────────────────────────────────────────────────
   «DAVOMI» — OLDIN HISOBLANGAN ISHNING KEYINGI BOSQICHI (2026-12-22).

   Klinika: «o'tgan safar tishga razmer olganmiz, kompyuterga kiritganmiz —
   shuncha tish, shuncha summa chiqqan. Bu kelishiga nima ish qilishni
   belgilash uchun o'sha narsani bossak, yana ustiga summa qo'shib beryapti».
   Koronka: o'lcham olish → kiygizish → sementlash. Pul bir marta olinadi,
   bemor esa uch marta keladi.

   Davomi — qabulda ish YOZILADI, lekin kassaga qator TUSHMAYDI: narx 0,
   shifokor ulushi yo'q (ulush birinchi bosqichda hisoblangan), retsept
   bo'yicha material ham qayta chiqmaydi.

   NEGA FAQAT OLDIN PULI YOZILGAN ISHGA. Aks holda istalgan xizmatni
   «davomi» deb tekin qilib qo'yish mumkin bo'lardi — kassa va shifokor
   foizi jimgina kamayadi. Server shuni tekshiradi: o'sha BEMORNING,
   o'sha XIZMATI, BOSHQA qabulda, narxi noldan katta bo'lib yozilgan.
   ───────────────────────────────────────────────────────────────────────────── */

export interface PriorWork {
    id: string;
    procedureName: string;
    serviceId: number | null;
    finalPrice: number;
    visitId: string;
    visitDate: string;
}

export type PriorWorkCheck =
    | { ok: true; prior: PriorWork }
    | { ok: false; status: number; error: string };

/** «2026-12-12» → «12.12.2026» */
export function priorDateLabel(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso || '');
}

/** Davomi qabulidagi qator nomi: «Koronka (tish 11, 12) — davomi (12.12.2026)» */
export function continuationName(name: string, prior: PriorWork): string {
    return `${name} — davomi (${priorDateLabel(prior.visitDate)})`;
}

export async function checkPriorWork(prisma: any, input: {
    clinicId: string;
    patientId: string;
    procedureId: unknown;
    serviceId?: number | null;
    /** Shu qabulning o'zidagi ish davomi bo'la olmaydi */
    excludeVisitId?: string | null;
}): Promise<PriorWorkCheck> {
    const id = typeof input.procedureId === 'string' ? input.procedureId.trim() : '';
    if (!id) return { ok: false, status: 400, error: 'Davomi qaysi ishga ekani ko\'rsatilmagan' };

    const proc = await prisma.treatmentProcedure.findUnique({
        where: { id },
        include: { visit: { select: { id: true, clinicId: true, patientId: true, date: true, status: true } } },
    });
    if (!proc || !proc.visit || proc.visit.clinicId !== input.clinicId) {
        return { ok: false, status: 404, error: 'Oldingi ish topilmadi' };
    }
    if (proc.visit.patientId !== input.patientId) {
        return { ok: false, status: 400, error: 'Oldingi ish boshqa bemorga tegishli' };
    }
    if (input.excludeVisitId && proc.visitId === input.excludeVisitId) {
        return { ok: false, status: 400, error: 'Davomi oldingi qabuldagi ishga bo\'ladi, shu qabuldagiga emas' };
    }
    if (proc.visit.status === 'Cancelled') {
        return { ok: false, status: 400, error: 'Oldingi qabul bekor qilingan' };
    }
    if (!(Number(proc.finalPrice) > 0)) {
        return { ok: false, status: 400, error: 'Oldingi ishga pul yozilmagan — davomi bo\'la olmaydi' };
    }
    if (input.serviceId != null && Number(proc.serviceId) !== Number(input.serviceId)) {
        return { ok: false, status: 400, error: 'Davomi faqat o\'sha xizmatga bo\'ladi' };
    }
    return {
        ok: true,
        prior: {
            id: proc.id,
            procedureName: proc.procedureName,
            serviceId: proc.serviceId ?? null,
            finalPrice: Number(proc.finalPrice) || 0,
            visitId: proc.visitId,
            visitDate: proc.visit.date,
        },
    };
}
