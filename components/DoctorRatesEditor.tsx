import React, { useState, useEffect, useCallback } from 'react';
import { Plus, X, Check, Loader2 } from 'lucide-react';
import { api } from '../services/api';
import { Department, Service, ServiceCategory } from '../types';

import { useLanguage } from '../context/LanguageContext';
/* ─────────────────────────────────────────────────────────────────────────────
   SHIFOKOR STAVKALARI.

   Ilgari bu jadval Moliya → Ulush → «Stavkalar» vkladkasida turardi va u
   yerda birinchi ish shifokorni RO'YXATDAN TANLASH edi. Ya'ni odam
   xodimni sozlash uchun uning kartasidan chiqib, boshqa bo'limga borib,
   o'sha odamni qaytadan qidirishi kerak bo'lardi.

   Endi u xodim kartasining ichida: kim ochilgan bo'lsa, stavka o'shaniki.

   Qoida — stavka ANIQROQDAN umumiyga qarab tanlanadi: xizmat → kategoriya →
   bo'lim → umumiy stavka → kartadagi foiz (`backend/payroll.ts`, `pickRate`).
   Jadval bo'sh bo'lsa hisob avvalgidek ishlaydi.
   ───────────────────────────────────────────────────────────────────────────── */

const inputCls = 'h-10 rounded-lg border border-line bg-transparent px-3 text-sm focus:ring-2 focus:ring-primary-500 outline-none';

interface Props {
    doctorId: string;
    /** Kartadagi umumiy foiz — oxirgi zaxira qiymat sifatida ko'rsatiladi */
    fallbackPercent?: number | null;
    departments?: Department[];
    services?: Service[];
    clinicId?: string;
    addToast?: (type: 'success' | 'error' | 'info', msg: string) => void;
}

type Row = { serviceId: string; categoryId: string; departmentId: string; percent: string; role: string };

export const DoctorRatesEditor: React.FC<Props> = ({
    doctorId, fallbackPercent, departments = [], services: servicesProp, clinicId, addToast,
}) => {
    const { t } = useLanguage();
    const [rows, setRows] = useState<Row[]>([]);
    const [services, setServices] = useState<Service[]>(servicesProp || []);
    const [categories, setCategories] = useState<ServiceCategory[]>([]);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const load = useCallback(async (id: string) => {
        if (!id) { setRows([]); return; }
        setLoading(true); setError('');
        try {
            const list = await api.payroll.rates(id);
            setRows(list.map((r: any) => ({
                serviceId: r.serviceId != null ? String(r.serviceId) : '',
                categoryId: r.categoryId || '',
                departmentId: r.departmentId || '',
                percent: String(r.percent),
                role: r.role || 'Doctor',
            })));
        } catch (e: any) {
            setError(e?.message || 'Stavkalar yuklanmadi');
        } finally { setLoading(false); }
    }, []);

    useEffect(() => { load(doctorId); }, [doctorId, load]);

    /* Prayslist — faqat kerak bo'lganda. Karta ochilishi og'irlashmasin. */
    useEffect(() => {
        if (services.length > 0 || !clinicId) return;
        api.services.getAll(clinicId).then(setServices).catch(() => setServices([]));
    }, [services.length, clinicId]);

    /* Kategoriya nomlari — bo'lim ichidagi qatorlar uchun */
    useEffect(() => {
        if (!clinicId) return;
        api.categories.getAll(clinicId).then(setCategories).catch(() => setCategories([]));
    }, [clinicId]);

    const save = async () => {
        setBusy(true); setError('');
        try {
            await api.payroll.saveRates(doctorId, rows.map(r => ({
                serviceId: r.serviceId ? Number(r.serviceId) : null,
                categoryId: r.categoryId || null,
                departmentId: r.departmentId || null,
                percent: Number(r.percent) || 0,
                role: r.role,
            })));
            addToast?.('success', t('doctorrateseditor.stavkalar_saqlandi'));
            await load(doctorId);
        } catch (e: any) {
            setError(e?.message || t('ui.saqlanmadi'));
        } finally { setBusy(false); }
    };

    /* BO'LIM FOIZI — har bo'lim alohida qator (klinika so'rovi 2026-12-16).
       Ilgari buning uchun «qator qo'shish» → «Barcha xizmatlar» + bo'lim
       terish kerak edi va klinika bu imkoniyatni topa olmadi. Qator —
       o'sha `DoctorServiceRate` (xizmatsiz, bo'limli, shifokor roli);
       katak bo'shatilsa qator o'chadi va umumiy foiz ishlaydi. */
    const isDeptRow = (r: Row) => !r.serviceId && !r.categoryId && !!r.departmentId && r.role === 'Doctor';
    const activeDepts = departments.filter(d => d.isActive);

    /* KATEGORIYA FOIZI — bo'lim ichidagi kichik bo'limlar (klinika so'rovi
       2026-12-19: «stomatologiyaning ichida terapiya, jarrohlik… — har
       biriga foiz»). Kategoriya — prayslistdagi toifa; bo'lim ostida shu
       bo'lim xizmatlarida uchraydigan toifalar chiqadi. Qator —
       xizmatsiz, kategoriyali, bo'limli `DoctorServiceRate`. */
    const isCatRow = (r: Row) => !r.serviceId && !!r.categoryId && r.role === 'Doctor';
    const sameSlot = (r: Row, depId: string, catId: string) =>
        catId ? isCatRow(r) && r.categoryId === catId && r.departmentId === depId
              : isDeptRow(r) && r.departmentId === depId;
    const slotPercent = (depId: string, catId = '') => rows.find(r => sameSlot(r, depId, catId))?.percent ?? '';
    const setSlotPercent = (depId: string, catId: string, value: string) => setRows(rs => {
        const idx = rs.findIndex(r => sameSlot(r, depId, catId));
        if (value === '') return idx >= 0 ? rs.filter((_, j) => j !== idx) : rs;
        if (idx >= 0) return rs.map((r, j) => j === idx ? { ...r, percent: value } : r);
        return [...rs, { serviceId: '', categoryId: catId, departmentId: depId, percent: value, role: 'Doctor' }];
    });
    const catName = (id: string) => categories.find(c => c.id === id)?.name
        || services.find(s => s.categoryId === id)?.category?.name || '';
    /* Bo'limda BITTA kategoriya bo'lsa va hamma xizmati o'shanda bo'lsa,
       kategoriya qatori bo'lim qatorining takrori («Kardiologiya» ostida
       «Kardiologiya») — ko'rsatilmaydi. Kategoriyasiz xizmati bor bo'lsa
       ko'rsatiladi: u holda ikki foiz haqiqatan farq qilishi mumkin.
       Yashirilgan bo'lsa ham saqlangan qator o'chmaydi. */
    const deptCategories = (depId: string) => {
        const own = services.filter(s => s.departmentId === depId);
        const ids = new Set(own.filter(s => s.categoryId).map(s => s.categoryId as string));
        const list = [...ids].map(id => ({ id, name: catName(id) })).filter(c => c.name)
            .sort((a, b) => a.name.localeCompare(b.name));
        const hasPlain = own.some(s => !s.categoryId);
        const keepSaved = (id: string) => slotPercent(depId, id) !== '';
        return list.length >= 2 || hasPlain ? list : list.filter(c => keepSaved(c.id));
    };
    /* Kategoriya qatorlari «Alohida xizmatlar» ro'yxatida ko'rinmaydi — ular
       bo'lim ostida. Assistent kategoriyasi (faqat API dan) ham shu yerda
       yashiringan holda saqlanib qoladi. */
    const extraRows = rows.map((r, i) => ({ r, i })).filter(({ r }) => !isDeptRow(r) && !r.categoryId);
    /* Bo'sh bo'lim katagida ko'rinadigan foiz — hisob AYNAN shuni oladi:
       umumiy stavka qatori bo'lsa o'sha, bo'lmasa kartadagi foiz. */
    const generalRow = rows.find(r => !r.serviceId && !r.departmentId && r.role === 'Doctor' && r.percent !== '');
    const deptFallback = generalRow ? generalRow.percent : fallbackPercent != null ? String(fallbackPercent) : '0';

    return (
        <div className="space-y-3">
            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            {!loading && activeDepts.length > 0 && (
                <div>
                    <h4 className="text-sm font-semibold text-ink">{t('doctorrateseditor.deptTitle')}</h4>
                    <p className="text-xs text-muted mt-0.5 mb-2">
                        {t('doctorrateseditor.deptHint')} ({deptFallback}%).
                    </p>
                    <div className="rounded-lg border border-line divide-y divide-line">
                        {activeDepts.map(d => {
                            const own = slotPercent(d.id);
                            const cats = deptCategories(d.id);
                            return (
                                <div key={d.id}>
                                    <PercentRow label={d.name} value={own} placeholder={deptFallback}
                                        onChange={v => setSlotPercent(d.id, '', v)} />
                                    {cats.length > 0 && (
                                        <div data-testid="rate-categories" className="pb-1.5">
                                            {cats.map(c => (
                                                <PercentRow key={c.id} sub label={c.name}
                                                    ariaLabel={`${d.name} · ${c.name} — %`}
                                                    value={slotPercent(d.id, c.id)}
                                                    placeholder={own !== '' ? own : deptFallback}
                                                    onChange={v => setSlotPercent(d.id, c.id, v)} />
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                    <p className="text-xs text-faint mt-1.5">{t('doctorrateseditor.catHint')}</p>
                </div>
            )}

            <div>
                <h4 className="text-sm font-semibold text-ink">{t('doctorrateseditor.serviceTitle')}</h4>
                <p className="text-xs text-muted mt-0.5">{t('doctorrateseditor.stavka_aniqroqdan_umumiyga_qarab')}
                    {fallbackPercent != null ? ` (${fallbackPercent}%)` : ''}.</p>
            </div>

            {loading ? (
                <p className="text-sm text-faint py-6 text-center">{t('ui.yuklanmoqda')}</p>
            ) : extraRows.length === 0 ? (
                <p className="text-sm text-faint py-3 text-center">
                    {t('doctorrateseditor.stavka_yoq_kartadagi_umumiy')}
                </p>
            ) : (
                <div className="space-y-2">
                    {extraRows.map(({ r, i }) => (
                        <div key={i} className="flex flex-wrap items-center gap-2">
                            <select value={r.serviceId}
                                onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, serviceId: e.target.value } : x))}
                                className={inputCls + ' flex-1 min-w-[180px]'}>
                                <option value="">{t('doctorrateseditor.barcha_xizmatlar')}</option>
                                {services.map(sv => (
                                    <option key={sv.id} value={String(sv.id)}>{sv.name}</option>
                                ))}
                            </select>

                            <select value={r.departmentId}
                                onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, departmentId: e.target.value } : x))}
                                className={inputCls + ' min-w-[150px]'}>
                                <option value="">{t('ui.barcha_bolimlar')}</option>
                                {departments.filter(d => d.isActive).map(d => (
                                    <option key={d.id} value={d.id}>{d.name}</option>
                                ))}
                            </select>

                            <select value={r.role}
                                onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, role: e.target.value } : x))}
                                className={inputCls + ' min-w-[120px]'}>
                                <option value="Doctor">{t('common.doctor')}</option>
                                <option value="Assistant">Assistent</option>
                            </select>

                            <div className="relative w-24">
                                <input type="number" value={r.percent} placeholder="0"
                                    onChange={e => setRows(rs => rs.map((x, j) => j === i ? { ...x, percent: e.target.value } : x))}
                                    className={inputCls + ' w-full text-right pr-7'} />
                                <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-faint">%</span>
                            </div>

                            <button type="button" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))}
                                className="p-2 text-faint hover:text-red-600">
                                <X className="w-4 h-4" />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            <div className="flex items-center gap-2 pt-1">
                <button type="button"
                    onClick={() => setRows(rs => [...rs, { serviceId: '', categoryId: '', departmentId: '', percent: '', role: 'Doctor' }])}
                    className="flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-line rounded-lg hover:bg-elevated">
                    <Plus className="w-4 h-4" /> {t('doctorrateseditor.qator_qoshish')}
                </button>
                <button type="button" onClick={save} disabled={busy}
                    className="ml-auto flex items-center gap-1.5 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                    {t('doctorrateseditor.stavkalarni_saqlash')}
                </button>
            </div>
        </div>
    );
};

/** Bitta foiz katagi: bo'lim qatori yoki uning ostidagi kategoriya (`sub`) */
const PercentRow: React.FC<{
    label: string; value: string; placeholder: string; onChange: (v: string) => void;
    sub?: boolean; ariaLabel?: string;
}> = ({ label, value, placeholder, onChange, sub, ariaLabel }) => (
    <label className={`flex items-center gap-3 px-3 ${sub ? 'py-1 pl-7' : 'py-2'}`}>
        <span className={`flex-1 min-w-0 truncate ${sub ? 'text-[13px] text-muted' : 'text-sm text-ink'}`}>
            {sub && <span aria-hidden className="text-faint mr-1.5">└</span>}{label}
        </span>
        <span className={`relative shrink-0 ${sub ? 'w-20' : 'w-24'}`}>
            <input type="number" min={0} max={100} inputMode="decimal"
                aria-label={ariaLabel || `${label} — %`}
                value={value} placeholder={placeholder}
                onChange={e => onChange(e.target.value)}
                className={inputCls + ` w-full text-right pr-7 ${sub ? 'h-9' : ''}`} />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-faint">%</span>
        </span>
    </label>
);
