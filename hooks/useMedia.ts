import { useEffect, useState } from 'react';

/* CSS media so'rovi hozir mos keladimi — ekran o'lchami o'zgarsa yangilanadi.

   `hidden md:block` bilan ikkala ko'rinishni birdan chizish o'rniga shu
   ishlatiladi: telefon kartalari va jadval ikkalasi DOMda tursa, ro'yxat
   ikki barobar og'irlashadi va har bir matn sahifada ikki marta topiladi. */
export function useMedia(query: string): boolean {
    const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
    const [match, setMatch] = useState(get);
    useEffect(() => {
        if (typeof window.matchMedia !== 'function') return;
        const mq = window.matchMedia(query);
        const on = () => setMatch(mq.matches);
        on();
        mq.addEventListener?.('change', on);
        return () => mq.removeEventListener?.('change', on);
    }, [query]);
    return match;
}

/** Telefon: Tailwind `md` (768px) dan tor ekran */
export const PHONE_MEDIA = '(max-width: 767px)';
