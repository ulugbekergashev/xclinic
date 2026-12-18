/* NAVBAT TALONI — shu kompyuterning sozlamasi (2026-12-17).
   Egasi: «printerga chiqarish kerak navbatini» → «avtomatik chiqsin».
   Avtomatik chiqarish va printer HAR KOMPYUTERDA alohida (utils/visitTicket.ts):
   printer registraturada, shifokor kompyuterida talon chiqmasin. */
import React, { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { Card } from '../Common';
import { Toggle, inputCls, labelCls } from '../messages/shared';
import { useLanguage } from '../../context/LanguageContext';
import { useTicketPrinter } from '../../hooks/useTicketPrinter';
import { toast } from '../../services/toast';
import { Visit } from '../../types';
import { canPrintSilently, getTicketPrefs, listPrinters, PrinterInfo, setTicketPrefs } from '../../utils/visitTicket';

export const TicketPrinterCard: React.FC = () => {
    const { t } = useLanguage();
    const [prefs, setPrefs] = useState(getTicketPrefs);
    const [printers, setPrinters] = useState<PrinterInfo[]>([]);
    const silent = canPrintSilently();
    const { print } = useTicketPrinter();

    useEffect(() => {
        if (silent) void listPrinters().then(setPrinters);
    }, [silent]);

    const update = (next: Partial<typeof prefs>) => setPrefs(setTicketPrefs(next));

    const sample = async () => {
        const v = {
            id: 'sample', patientId: '', date: '', status: 'Waiting', queueNumber: 1,
            department: { code: 'K', name: t('ticketset.sampleDept') },
            patient: { firstName: t('ticketset.sampleFirst'), lastName: t('ticketset.sampleLast') },
        } as unknown as Visit;
        if (await print(v) && silent) toast.success(t('ticketset.sent'));
    };

    return (
        <div data-testid="ticket-printer"><Card className="p-6 space-y-4">
            <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0">
                    <p className="flex items-center gap-2 text-sm font-bold text-ink">
                        <Printer className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" /> {t('ticketset.title')}
                    </p>
                    <p className="text-xs text-muted mt-0.5">{t('ticketset.hint')}</p>
                </div>
                <Toggle on={prefs.auto} onChange={() => update({ auto: !prefs.auto })} label={t('ticketset.auto')} />
            </div>

            {silent ? (
                <div>
                    <label htmlFor="ticket-printer-select" className={labelCls}>{t('ticketset.printer')}</label>
                    <select id="ticket-printer-select" value={prefs.printer} onChange={e => update({ printer: e.target.value })}
                        className={`${inputCls} sm:max-w-sm`}>
                        <option value="">{t('ticketset.defaultPrinter')}</option>
                        {printers.map(p => (
                            <option key={p.name} value={p.name}>{p.displayName}</option>
                        ))}
                        {prefs.printer && !printers.some(p => p.name === prefs.printer) && (
                            <option value={prefs.printer}>{prefs.printer}</option>
                        )}
                    </select>
                </div>
            ) : (
                <p className="text-xs text-muted">{t('ticketset.browserNote')}</p>
            )}

            <button type="button" onClick={sample}
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-line text-sm font-medium text-ink hover:bg-elevated">
                <Printer className="w-4 h-4" aria-hidden="true" /> {t('ticketset.test')}
            </button>
        </Card></div>
    );
};
