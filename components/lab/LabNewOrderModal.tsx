import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { LabTest, Patient } from '../../types';
import { api } from '../../services/api';
import { useLanguage, tr } from '../../context/LanguageContext';
import { formatFullName, formatNumber } from '../../utils/format';
import { DoctorPicker } from '../DoctorPicker';
import { QuickPatient, PatientDraft, EMPTY_DRAFT } from '../payment/QuickPatient';
import { validatePatient } from '../../shared/validation';

/* ─────────────────────────────────────────────────────────────────────────────
   TASHQI YO'LLANMA — ko'chadan kelgan bemor (shifokor yo'llanmasi bilan
   yoki o'zi). Odatdagi yo'l esa Qabul → «Tahlilga yuborish».

   2026-11-29 (registrator maslahati bo'yicha):
     · bemor ro'yxati `<select>` edi — xotiradagi 500 bemor, qidiruvsiz.
       Endi to'lov oynasidagi bilan BIR XIL qidiruv: serverdan, va yangi
       bemor shu oynaning o'zida (familiya, ism, jins);
     · «Ro'yxatdan tanlang» ga qaytarilsa eski ism qolib ketardi va yo'llanma
       kartaga bog'lanmasdan yaratilardi — endi bemor faqat tanlanadi;
     · tahlillar ro'yxati ustida qidiruv (katalog 50+ bo'ladi);
     · «Oddiy / Shoshilinch» select — bitta belgi;
     · xato oynaning ichida (ilgari oyna ortidagi sahifada chiqardi).
   ───────────────────────────────────────────────────────────────────────────── */

interface Props {
    tests: LabTest[];
    doctors: any[];
    defaultDoctorName?: string;
    defaultDoctorId?: string;
    onClose: () => void;
    onCreated: () => Promise<void> | void;
}

export const LabNewOrderModal: React.FC<Props> = ({ tests, doctors, defaultDoctorName, defaultDoctorId, onClose, onCreated }) => {
    const { t } = useLanguage();
    const [picked, setPicked] = useState<Patient | null>(null);
    const [isNew, setIsNew] = useState(false);
    const [draft, setDraft] = useState<PatientDraft>(EMPTY_DRAFT);
    const [duplicates, setDuplicates] = useState<Patient[]>([]);
    const [doctorId, setDoctorId] = useState(defaultDoctorId || '');
    const [doctorName, setDoctorName] = useState(defaultDoctorName || '');
    const [testIds, setTestIds] = useState<string[]>([]);
    const [urgent, setUrgent] = useState(false);
    const [query, setQuery] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? tests.filter(x => x.name.toLowerCase().includes(q) || String(x.code || '').toLowerCase().includes(q)) : tests;
    }, [tests, query]);
    const total = useMemo(() => tests.filter(x => testIds.includes(x.id)).reduce((s, x) => s + x.price, 0), [tests, testIds]);

    /** Kimga yoziladi — to'lov oynasidagi bilan bir xil qoida.
     *  `undefined` — to'xtash kerak, sabab ekranda. */
    const resolvePatient = async (force: boolean): Promise<Patient | undefined> => {
        if (picked) return picked;
        if (!isNew) { setError(t('laborders.bemor_va_kamida_bitta')); return undefined; }
        const checked: any = validatePatient({
            firstName: draft.firstName, lastName: draft.lastName, gender: draft.gender, phone: draft.phone,
        });
        if (!checked.ok) { setError(checked.error); return undefined; }
        try {
            const created = await api.patients.create({
                firstName: draft.firstName.trim(), lastName: draft.lastName.trim(),
                phone: draft.phone.trim(), gender: draft.gender,
                ...(force ? { force: true } : {}),
            } as any);
            setPicked(created); setDuplicates([]);
            return created;
        } catch (e: any) {
            if (e?.status === 409 && e?.data?.code === 'DUPLICATE_PATIENT') {
                setDuplicates(e.data.matches || []);
                return undefined;
            }
            throw e;
        }
    };

    const submit = async (force = false) => {
        if (testIds.length === 0) { setError(t('laborders.bemor_va_kamida_bitta')); return; }
        setSaving(true); setError('');
        try {
            const patient = await resolvePatient(force);
            if (!patient) return;
            await api.labOrders.create({
                patientId: patient.id,
                patientName: formatFullName(patient),
                doctorId: doctorId || undefined,
                doctorName,
                testIds,
                priority: urgent ? 'Urgent' : 'Normal',
            });
            await onCreated();
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('laborders.yollanma_yaratilmadi'));
        } finally { setSaving(false); }
    };

    const close = () => { if (!saving) onClose(); };

    return (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={close}>
            <div role="dialog" aria-modal="true" aria-labelledby="lab-new-title"
                className="bg-surface sm:rounded-xl w-full max-w-2xl h-[100dvh] sm:h-auto sm:max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="px-5 py-4 border-b border-line flex items-center justify-between">
                    <h3 id="lab-new-title" className="font-semibold text-ink">{t('lab.newOrder')}</h3>
                    <button type="button" onClick={close} aria-label={t('common.close')} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto flex-1">
                    <div className="grid grid-cols-1 gap-4">
                        <div>
                            <p className="text-sm font-medium text-muted mb-1.5">{t('common.patient')}</p>
                            <QuickPatient
                                enabled
                                picked={picked}
                                onPick={p => { setPicked(p); setDuplicates([]); setError(''); }}
                                isNew={isNew}
                                onToggleNew={v => { setIsNew(v); setDuplicates([]); setError(''); }}
                                draft={draft}
                                onDraftChange={setDraft}
                                duplicates={duplicates}
                                onForceNew={() => submit(true)}
                                locked={saving}
                                busy={saving}
                            />
                        </div>
                        <div className="sm:max-w-sm">
                        <DoctorPicker
                            label={t('common.doctor')}
                            doctors={doctors as any}
                            value={doctorId}
                            emptyLabel="—"
                            onChange={(id) => {
                                const d = (doctors as any[]).find(x => x.id === id);
                                setDoctorId(id);
                                // Nom — SNIMOK: yo'llanmada o'sha paytdagi nom qoladi
                                setDoctorName(d ? formatFullName(d) : '');
                            }}
                        />
                        </div>
                    </div>

                    <div>
                        <div className="flex items-center gap-3 mb-2">
                            <p className="text-sm font-medium text-muted">{t('lab.tests')}</p>
                            <div className="relative ml-auto w-56">
                                <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
                                <input value={query} onChange={e => setQuery(e.target.value)}
                                    aria-label={t('lab.testSearch')} placeholder={t('lab.testSearch')}
                                    className="w-full h-9 pl-8 pr-2 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500" />
                            </div>
                        </div>
                        <div className="border border-line rounded-lg divide-y divide-line max-h-64 overflow-y-auto">
                            {shown.map(x => {
                                const checked = testIds.includes(x.id);
                                return (
                                    <label key={x.id} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer hover:bg-elevated">
                                        <input type="checkbox" checked={checked}
                                            onChange={() => setTestIds(ids => checked ? ids.filter(i => i !== x.id) : [...ids, x.id])}
                                            className="w-4 h-4 rounded border-line text-primary-600 focus:ring-primary-500" />
                                        <span className="flex-1 min-w-0">
                                            <span className="block text-sm font-medium text-ink truncate">{x.name}</span>
                                            <span className="block text-xs text-muted">
                                                {x.code} · {x.sampleType} · {x.turnaroundHours} {tr('visit.hours')}
                                            </span>
                                        </span>
                                        <span className="text-sm tabular-nums text-muted">{formatNumber(x.price)}</span>
                                    </label>
                                );
                            })}
                            {shown.length === 0 && <p className="px-3 py-4 text-sm text-muted">{t('lab.testNone')}</p>}
                        </div>
                    </div>

                    <div className="flex items-center gap-4">
                        <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
                            <input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)}
                                className="w-4 h-4 rounded border-line text-red-600 focus:ring-red-500" />
                            {t('lab.urgent')}
                        </label>
                        <p className="ml-auto text-right">
                            <span className="text-sm text-muted">{t('common.totalLabel')}</span>
                            <span className="font-semibold text-ink tabular-nums">{formatNumber(total)} {t('ui.som')}</span>
                        </p>
                    </div>
                </div>

                {error && (
                    <p role="alert" className="mx-5 mb-1 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                )}
                <div className="px-5 py-4 border-t border-line flex justify-end gap-2">
                    <button type="button" onClick={close} className="h-10 px-4 text-sm font-medium text-muted hover:bg-elevated rounded-lg">
                        {t('common.cancel')}
                    </button>
                    <button type="button" onClick={() => submit()} disabled={saving}
                        className="h-10 px-4 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                        {saving ? t('ui.saqlanmoqda_2') : t('ui.yaratish')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default LabNewOrderModal;
