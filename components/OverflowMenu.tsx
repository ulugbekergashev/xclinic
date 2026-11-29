import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

/* ─────────────────────────────────────────────────────────────────────────────
   «⋯» MENYU — kam ishlatiladigan amallar uchun (2026-11-28).

   Bemorlar ro'yxatida har qatorda to'rtta nomsiz belgi turardi (biriktirish,
   ko'rish, tahrirlash, o'chirish) va 1366 kenglikda ular sig'may, jadval yon
   tomonga surilardi. Endi qator bosilsa karta ochiladi, qolgan amallar —
   matn bilan, shu menyuda.

   Menyu `position: fixed`: jadval o'ralgan qutida `overflow` bor va oddiy
   `absolute` menyu pastki qatorlarda qirqilib qolardi.
   ───────────────────────────────────────────────────────────────────────────── */

export interface OverflowItem {
    key: string;
    label: string;
    icon?: React.ComponentType<{ className?: string }>;
    danger?: boolean;
    onSelect: () => void;
}

interface Props {
    items: OverflowItem[];
    label: string;
    /** Tugma ko'rinishi: jadval qatori uchun kichik, sarlavha uchun 44px */
    size?: 'sm' | 'md';
    buttonClassName?: string;
}

const MENU_WIDTH = 224;

export const OverflowMenu: React.FC<Props> = ({ items, label, size = 'sm', buttonClassName }) => {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
    const btnRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    useLayoutEffect(() => {
        if (!open || !btnRef.current) return;
        const r = btnRef.current.getBoundingClientRect();
        const menuH = items.length * 40 + 12;
        const below = r.bottom + 6 + menuH <= window.innerHeight;
        setPos({
            top: below ? r.bottom + 6 : Math.max(8, r.top - 6 - menuH),
            left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)),
        });
    }, [open, items.length]);

    /* Fokus — menyu chizilgandan keyin (`pos` o'rnatilgach): birinchi
       ochilishda menyu hali DOM da bo'lmaydi */
    useEffect(() => {
        if (open && pos) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    }, [open, pos]);

    useEffect(() => {
        if (!open) return;
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (menuRef.current?.contains(target) || btnRef.current?.contains(target)) return;
            setOpen(false);
            setPos(null);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { setOpen(false); setPos(null); btnRef.current?.focus(); }
        };
        const hide = () => { setOpen(false); setPos(null); };
        document.addEventListener('mousedown', onDown);
        document.addEventListener('keydown', onKey);
        window.addEventListener('scroll', hide, true);
        window.addEventListener('resize', hide);
        return () => {
            document.removeEventListener('mousedown', onDown);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('scroll', hide, true);
            window.removeEventListener('resize', hide);
        };
    }, [open]);

    const close = (refocus: boolean) => {
        setOpen(false);
        setPos(null);
        if (refocus) btnRef.current?.focus();
    };

    /* Klaviatura: ↑/↓, Home/End — bandlar orasida; Tab — menyu yopiladi */
    const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
        const list = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') || []);
        const at = list.indexOf(document.activeElement as HTMLElement);
        const go = (i: number) => { e.preventDefault(); list[(i + list.length) % list.length]?.focus(); };
        if (e.key === 'ArrowDown') go(at + 1);
        else if (e.key === 'ArrowUp') go(at - 1);
        else if (e.key === 'Home') go(0);
        else if (e.key === 'End') go(list.length - 1);
        else if (e.key === 'Tab') close(false);
    };

    if (items.length === 0) return null;

    const btnSize = size === 'md' ? 'w-11 h-11' : 'w-9 h-9';

    return (
        <>
            <button ref={btnRef} type="button"
                onClick={(e) => { e.stopPropagation(); if (open) close(false); else setOpen(true); }}
                aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label}
                className={buttonClassName || `${btnSize} grid place-items-center rounded-xl text-muted hover:text-ink hover:bg-elevated`}>
                <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
            </button>
            {open && pos && (
                <div ref={menuRef} role="menu" aria-label={label}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={onMenuKey}
                    style={{ top: pos.top, left: pos.left, width: MENU_WIDTH }}
                    className="fixed z-50 p-1.5 rounded-2xl border border-line bg-surface shadow-xl">
                    {items.map(({ key, label: itemLabel, icon: Icon, danger, onSelect }) => (
                        <button key={key} type="button" role="menuitem"
                            tabIndex={-1}
                            onClick={() => { close(true); onSelect(); }}
                            className={`w-full flex items-center gap-2.5 px-3 h-10 rounded-xl text-sm font-medium text-left hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none ${danger
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-ink'}`}>
                            {Icon && <Icon className={`w-4 h-4 shrink-0 ${danger ? '' : 'text-muted'}`} />}
                            {itemLabel}
                        </button>
                    ))}
                </div>
            )}
        </>
    );
};
