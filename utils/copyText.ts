/* NUSXA OLISH — mashina ID si va boshqa kodlar uchun.

   Klinikada «nusxa olish» tugmasi ✓ ko'rsatib, buferga hech narsa
   yozmagan: xaridor eski bufer mazmunini (boshqa dasturning ID sini)
   yuborgan va kalit «noto'g'ri» chiqqan (2026-12-03). Brauzer usullari
   oyna fokusi va xavfsiz kontekstga bog'liq, shuning uchun desktop
   oynada avval Electron ning o'z bufer modulidan foydalaniladi.

   Natija rost bo'lsagina ✓ ko'rsatilsin — aks holda foydalanuvchi
   kodni qo'lda belgilab oladi. */

type ElectronBridge = { copyText?: (text: string) => Promise<boolean> };

export async function copyText(text: string): Promise<boolean> {
    const bridge = (window as unknown as { electron?: ElectronBridge }).electron;
    if (bridge?.copyText) {
        try {
            if (await bridge.copyText(text)) return true;
        } catch { /* pastdagi usullar */ }
    }
    try {
        if (window.isSecureContext && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch { /* pastdagi usul */ }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
}
