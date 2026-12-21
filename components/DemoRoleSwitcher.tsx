import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronsUpDown, ClipboardList, Crown, FlaskConical, HeartPulse, Stethoscope } from 'lucide-react';
import { UserRole } from '../types';
import type { TranslationKey } from '../i18n/translations';
import { useLanguage } from '../context/LanguageContext';

/* NAMOYISHDA ROLNI ALMASHTIRISH — faqat demo nusxada (`IS_DEMO_BUILD`).

   Kompyuterda yuqori qatordagi oddiy ro'yxat. Telefonda u umuman yo'q edi:
   yuqori qator `lg:flex`, ya'ni 1024px dan tor ekranda chizilmaydi va
   havolani telefonda ochgan odam faqat egani ko'rardi (2026-12-21). Endi
   telefonda sahifa nomi yonida tugma turadi va pastdan ro'yxat ochiladi. */

export interface DemoRoleProfile {
    role: UserRole;
    labelKey: TranslationKey;
    hintKey: TranslationKey;
    icon: React.ElementType;
    /** Berilmasa — rol nomining o'zi ishlatiladi */
    name?: string;
    /** Demo ma'lumotidagi shifokor bilan mos bo'lishi SHART: navbat shu
        bo'yicha filtrlanadi, mos kelmasa ekran bo'sh chiqadi. */
    doctorId?: string;
}

export const DEMO_ROLES: DemoRoleProfile[] = [
    { role: UserRole.CLINIC_ADMIN, labelKey: 'demorole.owner', hintKey: 'demorole.ownerHint', icon: Crown, name: 'Demo Admin' },
    { role: UserRole.DOCTOR, labelKey: 'ui.shifokor_2', hintKey: 'demorole.doctorHint', icon: Stethoscope, name: 'Dr. Kamola Ahmedova', doctorId: 'demo-doctor-1' },
    { role: UserRole.RECEPTIONIST, labelKey: 'ui.registrator', hintKey: 'demorole.receptionHint', icon: ClipboardList },
    { role: UserRole.LAB_TECHNICIAN, labelKey: 'ui.laborant', hintKey: 'demorole.labHint', icon: FlaskConical },
    { role: UserRole.NURSE, labelKey: 'ui.hamshira', hintKey: 'demorole.nurseHint', icon: HeartPulse },
];

interface Props {
    value: UserRole;
    onChange: (profile: DemoRoleProfile) => void;
}

/** Kompyuter: yuqori qatordagi ro'yxat */
export const DemoRoleSelect: React.FC<Props> = ({ value, onChange }) => {
    const { t } = useLanguage();
    return (
        <select
            aria-label="Demo: rol"
            value={value}
            onChange={(e) => {
                const next = DEMO_ROLES.find(r => r.role === e.target.value);
                if (next) onChange(next);
            }}
            className="h-10 px-3 text-xs font-semibold rounded-xl border border-line bg-surface text-muted"
        >
            {DEMO_ROLES.map(r => <option key={r.role} value={r.role}>{t(r.labelKey)}</option>)}
        </select>
    );
};

/** Telefon: sahifa nomi yonidagi tugma + pastdan chiqadigan ro'yxat */
export const DemoRoleButton: React.FC<Props> = ({ value, onChange }) => {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const current = DEMO_ROLES.find(r => r.role === value) ?? DEMO_ROLES[0];
    const Icon = current.icon;

    const close = () => {
        setOpen(false);
        buttonRef.current?.focus({ preventScroll: true });
    };

    return (
        <>
            <button
                ref={buttonRef}
                type="button"
                onClick={() => setOpen(true)}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-label={`${t('demorole.title')} ${t(current.labelKey)}`}
                className="shrink-0 flex items-center gap-1.5 h-10 pl-1.5 pr-2.5 rounded-full border border-line bg-surface text-ink shadow-sm active:bg-elevated transition-colors"
            >
                <span className="w-7 h-7 rounded-full grid place-items-center bg-primary-500/12 text-primary-700 dark:text-primary-300">
                    <Icon className="w-4 h-4" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="text-[13px] font-semibold max-[339px]:hidden">{t(current.labelKey)}</span>
                <ChevronsUpDown className="w-3.5 h-3.5 text-faint" aria-hidden="true" />
            </button>
            {open && (
                <DemoRoleSheet
                    value={current.role}
                    onClose={close}
                    onPick={(profile) => {
                        close();
                        if (profile.role !== value) onChange(profile);
                    }}
                />
            )}
        </>
    );
};

const DemoRoleSheet: React.FC<{
    value: UserRole;
    onClose: () => void;
    onPick: (profile: DemoRoleProfile) => void;
}> = ({ value, onClose, onPick }) => {
    const { t } = useLanguage();
    const selectedRef = useRef<HTMLButtonElement>(null);

    useEffect(() => { selectedRef.current?.focus({ preventScroll: true }); }, []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    /* `body` ga chiqariladi: yuqori qatorda `backdrop-blur` bor va u ichidagi
       `fixed` elementni ekranga emas, o'sha 56px qatorga bog'lab qo'yadi. */
    return createPortal(
        <div className="lg:hidden fixed inset-0 z-[60] flex items-end justify-center">
            <div className="absolute inset-0 bg-black/50 backdrop-blur-sm touch-none backdrop-in" onClick={onClose} />
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('demorole.title')}
                className="sheet-in relative w-full max-w-lg max-h-[85dvh] overflow-y-auto overscroll-contain rounded-t-3xl bg-surface text-ink shadow-2xl px-3 pt-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]"
            >
                <div className="mx-auto h-1 w-10 rounded-full bg-line" aria-hidden="true" />
                <div className="px-3 pt-4 pb-3">
                    <h3 className="text-lg font-bold tracking-tight">{t('demorole.title')}</h3>
                    <p className="mt-0.5 text-[13px] text-muted">{t('demorole.sub')}</p>
                </div>
                <ul className="space-y-1">
                    {DEMO_ROLES.map((r) => {
                        const active = r.role === value;
                        return (
                            <li key={r.role}>
                                <button
                                    ref={active ? selectedRef : undefined}
                                    type="button"
                                    aria-current={active || undefined}
                                    onClick={() => onPick(r)}
                                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50 ${active
                                        ? 'bg-primary-500/10'
                                        : 'active:bg-elevated hover:bg-elevated'}`}
                                >
                                    <span className={`w-11 h-11 shrink-0 rounded-xl grid place-items-center ${active
                                        ? 'bg-primary-600 text-white'
                                        : 'bg-elevated text-muted'}`}>
                                        <r.icon className="w-5 h-5" strokeWidth={1.9} aria-hidden="true" />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className={`block text-[15px] font-semibold ${active ? 'text-primary-700 dark:text-primary-300' : 'text-ink'}`}>
                                            {t(r.labelKey)}
                                        </span>
                                        <span className="block text-[12.5px] leading-snug text-muted">{t(r.hintKey)}</span>
                                    </span>
                                    {active && <Check className="w-5 h-5 shrink-0 text-primary-600 dark:text-primary-300" strokeWidth={2.4} aria-hidden="true" />}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>,
        document.body,
    );
};
