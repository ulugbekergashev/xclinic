/* «Davomi» (continuation.ts) va ulushni bo'lib berish (hr.ts) — 2026-12-22 klinika so'rovi. */
import { describe, it, expect } from 'vitest';
import { checkPriorWork, continuationName, priorDateLabel } from '../continuation';
import { splitShareParts } from '../hr';

type Proc = {
    id: string; procedureName: string; serviceId: number | null; finalPrice: number; visitId: string;
    visit: { id: string; clinicId: string; patientId: string; date: string; status: string };
};

const crown: Proc = {
    id: 'p1', procedureName: 'Koronka (tish 16)', serviceId: 7, finalPrice: 1_200_000, visitId: 'v1',
    visit: { id: 'v1', clinicId: 'c1', patientId: 'pat1', date: '2026-12-12', status: 'Completed' },
};

const fakePrisma = (rows: Proc[]) => ({
    treatmentProcedure: { findUnique: async ({ where }: any) => rows.find(r => r.id === where.id) || null },
});

const base = { clinicId: 'c1', patientId: 'pat1', procedureId: 'p1', serviceId: 7, excludeVisitId: 'v2' };

describe('checkPriorWork', () => {
    it("o'sha bemor, o'sha xizmat, boshqa qabul, puli yozilgan — bo'ladi", async () => {
        const r = await checkPriorWork(fakePrisma([crown]), base);
        expect(r.ok).toBe(true);
        if (r.ok) expect(r.prior).toMatchObject({ id: 'p1', visitDate: '2026-12-12', finalPrice: 1_200_000 });
    });
    it("ko'rsatilmagan yoki topilmagan ish — rad", async () => {
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, procedureId: '' })).toMatchObject({ ok: false, status: 400 });
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, procedureId: 'yoq' })).toMatchObject({ ok: false, status: 404 });
    });
    it('boshqa klinikaning ishi — topilmadi (404)', async () => {
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, clinicId: 'c2' })).toMatchObject({ ok: false, status: 404 });
    });
    it('boshqa bemorning ishi — rad', async () => {
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, patientId: 'pat2' })).toMatchObject({ ok: false, status: 400 });
    });
    it("shu qabulning o'zidagi ish — davomi bo'la olmaydi", async () => {
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, excludeVisitId: 'v1' })).toMatchObject({ ok: false, status: 400 });
    });
    it('bekor qilingan qabul, puli yozilmagan ish — rad', async () => {
        const cancelled = { ...crown, visit: { ...crown.visit, status: 'Cancelled' } };
        expect(await checkPriorWork(fakePrisma([cancelled]), base)).toMatchObject({ ok: false });
        const free = { ...crown, finalPrice: 0 };
        expect(await checkPriorWork(fakePrisma([free]), base)).toMatchObject({ ok: false });
    });
    it('boshqa xizmat — rad (istalgan narsani tekin qilib bo\'lmaydi)', async () => {
        expect(await checkPriorWork(fakePrisma([crown]), { ...base, serviceId: 8 })).toMatchObject({ ok: false, status: 400 });
    });
});

describe('continuationName', () => {
    it('nomga sana qo\'shiladi', () => {
        expect(priorDateLabel('2026-12-12')).toBe('12.12.2026');
        expect(continuationName('Koronka (tish 16)', { id: 'p1', procedureName: '', serviceId: 7, finalPrice: 1, visitId: 'v1', visitDate: '2026-12-12' }))
            .toBe('Koronka (tish 16) — davomi (12.12.2026)');
    });
});

describe('splitShareParts', () => {
    it("qismlarsiz — avvalgidek bitta usul, butun summa", () => {
        expect(splitShareParts({}, 500_000)).toEqual({ list: [{ method: 'Cash', amount: 500_000 }] });
        expect(splitShareParts({ method: 'Click' }, 500_000)).toEqual({ list: [{ method: 'Click', amount: 500_000 }] });
        expect(splitShareParts({ method: 'Bitcoin' }, 500_000)).toHaveProperty('error');
    });
    it('naqd + Click — yig\'indi aynan summa', () => {
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 300_000 }, { method: 'Click', amount: 200_000 }] }, 500_000))
            .toEqual({ list: [{ method: 'Cash', amount: 300_000 }, { method: 'Click', amount: 200_000 }] });
    });
    it('nol qism tashlab yuboriladi', () => {
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 0 }, { method: 'Click', amount: 500_000 }] }, 500_000))
            .toEqual({ list: [{ method: 'Click', amount: 500_000 }] });
    });
    it('kam yoki ko\'p — rad', () => {
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 300_000 }, { method: 'Click', amount: 100_000 }] }, 500_000)).toHaveProperty('error');
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 300_000 }, { method: 'Click', amount: 300_000 }] }, 500_000)).toHaveProperty('error');
    });
    it("manfiy, noma'lum usul, takror usul, bo'sh — rad", () => {
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 600_000 }, { method: 'Click', amount: -100_000 }] }, 500_000)).toHaveProperty('error');
        expect(splitShareParts({ parts: [{ method: 'Gold', amount: 500_000 }] }, 500_000)).toHaveProperty('error');
        expect(splitShareParts({ parts: [{ method: 'Cash', amount: 250_000 }, { method: 'Cash', amount: 250_000 }] }, 500_000)).toHaveProperty('error');
        expect(splitShareParts({ parts: [] }, 500_000)).toHaveProperty('error');
    });
});
