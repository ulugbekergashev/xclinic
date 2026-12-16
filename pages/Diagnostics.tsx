import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { formatDate, formatNumber } from '../utils/format';
import { confirmAction } from '../services/confirm';
import { Activity, Plus, Search, X, AlertCircle, Image as ImageIcon } from 'lucide-react';
import { DiagnosticStudy, MODALITY_LABELS, Patient, Department, Service, Clinic, UserRole } from '../types';
import { api, authFetch, isDemoMode } from '../services/api';
import { useResourceSync } from '../hooks/useDataSync';
import { useLanguage, fill } from '../context/LanguageContext';
import { EmptyState } from '../components/Common';
import { printStudyConclusion } from '../utils/printForms';
import { DiagQueue } from '../components/diagnostics/DiagQueue';
import { StudyModal } from '../components/diagnostics/StudyModal';
import { StudyNewModal } from '../components/diagnostics/StudyNewModal';
import { useMedia, PHONE_MEDIA } from '../hooks/useMedia';
import { permsFor, canSeeFinance, parseAccessControl } from '../utils/accessControl';

/* ─────────────────────────────────────────────────────────────────────────────
   Diagnostika — UZI, EKG, rentgen va boshqalar.

   Laboratoriyadan farqi: natija raqam emas, balki tavsif + xulosa + rasm.
   Fayllar bemor fotolari bilan bir xil mexanizmdan foydalanadi — mahalliy
   uploads/ papkasi, ya'ni internet kerak emas va backup'ga birga tushadi.

   2026-11-29 — Laboratoriya bilan bir xil uslub (uch maslahatchi):
     · katta sarlavha yo'q; qidiruv, holat va «Yangi tekshiruv» bitta qatorda;
     · jurnal — zich jadval, eng yangisi tepada, qator bosiladi; har qatordagi
       ko'k «Xulosa» va savatcha olib tashlandi (o'chirish — oynaning ichida,
       faqat tayyor bo'lmaganida);
     · tugmalar SERVER QOIDASI bilan bir xil (`backend/permissions.ts`):
       xulosa va o'chirish — shifokor va ega; yaratish — registrator ham.
       Ilgari registrator «Xulosa»/«Boshlash»/savatchani bosib 403 olardi;
     · narx faqat moliyani ko'radiganlarga.
   ───────────────────────────────────────────────────────────────────────────── */

type Row = DiagnosticStudy & { paid?: boolean | null; due?: number | null };

/** Holat → tarjima kaliti va rang (chizish paytida `t()`) */
const STATUS: Record<string, { key: string; cls: string }> = {
    Ordered: { key: 'lab.st.ordered', cls: 'bg-elevated text-muted border-line' },
    InProgress: { key: 'diag.st.inProgress', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-900/30 dark:text-sky-300 dark:border-sky-800' },
    Completed: { key: 'ui.tayyor', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-300 dark:border-emerald-800' },
    Cancelled: { key: 'ui.bekor_qilindi', cls: 'bg-elevated text-faint border-line line-through' },
};

/** Jurnal birdaniga chizadigan qator soni */
const PAGE = 100;

interface Props {
    clinicId: string;
    patients?: Patient[];
    departments?: Department[];
    services?: Service[];
    doctors?: any[];
    currentUserName?: string;
    /** Bosma blank shapkasi uchun */
    currentClinic?: Clinic | null;
    userRole?: UserRole | string;
}

const fmtDate = (iso?: string | null) => iso ? formatDate(iso) : '—';

/** Shu manzillarga yozilsa tekshiruvlar ro'yxati eskiradi */
const STUDY_RESOURCES = ['studies', 'visits', 'payments', 'charges'] as const;

export const Diagnostics: React.FC<Props> = ({
    patients = [], departments = [], services = [], currentUserName, currentClinic, userRole,
}) => {
    const { t } = useLanguage();
    const [studies, setStudies] = useState<Row[]>([]);
    /* Telefonda jurnal — kartalar, kattaroq ekranda — jadval */
    const isPhone = useMedia(PHONE_MEDIA);
    const [search, setSearch] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');
    const [shownCount, setShownCount] = useState(PAGE);
    const [showNew, setShowNew] = useState(false);
    const [editing, setEditing] = useState<Row | null>(null);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [uploading, setUploading] = useState(false);
    /** Navbatdagi amal: `call:<id>` yoki `start:<id>` (0049) */
    const [queueBusy, setQueueBusy] = useState('');
    const [draft, setDraft] = useState({ findings: '', conclusion: '' });

    /* ── Kim nima qila oladi — server bilan bir xil ─────────────────────── */
    const isOwner = userRole === 'CLINIC_ADMIN' || userRole === 'SUPER_ADMIN';
    const isDoctor = userRole === 'DOCTOR';
    const isReception = userRole === 'RECEPTIONIST';
    const perms = permsFor(userRole, currentClinic);
    const canCreate = isOwner || ((isDoctor || isReception)
        && (perms.can('diagnostics', 'studies', 'create') || perms.can('patients', 'card', 'edit')));
    const canWrite = isOwner || isDoctor;
    const canDelete = isOwner || isDoctor;
    const canUpload = canCreate;
    const canStart = isOwner || (isDoctor && perms.can('diagnostics', 'studies', 'edit'));
    const canCall = isOwner || ((isDoctor || isReception)
        && (perms.can('diagnostics', 'studies', 'edit') || perms.can('reception', 'queue', 'edit')));
    const showMoney = isOwner || canSeeFinance(parseAccessControl(currentClinic || undefined), userRole as UserRole);

    const reload = useCallback(async () => {
        try { setStudies(await api.studies.getAll()); }
        catch (e: any) { setError(e.message || t('ui.yuklab_bolmadi')); }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { reload(); }, [reload]);

    /* Shifokor boshqa kompyuterda tekshiruv buyursa yoki kassir pulini
       olsa — ro'yxat o'zi yangilanadi. */
    useResourceSync(STUDY_RESOURCES, reload);

    const diagDept = useMemo(() => departments.find(d => d.type === 'DIAGNOSTIC'), [departments]);
    // Faqat Diagnostika bo'limiga tegishli xizmatlar (begona xizmat tushmasin)
    const diagServices = useMemo(
        () => diagDept ? services.filter(s => s.departmentId === diagDept.id) : [],
        [services, diagDept],
    );

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return [...studies]
            .sort((a, b) => String(b.orderedAt || '').localeCompare(String(a.orderedAt || '')))
            .filter(s =>
                (filterStatus === 'all' || s.status === filterStatus) &&
                (!q || s.patientName?.toLowerCase().includes(q) || s.name?.toLowerCase().includes(q))
            );
    }, [studies, search, filterStatus]);
    useEffect(() => { setShownCount(PAGE); }, [search, filterStatus]);

    const openStudy = (s: Row) => {
        setEditing(s);
        setDraft({ findings: s.findings || '', conclusion: s.conclusion || '' });
        setError('');
    };

    const saveStudy = async (markCompleted: boolean) => {
        if (!editing) return;
        setSaving(true); setError('');
        try {
            const saved = await api.studies.update(editing.id, {
                findings: draft.findings,
                conclusion: draft.conclusion,
                ...(markCompleted ? { status: 'Completed', performedByName: currentUserName || null } : {}),
            });
            await reload();
            if (markCompleted) setEditing(null);
            else setEditing(prev => prev ? { ...prev, ...(saved || {}), findings: draft.findings, conclusion: draft.conclusion } : prev);
        } catch (e: any) {
            /* 402 — to'lanmagan. Bu xato EMAS, ish tartibi: xulosa
               to'lovdan keyin beriladi. Shuning uchun alohida, aniq matn. */
            if (e?.status === 402) {
                const due = e?.data?.due ?? e?.due;
                setError(fill(t('diagnostics.tekshiruv_tolanmaganx_bemorni_kassaga'), due ? fill(t('diagnostics.x_som_qarz'), formatNumber(due)) : ''));
            } else {
                setError(e?.data?.error || e.message || t('ui.saqlanmadi'));
            }
        }
        finally { setSaving(false); }
    };

    /* Xulosa — rasmiy hujjat: klinika shapkasi, litsenziya, imzo joyi.
       Ekranda hozir kiritilayotgan matn qog'ozga tushadi (`draft`). */
    const printConclusion = () => {
        if (!editing) return;
        const patient = patients.find(p => p.id === editing.patientId);
        const opened = printStudyConclusion(
            {
                ...editing,
                findings: draft.findings ?? editing.findings,
                conclusion: draft.conclusion ?? editing.conclusion,
                modalityLabel: MODALITY_LABELS[editing.modality],
                patient,
            },
            currentClinic || undefined,
        );
        if (!opened) setError(t('diagnostics.bosma_oyna_bloklandi'));
    };

    // Rasm yuklash — bemor fotolari bilan bir xil endpoint mexanizmi
    const uploadFile = async (file: File) => {
        if (!editing) return;
        setUploading(true); setError('');
        if (isDemoMode()) {
            setError(t('diagnostics.namoyish_nusxasida_fayl_yuklab'));
            setUploading(false);
            return;
        }
        try {
            const fd = new FormData();
            fd.append('photo', file);
            const res = await authFetch(`/studies/${editing.id}/files`, { method: 'POST', body: fd });
            if (!res.ok) {
                // Server sababini aytadi (hajm, ruxsat) — uni yutib yubormaymiz
                const body = await res.json().catch(() => null);
                throw new Error(body?.error || t('diagnostics.faylYuklanmadi'));
            }
            await reload();
            const fresh = (await api.studies.getAll()).find(x => x.id === editing.id);
            if (fresh) setEditing(fresh);
        } catch (e: any) { setError(e.message || t('diagnostics.faylYuklanmadi')); }
        finally { setUploading(false); }
    };

    /* Navbat (0049): chaqirish va boshlash — ikkalasi ixtiyoriy */
    const queueAction = async (kind: 'call' | 'start', st: Row) => {
        setQueueBusy(`${kind}:${st.id}`); setError('');
        try {
            if (kind === 'call') await api.studies.call(st.id);
            else await api.studies.start(st.id);
            await reload();
        } catch (e: any) { setError(e?.data?.error || e.message || t('ui.xatolik_yuz_berdi')); }
        finally { setQueueBusy(''); }
    };

    const remove = async (id: string) => {
        if (!await confirmAction({ title: t('diagnostics.tekshiruv_ochiriladi_davom_etasizmi'), danger: true, confirmLabel: t('ui.ochirish_2') })) return;
        try { await api.studies.delete(id); setEditing(null); await reload(); }
        catch (e: any) { setError(e?.data?.error || e.message || t('ui.ochirilmadi')); }
    };

    const ctl = 'h-10 px-3 border border-line rounded-lg bg-surface text-ink text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500';
    const modalOpen = !!editing || showNew;
    const rows = filtered.slice(0, shownCount);

    /* Holat, to'lanmagan, rasmlar soni — jadvalda ham, telefon kartasida ham */
    const statusBits = (s: DiagnosticStudy) => {
        const st = STATUS[s.status] || STATUS.Ordered;
        return (
            <div className="flex flex-wrap items-center gap-1.5">
                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border ${st.cls}`}>{t(st.key as any)}</span>
                {s.paid === false && (
                    <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
                        {t('ui.tolanmagan')}{showMoney && s.due ? ` · ${formatNumber(s.due)}` : ''}
                    </span>
                )}
                {!!s.files?.length && (
                    <span className="inline-flex items-center gap-1 text-xs text-faint">
                        <ImageIcon className="w-3 h-3" /> {s.files.length}
                    </span>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-4">
            <h1 className="sr-only">{t('diag.title')}</h1>

            <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[240px]">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
                    <input value={search} onChange={e => setSearch(e.target.value)} aria-label={t('diag.searchPh')}
                        placeholder={t('diag.searchPh')} className={`${ctl} w-full pl-9`} />
                </div>
                <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
                    aria-label={t('diag.allStatuses')} className={`${ctl} w-48`}>
                    <option value="all">{t('diag.allStatuses')}</option>
                    {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{t(v.key as any)}</option>)}
                </select>
                {canCreate && (
                    <button type="button" onClick={() => setShowNew(true)}
                        className="inline-flex items-center gap-2 h-10 px-4 border border-line bg-surface text-ink rounded-lg text-sm font-medium hover:bg-elevated">
                        <Plus className="w-4 h-4" /> {t('diagnostics.yangi_tekshiruv')}
                    </button>
                )}
            </div>

            {error && !modalOpen && (
                <div role="alert" className="flex items-start gap-2 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg">
                    <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
                    <button type="button" onClick={() => setError('')} aria-label={t('common.close')} className="ml-auto text-red-400 hover:text-red-600"><X className="w-4 h-4" /></button>
                </div>
            )}

            {/* Navbat — bugungi yo'llanmalar, kelish tartibida (0049) */}
            <DiagQueue
                studies={studies}
                busyId={queueBusy}
                canCall={canCall}
                canStart={canStart}
                onCall={st => queueAction('call', st)}
                onStart={st => queueAction('start', st)}
                onOpen={openStudy}
            />

            {/* ── Jurnal ─────────────────────────────────────────────────── */}
            <section aria-labelledby="diag-journal-title" className="card overflow-hidden">
                <div className="px-4 py-3 flex items-baseline gap-2 border-b border-line">
                    <h2 id="diag-journal-title" className="text-sm font-semibold text-ink">{t('labline.journal')}</h2>
                    <span className="text-sm text-muted tabular-nums">{filtered.length}</span>
                </div>
                {filtered.length === 0 ? (
                    <EmptyState icon={<Activity className="w-12 h-12" />} title={t('diag.noStudies')} hint={t('diag.noStudiesHint')} />
                ) : (
                    <div className="overflow-x-auto">
                        {/* TELEFONDA — KARTALAR (2026-12-16): jadval 687px edi */}
                        {isPhone ? (
                        <ul className="divide-y divide-line">
                            {rows.map(s => (
                                <li key={s.id} onClick={() => openStudy(s)} className="px-4 py-3 active:bg-elevated/60">
                                    <div className="flex items-baseline gap-2">
                                        <p className="min-w-0 flex-1 font-semibold text-ink truncate">{s.patientName}</p>
                                        {showMoney && <span className="shrink-0 text-sm tabular-nums text-ink">{formatNumber(s.price || 0)}</span>}
                                    </div>
                                    <p className="mt-0.5 text-[13px] text-ink">
                                        <span className="text-muted">{MODALITY_LABELS[s.modality] || s.modality} · </span>{s.name}
                                    </p>
                                    {s.conclusion && <p className="text-xs text-muted line-clamp-1">{s.conclusion}</p>}
                                    <div className="mt-1.5 flex items-center gap-2">
                                        <span className="text-xs text-faint tabular-nums">{fmtDate(s.orderedAt)}</span>
                                        {statusBits(s)}
                                    </div>
                                </li>
                            ))}
                        </ul>
                        ) : (
                        <table className="w-full text-sm">

                            <thead>
                                <tr className="text-left text-xs text-muted border-b border-line">
                                    <th className="px-4 py-2 font-medium">{t('common.patient')}</th>
                                    <th className="px-3 py-2 font-medium">{t('diag.studyName')}</th>
                                    <th className="px-3 py-2 font-medium whitespace-nowrap">{t('ui.sana')}</th>
                                    <th className="px-3 py-2 font-medium">{t('lab.status')}</th>
                                    {showMoney && <th className="px-3 py-2 font-medium text-right whitespace-nowrap">{t('ui.summa')}</th>}
                                    <th className="px-4 py-2"><span className="sr-only">{t('diagnostics.xulosa')}</span></th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {rows.map(s => {
                                    return (
                                        <tr key={s.id} onClick={() => openStudy(s)} className="cursor-pointer hover:bg-elevated/60 transition-colors">
                                            <td className="px-4 py-2.5 align-top">
                                                <p className="font-medium text-ink truncate max-w-[220px]">{s.patientName}</p>
                                            </td>
                                            <td className="px-3 py-2.5 align-top">
                                                <p className="text-ink">
                                                    <span className="text-muted">{MODALITY_LABELS[s.modality] || s.modality} · </span>{s.name}
                                                </p>
                                                {s.conclusion && <p className="text-xs text-muted line-clamp-1 max-w-[420px]">{s.conclusion}</p>}
                                            </td>
                                            <td className="px-3 py-2.5 align-top text-muted tabular-nums whitespace-nowrap">{fmtDate(s.orderedAt)}</td>
                                            <td className="px-3 py-2.5 align-top">{statusBits(s)}</td>
                                            {showMoney && <td className="px-3 py-2.5 align-top text-right tabular-nums text-ink whitespace-nowrap">{formatNumber(s.price || 0)}</td>}
                                            <td className="px-4 py-2 align-top text-right">
                                                <button type="button" onClick={e => { e.stopPropagation(); openStudy(s); }}
                                                    className="h-8 px-3 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface hover:border-primary-400">
                                                    {t('diagnostics.xulosa')}
                                                </button>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                        )}
                        {filtered.length > rows.length && (
                            <div className="px-4 py-3 border-t border-line">
                                <button type="button" onClick={() => setShownCount(n => n + PAGE)}
                                    className="text-sm font-medium text-primary-700 dark:text-primary-300 hover:underline">
                                    {t('lab.showMore')} ({filtered.length - rows.length})
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </section>

            {showNew && (
                <StudyNewModal
                    services={diagServices}
                    departmentId={diagDept?.id || null}
                    currentUserName={currentUserName}
                    showMoney={showMoney}
                    onClose={() => setShowNew(false)}
                    onCreated={async () => { await reload(); setShowNew(false); }}
                />
            )}

            {editing && (
                <StudyModal
                    study={editing}
                    draft={draft}
                    setDraft={setDraft}
                    saving={saving}
                    uploading={uploading}
                    error={error}
                    canWrite={canWrite}
                    canDelete={canDelete}
                    canUpload={canUpload}
                    onClose={() => { setEditing(null); setError(''); }}
                    onSave={saveStudy}
                    onDelete={() => remove(editing.id)}
                    onPrint={printConclusion}
                    onUpload={uploadFile}
                />
            )}
        </div>
    );
};
