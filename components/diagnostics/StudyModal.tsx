import React from 'react';
import { CheckCircle, Printer, Trash2, Upload, X } from 'lucide-react';
import { DiagnosticStudy, MODALITY_LABELS } from '../../types';
import { getFileUrl } from '../../services/api';
import { useLanguage } from '../../context/LanguageContext';
import { formatDate, formatNumber } from '../../utils/format';
import { confirmAction } from '../../services/confirm';

/* ─────────────────────────────────────────────────────────────────────────────
   XULOSA OYNASI — tavsif, xulosa, rasmlar.

   2026-11-29 (diagnost maslahati bo'yicha):
     · xato oynaning ICHIDA (ilgari oyna ortidagi sahifada chiqardi —
       «to'lanmagan» 402 ni diagnost ko'rmasdi);
     · saqlanmagan matn bilan yopilsa — so'raydi (ilgari fon yoki × bosilsa
       yozilgan xulosa jimgina yo'qolardi);
     · bo'sh xulosa «Tayyor» bo'lmaydi;
     · to'lanmagan tekshiruv chop etilmaydi — qoralama esa saqlanadi
       (to'siq natijani BERISHGA, yozishga emas);
     · tayyor xulosa kim va qachon yozgani bilan ko'rinadi; o'chirish faqat
       tayyor bo'lmaganida va huquq bo'lsa (server ham shunday).
   ───────────────────────────────────────────────────────────────────────────── */

type Row = DiagnosticStudy & { paid?: boolean | null; due?: number | null };

interface Props {
    study: Row;
    draft: { findings: string; conclusion: string };
    setDraft: React.Dispatch<React.SetStateAction<{ findings: string; conclusion: string }>>;
    saving: boolean;
    uploading: boolean;
    error: string;
    canWrite: boolean;
    canDelete: boolean;
    canUpload: boolean;
    onClose: () => void;
    onSave: (markCompleted: boolean) => void;
    onDelete: () => void;
    onPrint: () => void;
    onUpload: (file: File) => void;
}

export const StudyModal: React.FC<Props> = ({
    study, draft, setDraft, saving, uploading, error, canWrite, canDelete, canUpload,
    onClose, onSave, onDelete, onPrint, onUpload,
}) => {
    const { t } = useLanguage();
    const done = study.status === 'Completed';
    const dirty = canWrite && (draft.findings !== (study.findings || '') || draft.conclusion !== (study.conclusion || ''));
    const unpaid = study.paid === false;
    const canPrint = !unpaid && !!(draft.conclusion.trim() || draft.findings.trim());

    const close = async () => {
        if (dirty && !await confirmAction({ title: t('diag.unsavedClose'), confirmLabel: t('common.close') })) return;
        onClose();
    };

    const area = 'w-full px-3 py-2 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500 read-only:bg-elevated read-only:focus:ring-0';

    return (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-stretch sm:items-center justify-center p-0 sm:p-4" onClick={close}>
            <div role="dialog" aria-modal="true" aria-labelledby="study-title"
                className="bg-surface sm:rounded-xl w-full max-w-3xl h-[100dvh] sm:h-auto sm:max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
                <div className="px-5 py-4 border-b border-line flex items-center gap-3">
                    <div className="min-w-0">
                        <h3 id="study-title" className="font-semibold text-ink truncate">{study.patientName}</h3>
                        <p className="text-xs text-muted truncate">{MODALITY_LABELS[study.modality] || study.modality} · {study.name}</p>
                        {done ? (
                            <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                <CheckCircle className="w-3.5 h-3.5" />
                                {t('ui.tayyor')}{study.performedByName ? ` · ${study.performedByName}` : ''}{study.performedAt ? ` · ${formatDate(study.performedAt)}` : ''}
                            </p>
                        ) : unpaid ? (
                            <p className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-400">
                                {t('ui.tolanmagan')}{study.due ? ` · ${formatNumber(study.due)} ${t('ui.som')}` : ''} · {t('diag.unpaidHint')}
                            </p>
                        ) : null}
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                        <button type="button" aria-label={t('diag.printConclusion')} onClick={onPrint} disabled={!canPrint}
                            title={unpaid ? t('diag.printUnpaid') : t('diag.printConclusion')}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-faint hover:text-ink hover:bg-elevated disabled:opacity-40 disabled:cursor-not-allowed">
                            <Printer className="w-5 h-5" />
                        </button>
                        <button type="button" onClick={close} aria-label={t('common.close')}
                            className="h-9 w-9 inline-flex items-center justify-center rounded-lg text-faint hover:text-ink hover:bg-elevated">
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                <div className="p-5 overflow-y-auto flex-1 space-y-4">
                    <div>
                        <label htmlFor="study-findings" className="block text-sm font-medium text-muted mb-1.5">{t('diag.findings')}</label>
                        <textarea id="study-findings" rows={6} value={draft.findings} readOnly={!canWrite} autoFocus={canWrite && !done}
                            onChange={e => setDraft(d => ({ ...d, findings: e.target.value }))}
                            className={area} placeholder={t('diag.findingsPh')} />
                    </div>
                    <div>
                        <label htmlFor="study-conclusion" className="block text-sm font-medium text-muted mb-1.5">{t('diag.conclusion')}</label>
                        <textarea id="study-conclusion" rows={3} value={draft.conclusion} readOnly={!canWrite}
                            onChange={e => setDraft(d => ({ ...d, conclusion: e.target.value }))}
                            className={area} placeholder={t('diag.conclusionPh')} />
                    </div>

                    <div>
                        <div className="flex items-center gap-3 mb-2">
                            <p className="text-sm font-medium text-muted">{t('diag.images')}</p>
                            {canUpload && (
                                <label className="ml-auto inline-flex items-center gap-1.5 h-8 px-3 text-xs font-medium border border-line rounded-lg cursor-pointer hover:bg-elevated">
                                    <Upload className="w-3.5 h-3.5" />
                                    {uploading ? t('ui.yuklanmoqda_2') : t('diagnostics.rasm_qoshish')}
                                    <input type="file" accept="image/*" className="hidden" disabled={uploading}
                                        onChange={e => { const f = e.target.files?.[0]; if (f) onUpload(f); e.target.value = ''; }} />
                                </label>
                            )}
                        </div>
                        {study.files?.length ? (
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                                {study.files.map(f => (
                                    <a key={f.id} href={getFileUrl('study-file', f.id)} target="_blank" rel="noopener noreferrer"
                                        className="block aspect-square rounded-lg overflow-hidden border border-line">
                                        <img src={getFileUrl('study-file', f.id)} alt={f.caption || ''} className="w-full h-full object-cover" />
                                    </a>
                                ))}
                            </div>
                        ) : (
                            <p className="text-xs text-faint">{t('diag.noImages')}</p>
                        )}
                    </div>
                </div>

                {error && (
                    <p role="alert" className="mx-5 mb-1 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300">{error}</p>
                )}
                {(canWrite || (canDelete && !done)) && (
                    <div className="px-5 py-4 border-t border-line flex flex-wrap items-center justify-end gap-2">
                        {canDelete && !done && (
                            <button type="button" onClick={onDelete}
                                className="mr-auto inline-flex items-center gap-1.5 h-10 px-3 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg">
                                <Trash2 className="w-4 h-4" /> {t('diag.delete')}
                            </button>
                        )}
                        {canWrite && (
                            <>
                                <button type="button" onClick={() => onSave(false)} disabled={saving || !dirty}
                                    className="h-10 px-4 text-sm font-medium border border-line rounded-lg hover:bg-elevated disabled:opacity-50">
                                    {t('common.save')}
                                </button>
                                {!done && (
                                    <button type="button" onClick={() => onSave(true)} disabled={saving || !draft.conclusion.trim()}
                                        title={!draft.conclusion.trim() ? t('diag.needConclusion') : undefined}
                                        className="h-10 px-4 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700 disabled:opacity-50">
                                        {t('diagnostics.tayyor_deb_belgilash')}
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default StudyModal;
