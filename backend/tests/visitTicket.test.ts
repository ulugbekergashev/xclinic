/* Navbat taloni (`utils/visitTicket.ts`, 2026-12-17).
 *
 * Talondagi yorliq tablo chaqiradigan bilan BIR XIL bo'lishi shart: ilgari
 * qog'ozda «2», tablo esa «K-02» derdi. Talon HTML brauzersiz tekshiriladi.
 */
import { describe, it, expect } from 'vitest';
import { ticketLabel, ticketHtml, shouldAutoPrint } from '../../utils/visitTicket';
import { ticketOf } from '../roomQueue';

const texts = {
    title: 'Talon', clinicFallback: 'Klinika', assigned: 'Tayinlandi',
    room: 'Kabinet: {0}', lab: 'Laboratoriya', diagnostics: 'Diagnostika',
};

describe('talon yorlig\'i', () => {
    it('tablodagi bilan bir xil (backend ticketOf)', () => {
        for (const v of [
            { queueNumber: 2, department: { code: 'K' } },
            { queueNumber: 12, department: { code: 'STM' } },
            { queueNumber: 7, department: { code: '' } },
            { queueNumber: 7, department: null },
        ]) {
            expect(ticketLabel(v as any)).toBe(ticketOf(v as any));
        }
        expect(ticketLabel({ queueNumber: 2, department: { code: 'K' } })).toBe('K-02');
    });

    it('raqamsiz qabul — tire', () => {
        expect(ticketLabel({ queueNumber: null })).toBe('—');
    });
});

describe('talon HTML', () => {
    const visit: any = {
        id: 'v1', patientId: 'p1', date: '2026-12-17', status: 'Waiting', queueNumber: 3,
        doctorId: 'd1', doctorName: 'Dr. Karimov',
        department: { code: 'K', name: 'Kardiologiya' },
        patient: { firstName: '<script>x</script>', lastName: 'Aliyev' },
    };
    const doctors: any = [{ id: 'd1', room: '12' }];

    it('yorliq, bo\'lim, shifokor, kabinet', () => {
        const html = ticketHtml(visit, { doctors, texts });
        expect(html).toContain('<div class="n">K-03</div>');
        expect(html).toContain('Kardiologiya');
        expect(html).toContain('Dr. Karimov');
        expect(html).toContain('Kabinet: 12');
    });

    it('bemor ismi skript bo\'lib ishlamaydi', () => {
        const html = ticketHtml(visit, { doctors, texts });
        expect(html).not.toContain('<script>x</script>');
        expect(html).toContain('&lt;script&gt;');
    });

    it('oynasiz bosishda skript yo\'q; brauzer oynasida — print()', () => {
        expect(ticketHtml(visit, { texts })).not.toContain('window.print');
        expect(ticketHtml(visit, { texts }, { printOnLoad: true })).toContain('window.print');
    });
});

describe('avtomatik chiqarish', () => {
    it('faqat navbatga qo\'yilgan qabul (kabinetga darhol kirgani — yo\'q)', () => {
        /* Brauzersiz muhitda sozlama yo'q — sukut: dastur emas, demak o'chiq */
        expect(shouldAutoPrint({ status: 'Waiting', queueNumber: 1 })).toBe(false);
    });
});
