/* ─────────────────────────────────────────────────────────────────────────────
   NAVBAT TALONI — printerga (2026-12-17).

   Egasi: «printerga chiqarish kerak navbatini» → «avtomatik chiqsin».
   Ilgari talon faqat «Bugun» dagi yashil yo'lakchadagi tugma bilan chiqardi;
   Kalendar «Keldi» va bemor kartasidan qabul ochilganda — umuman yo'q edi.

   Endi talon BITTA joyda quriladi (shu fayl) va qabul navbatga qo'yilishi
   bilan o'zi chiqadi:
     · dastur ichida (Electron) — oynasiz, tanlangan printerga
       (`window.electron.printSilent`);
     · brauzerdan kirgan kompyuterda — bosish oynasi o'zi ochiladi.
   Avtomatik chiqarish va printer — HAR KOMPYUTERNING o'zida (localStorage):
   printer registraturada turadi, shifokor kompyuteri talon chiqarmasin.

   YORLIQ — tablodagi bilan bir xil: «K-02». Ilgari qog'ozda faqat «2»
   bosilardi, tablo esa «K-02» ni chaqirardi; navbat raqami har bo'limda 1
   dan boshlangani uchun bir vaqtda bir nechta «2» bo'lardi.
   ───────────────────────────────────────────────────────────────────────────── */
import { Visit, Doctor, MODALITY_LABELS } from '../types';
import { visitWork } from './visitWork';
import { esc, resolvePrintClinic } from './printDocument';

/** Tablo bilan bitta qoida (backend/roomQueue.ts `ticketOf`) */
export function ticketLabel(v: Pick<Visit, 'queueNumber'> & { department?: { code?: string | null } | null }): string {
    if (v.queueNumber == null) return '—';
    const code = v.department?.code?.trim();
    return code ? `${code}-${String(v.queueNumber).padStart(2, '0')}` : String(v.queueNumber);
}

export interface TicketTexts {
    title: string;
    clinicFallback: string;
    assigned: string;
    /** «Kabinet: {0}» */
    room: string;
    lab: string;
    diagnostics: string;
}

export interface TicketContext {
    doctors?: Doctor[];
    departmentName?: string | null;
    departmentCode?: string | null;
    texts: TicketTexts;
    now?: Date;
}

/** Talon HTML — 80 mm lenta. Hamma foydalanuvchi matni `esc()` dan o'tadi. */
export function ticketHtml(v: Visit, ctx: TicketContext, opts: { printOnLoad?: boolean } = {}): string {
    const { texts } = ctx;
    const room = ctx.doctors?.find(d => d.id === v.doctorId)?.room || '';
    const roomText = room ? texts.room.replace('{0}', room) : '';
    const deptName = v.department?.name || ctx.departmentName || '';
    const label = ticketLabel({ queueNumber: v.queueNumber, department: { code: v.department?.code || ctx.departmentCode } });
    const stops = visitWork(v);
    const placeOf = (st: ReturnType<typeof visitWork>[number]) => (
        st.kind === 'lab' ? texts.lab
            : st.kind === 'study' ? (st.modality ? MODALITY_LABELS[st.modality] : texts.diagnostics)
                : `${v.doctorName || deptName}${roomText ? ` · ${roomText}` : ''}`
    );
    const routeHtml = stops.length > 1
        ? `<div class="s"></div><div class="c">${esc(texts.assigned)}</div>` + stops.map(st =>
            `<div class="r"><b>${esc(placeOf(st))}</b>${st.services.length ? `<br>${esc(st.services.join(', '))}` : ''}</div>`).join('')
        : '';
    const clinic = resolvePrintClinic(null);
    const patient = `${v.patient?.lastName || ''} ${v.patient?.firstName || ''}`.trim();
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(texts.title)}</title>
<style>@page{size:80mm auto;margin:4mm}body{font-family:'Segoe UI',Arial,sans-serif;text-align:center;margin:0;padding:8px;color:#000}
.n{font-size:56px;font-weight:800;line-height:1;margin:10px 0;letter-spacing:1px}
.c{font-size:15px;font-weight:700}.d{font-size:13px;margin:3px 0}.s{border-top:1px dashed #000;margin:10px 0}
.r{font-size:13px;margin:6px 0;text-align:left}
</style></head><body>
<div class="c">${esc(clinic?.name || texts.clinicFallback)}</div>
<div class="s"></div>
<div class="d">${esc(deptName)}</div>
<div class="n">${esc(label)}</div>
${patient ? `<div class="d"><b>${esc(patient)}</b></div>` : ''}
${v.doctorName ? `<div class="d">${esc(v.doctorName)}</div>` : ''}
${roomText ? `<div class="d"><b>${esc(roomText)}</b></div>` : ''}
${routeHtml}
<div class="s"></div>
<div class="d">${esc((ctx.now || new Date()).toLocaleString('uz-UZ'))}</div>
${opts.printOnLoad ? '<script>window.onload=()=>{window.print();setTimeout(()=>window.close(),500)}</script>' : ''}
</body></html>`;
}

/* ── Shu kompyuterning sozlamasi ───────────────────────────────────────── */

const AUTO_KEY = 'xclinic.ticket.auto';
const PRINTER_KEY = 'xclinic.ticket.printer';

export interface TicketPrefs {
    /** Qabul navbatga qo'yilishi bilan talon o'zi chiqsin */
    auto: boolean;
    /** Printer nomi (faqat dastur ichida); '' — Windows'dagi asosiy printer */
    printer: string;
}

function storage(): Storage | null {
    try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}

export function getTicketPrefs(): TicketPrefs {
    const s = storage();
    /* Sukut bo'yicha: dastur ichida YOQIQ (egasi «avtomatik chiqsin» dedi —
       printer odatda dastur o'rnatilgan registratura kompyuterida). Brauzerda
       O'CHIQ: shifokor kompyuteri, telefon va demo sayt har bemorda bosish
       oynasini ochmasin; kerak bo'lsa Sozlamalarda yoqiladi. */
    const saved = s?.getItem(AUTO_KEY);
    const auto = saved === null || saved === undefined ? canPrintSilently() : saved !== '0';
    return { auto, printer: s?.getItem(PRINTER_KEY) || '' };
}

export function setTicketPrefs(next: Partial<TicketPrefs>): TicketPrefs {
    const s = storage();
    if (s && next.auto !== undefined) s.setItem(AUTO_KEY, next.auto ? '1' : '0');
    if (s && next.printer !== undefined) s.setItem(PRINTER_KEY, next.printer);
    return getTicketPrefs();
}

/* ── Bosish ────────────────────────────────────────────────────────────── */

export interface PrinterInfo { name: string; displayName: string }

interface ElectronPrint {
    printSilent?: (html: string, deviceName?: string) => Promise<{ ok: boolean; error?: string }>;
    listPrinters?: () => Promise<PrinterInfo[]>;
}

function bridge(): ElectronPrint | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { electron?: ElectronPrint }).electron || null;
}

/** Dastur ichidami (oynasiz bosish bormi) */
export function canPrintSilently(): boolean {
    return typeof bridge()?.printSilent === 'function';
}

export async function listPrinters(): Promise<PrinterInfo[]> {
    const b = bridge();
    if (!b?.listPrinters) return [];
    try { return await b.listPrinters(); } catch { return []; }
}

export type TicketPrintResult = 'printed' | 'dialog' | 'blocked' | 'failed';

/**
 * Talonni chiqaradi. Dastur ichida — oynasiz, tanlangan printerga; brauzerda —
 * bosish oynasi bilan. Natija chaqiruvchiga: xato bo'lsa u xabar beradi.
 */
export async function printVisitTicket(v: Visit, ctx: TicketContext): Promise<TicketPrintResult> {
    const b = bridge();
    if (b?.printSilent) {
        try {
            const r = await b.printSilent(ticketHtml(v, ctx), getTicketPrefs().printer || undefined);
            return r?.ok ? 'printed' : 'failed';
        } catch { return 'failed'; }
    }
    const w = window.open('', '_blank', 'width=380,height=520');
    if (!w) return 'blocked';
    w.document.write(ticketHtml(v, ctx, { printOnLoad: true }));
    w.document.close();
    return 'dialog';
}

/** Navbatga qo'yilgan qabul — talon avtomatik chiqadimi */
export function shouldAutoPrint(v: Pick<Visit, 'status' | 'queueNumber'>): boolean {
    return getTicketPrefs().auto && v.queueNumber != null && (!v.status || v.status === 'Waiting');
}
