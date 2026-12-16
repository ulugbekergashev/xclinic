import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Modality, MODALITY_LABELS, Patient, Service } from '../../types';
import { api } from '../../services/api';
import { useLanguage } from '../../context/LanguageContext';
import { formatFullName, formatNumber } from '../../utils/format';
import { QuickPatient, PatientDraft, EMPTY_DRAFT } from '../payment/QuickPatient';
import { validatePatient } from '../../shared/validation';

/* ─────────────────────────────────────────────────────────────────────────────
   YANGI TEKSHIRUV — ko'chadan kelgan bemor (odatdagi yo'l esa qabul varag'i
   → «Diagnostikaga yuborish»).

   2026-11-29 (registrator maslahati bo'yicha):
     · bemor `<select>` (xotiradagi 500 bemor, qidiruvsiz) o'rniga to'lov
       oynasidagi qidiruv — yangi bemor shu yerda;
     · xizmat tanlansa tur va narx O'ZI: narx katalogdan, `serviceId` serverga
       ketadi (ilgari narx brauzerdan kelar va qo'lda o'zgartirilardi);
     · «Ro'yxatda yo'q» — faqat shunda tur, nom va narx qo'lda;
     · xato oynaning ichida.
   ───────────────────────────────────────────────────────────────────────────── */

const MODALITIES: Modality[] = ['UZI', 'EKG', 'RENTGEN', 'ENDOSKOPIYA', 'MRT', 'KT'];

/** Xizmat nomidan tekshiruv turi — katalogda tur maydoni yo'q */
export const guessModality = (name: string): Modality => {
    const n = name.toLowerCase();
    if (/ekg|elektrokardio/.test(n)) return 'EKG';
    if (/mrt/.test(n)) return 'MRT';
    if (/\bkt\b|tomograf/.test(n)) return 'KT';
    if (/rentgen|opg|pritsel|flyuoro/.test(n)) return 'RENTGEN';
    if (/endoskop|gastro|kolono|fgds/.test(n)) return 'ENDOSKOPIYA';
    return 'UZI';
};

interface Props {
    services: Service[];
    departmentId?: string | null;
    currentUserName?: string;
    showMoney: boolean;
    onClose: () => void;
    onCreated: () => Promise<void> | void;
}

export const StudyNewModal: React.FC<Props> = ({ services, departmentId, currentUserName, showMoney, onClose, onCreated }) => {
    const { t } = useLanguage();
    const [picked, setPicked] = useState<Patient | null>(null);
    const [isNew, setIsNew] = useState(false);
    const [draft, setDraft] = useState<PatientDraft>(EMPTY_DRAFT);
    const [duplicates, setDuplicates] = useState<Patient[]>([]);
    const [serviceId, setServiceId] = useState('');
    const [manual, setManual] = useState(services.length === 0);
    const [modality, setModality] = useState<Modality>('UZI');
    const [name, setName] = useState('');
    const [price, setPrice] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const service = useMemo(() => services.find(s => String(s.id) === serviceId) || null, [services, serviceId]);

    const resolvePatient = async (force: boolean): Promise<Patient | undefined> => {
        if (picked) return picked;
        if (!isNew) { setError(t('diagnostics.bemor_va_tekshiruv_nomi')); return undefined; }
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
        const studyName = manual ? name.trim() : service?.name || '';
        if (!studyName) { setError(t('diagnostics.bemor_va_tekshiruv_nomi')); return; }
        setSaving(true); setError('');
        try {
            const patient = await resolvePatient(force);
            if (!patient) return;
            await api.studies.create({
                patientId: patient.id,
                patientName: formatFullName(patient),
                modality: manual ? modality : guessModality(studyName),
                name: studyName,
                ...(manual ? { price: Number(price) || 0 } : { serviceId: service!.id as any, price: service!.price }),
                departmentId: departmentId || null,
                orderedByName: currentUserName || null,
            } as any);
            await onCreated();
        } catch (e: any) {
            setError(e?.data?.error || e?.message || t('diag.createFailed'));
        } finally { setSaving(false); }
    };

    const close = () => { if (!saving) onClose(); };
    const ctl = 'w-full h-10 px-3 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500';

    return (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={close}>
            <div role="dialog" aria-modal="true" aria-labelledby="study-new-title"
                className="bg-surface sm:rounded-xl w-full max-w-lg h-[100dvh] sm:h-auto sm:max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="px-5 py-4 border-b border-line flex items-center justify-between">
                    <h3 id="study-new-title" className="font-semibold text-ink">{t('diag.newStudy')}</h3>
                    <button type="button" onClick={close} aria-label={t('common.close')} className="text-faint hover:text-muted"><X className="w-5 h-5" /></button>
                </div>
                <div className="p-5 space-y-4 overflow-y-auto flex-1">
                    <div>
                        <p className="text-sm font-medium text-muted mb-1.5">{t('common.patient2')}</p>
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

                    {!manual ? (
                        <div>
                            <label htmlFor="study-service" className="block text-sm font-medium text-muted mb-1.5">{t('diag.studyName')}</label>
                            <select id="study-service" value={serviceId} onChange={e => setServiceId(e.target.value)} className={ctl}>
                                <option value="">{t('diag.fromServices')}</option>
                                {services.map(sv => (
                                    <option key={sv.id} value={sv.id}>{sv.name}{showMoney ? ` — ${formatNumber(sv.price)}` : ''}</option>
                                ))}
                            </select>
                            <button type="button" onClick={() => setManual(true)}
                                className="mt-2 text-xs font-medium text-primary-700 dark:text-primary-300 hover:underline">
                                {t('diag.notInList')}
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-3">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="study-modality" className="block text-sm font-medium text-muted mb-1.5">{t('diag.type')}</label>
                                    <select id="study-modality" value={modality} onChange={e => setModality(e.target.value as Modality)} className={ctl}>
                                        {MODALITIES.map(m => <option key={m} value={m}>{MODALITY_LABELS[m]}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label htmlFor="study-price" className="block text-sm font-medium text-muted mb-1.5">{t('diag.price')}</label>
                                    <input id="study-price" type="number" inputMode="numeric" value={price} onChange={e => setPrice(e.target.value)} className={ctl} placeholder="0" />
                                </div>
                            </div>
                            <div>
                                <label htmlFor="study-name" className="block text-sm font-medium text-muted mb-1.5">{t('diag.studyName')}</label>
                                <input id="study-name" value={name} onChange={e => setName(e.target.value)} className={ctl} placeholder={t('diag.namePh')} />
                            </div>
                            {services.length > 0 && (
                                <button type="button" onClick={() => setManual(false)}
                                    className="text-xs font-medium text-primary-700 dark:text-primary-300 hover:underline">
                                    {t('diag.backToList')}
                                </button>
                            )}
                        </div>
                    )}

                    {!manual && service && showMoney && (
                        <p className="text-right text-sm">
                            <span className="text-muted">{t('common.totalLabel')}</span>
                            <span className="font-semibold text-ink tabular-nums">{formatNumber(service.price)} {t('ui.som')}</span>
                        </p>
                    )}
                </div>

                {error && (
                    <p role="alert" className="mx-5 mb-1 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                )}
                <div className="px-5 py-4 border-t border-line flex justify-end gap-2">
                    <button type="button" onClick={close} className="h-10 px-4 text-sm font-medium text-muted hover:bg-elevated rounded-lg">{t('common.cancel2')}</button>
                    <button type="button" onClick={() => submit()} disabled={saving}
                        className="h-10 px-4 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                        {saving ? t('ui.saqlanmoqda_2') : t('ui.yaratish')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default StudyNewModal;
