import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLanguage, fill } from '../context/LanguageContext';
import { useMedia, PHONE_MEDIA } from '../hooks/useMedia';

/* TELEFONDA YIG'IQ BLOK (2026-12-16).

   «Bugun» pastidagi ikkinchi darajali bloklar («Qayta ko'rik», «Shikoyat»)
   telefonda har biri bir ekrancha joy olardi va sahifa 4–5 ekranga
   cho'zilardi. Telefonda ular sukut bo'yicha YIG'IQ: faqat sarlavha va
   soni, yonida «Ko'rsatish (N)». Kompyuterda o'zgarish yo'q — doim ochiq. */
export function usePhoneFold() {
    const isPhone = useMedia(PHONE_MEDIA);
    const [open, setOpen] = useState(false);
    return { folded: isPhone && !open, isPhone, open, toggle: () => setOpen(o => !o) };
}

export const FoldButton: React.FC<{ open: boolean; count: number; onToggle: () => void; controls?: string }> = ({ open, count, onToggle, controls }) => {
    const { t } = useLanguage();
    return (
        <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls}
            className="shrink-0 inline-flex items-center gap-1 h-9 px-3 rounded-lg text-[13px] font-semibold text-primary-700 dark:text-primary-300 hover:bg-elevated">
            {open ? t('pay.queue.hide') : fill(t('pay.queue.showN'), count)}
            <ChevronDown aria-hidden="true" className={`w-4 h-4 transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
    );
};
