import { useCallback } from 'react';
import { Department, Doctor, Visit } from '../types';
import { useLanguage } from '../context/LanguageContext';
import { toast } from '../services/toast';
import { printVisitTicket, shouldAutoPrint, TicketTexts } from '../utils/visitTicket';

/**
 * Navbat talonini chiqarish — «Bugun», Kalendar va bemor kartasi uchun bitta yo'l.
 *
 * `print(v)` — tugma bosilganda (doim chiqaradi).
 * `autoPrint(v)` — qabul navbatga qo'yilganda: shu kompyuterda «avtomatik»
 * yoqilgan bo'lsa chiqaradi. Xato bo'lsa — xabar; jim qolmaydi.
 */
export function useTicketPrinter(lists: { doctors?: Doctor[]; departments?: Department[] } = {}) {
    const { t } = useLanguage();
    const { doctors, departments } = lists;

    const print = useCallback(async (v: Visit): Promise<boolean> => {
        const dept = departments?.find(d => d.id === v.departmentId);
        const texts: TicketTexts = {
            title: t('reception.ticket'),
            clinicFallback: t('ui.klinika'),
            assigned: t('ticket.assigned'),
            room: t('reception.ticketRoom'),
            lab: t('nav.lab'),
            diagnostics: t('nav.diagnostics'),
        };
        const r = await printVisitTicket(v, { doctors, departmentName: dept?.name, departmentCode: dept?.code, texts });
        if (r === 'blocked') toast.error(t('print.popupBlocked'));
        if (r === 'failed') toast.error(t('ticket.printFailed'));
        return r === 'printed' || r === 'dialog';
    }, [t, doctors, departments]);

    const autoPrint = useCallback(async (v: Visit): Promise<void> => {
        if (shouldAutoPrint(v)) await print(v);
    }, [print]);

    return { print, autoPrint };
}
