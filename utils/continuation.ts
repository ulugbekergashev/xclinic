import { api } from '../services/api';
import type { Visit } from '../types';

/* ─────────────────────────────────────────────────────────────────────────────
   «DAVOMI» — OLDIN PULI YOZILGAN ISH (2026-12-22).

   Koronka: o'lcham olish → kiygizish → sementlash. Pul birinchi kelishda
   yoziladi, keyingi kelishlarda o'sha xizmat qayta tanlansa — dastur so'raydi:
   «davomi» (kassaga qo'shilmaydi) yoki «yangi ish» (narxi bilan).

   Bu yerda faqat QIDIRUV: shu bemorning, shu xizmati, boshqa qabulda, narxi
   noldan katta. Qaror va tekshiruv serverda (`backend/continuation.ts`).
   ───────────────────────────────────────────────────────────────────────────── */

export interface PriorWork {
    procedureId: string;
    name: string;
    /** Qabul sanasi, YYYY-MM-DD */
    date: string;
    price: number;
    visitId: string;
}

/** Bemorning barcha qabullaridan — shu xizmatning puli yozilgan ishlari, yangisi birinchi */
export function priorWorkFrom(visits: Visit[], serviceId: number, excludeVisitId?: string | null): PriorWork[] {
    const out: PriorWork[] = [];
    for (const v of visits) {
        if (v.id === excludeVisitId || v.status === 'Cancelled') continue;
        for (const p of v.procedures || []) {
            if (Number(p.serviceId) !== Number(serviceId) || !(Number(p.finalPrice) > 0)) continue;
            out.push({ procedureId: p.id, name: p.procedureName, date: v.date, price: Number(p.finalPrice), visitId: v.id });
        }
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** Serverdan bemorning qabullari — bir marta, keyin xotiradan */
export function priorWorkLoader(patientId: string | undefined | null) {
    let cache: Promise<Visit[]> | null = null;
    return async (serviceId: number, excludeVisitId?: string | null): Promise<PriorWork[]> => {
        if (!patientId) return [];
        if (!cache) cache = api.visits.getAll({ patientId }).catch(() => [] as Visit[]);
        return priorWorkFrom(await cache, serviceId, excludeVisitId);
    };
}

/** «2026-12-12» → «12.12.2026» */
export function priorDate(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
    return m ? `${m[3]}.${m[2]}.${m[1]}` : iso;
}
