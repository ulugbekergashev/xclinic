/* TISH RAQAMLARI (FDI) — stomatologiya xizmatida narx tishlar soniga
   ko'payadi (2026-12-16). Server ham, ekran ham shu qoidadan foydalanadi.

   Doimiy tishlar: 11–18, 21–28, 31–38, 41–48.
   Sut tishlari:   51–55, 61–65, 71–75, 81–85. */

export const isToothNumber = (n: number): boolean => {
    if (!Number.isInteger(n)) return false;
    const q = Math.floor(n / 10), u = n % 10;
    if (q >= 1 && q <= 4) return u >= 1 && u <= 8;
    if (q >= 5 && q <= 8) return u >= 1 && u <= 5;
    return false;
};

/**
 * So'rovdagi tishlar ro'yxati → tartiblangan, takrorsiz raqamlar.
 * Berilmagan / bo'sh — `[]` (oddiy xizmat). Yaroqsiz qiymat — `null`.
 */
export function parseTeeth(v: unknown): number[] | null {
    if (v == null || v === '') return [];
    if (!Array.isArray(v) || v.length > 52) return null;
    const out = new Set<number>();
    for (const x of v) {
        const n = Number(x);
        if (!isToothNumber(n)) return null;
        out.add(n);
    }
    return [...out].sort((a, b) => a - b);
}

/** Xarita qatorlari (bemorga qarab): yuqori jag' 18→11 | 21→28, pastki 48→41 | 31→38 */
export const ADULT_TEETH_ROWS: number[][] = [
    [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
    [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
];
export const CHILD_TEETH_ROWS: number[][] = [
    [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
    [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
];

/** Stomatologiya bo'limimi — nomidan (bo'lim turi CLINICAL, alohida belgi yo'q) */
export const isDentalDepartment = (name?: string | null): boolean =>
    /stomat|стомат|dent/i.test(String(name || ''));
