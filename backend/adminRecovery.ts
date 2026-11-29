/* ─────────────────────────────────────────────────────────────────────────────
   ADMIN PAROLINI TIKLASH (2026-11-28, dentalocal'dagi oqim).

   MUAMMO. Admin parolini unutsa, dasturga umuman kirib bo'lmasdi: kirish
   oynasida tiklash yo'li yo'q edi, parolni almashtirish esa faqat kirgandan
   keyin ishlaydi. Klinika to'xtab qolardi.

   OQIM:
     1. Kirish oynasida «Parolni unutdingizmi?» → kompyuter kodi (Machine ID)
        ko'rinadi, nusxalash tugmasi bilan.
     2. Klinika kodni sotuvchiga yuboradi.
     3. Sotuvchi kalit sahifasida (`key-page/`) «Parolni tiklash» kalitini
        oladi va qaytaradi.
     4. Klinika kalitni va yangi parolni kiritadi.

   HIMOYA:
     · Kalit `SHA256(machineId + RECOVERY_SALT)` (`licenseService.ts`) — faqat
       SHU kompyuterda ishlaydi va aktivatsiya kalitidan boshqa tuzdan olinadi:
       klinikada doim turadigan aktivatsiya kaliti parolni tiklay olmaydi.
     · Ikkala marshrut FAQAT klinika kompyuterining o'zidan (loopback) ishlaydi.
       Tarmoqdagi boshqa kompyuter va tunnel (internet) — 403. Sabab:
       to'liq Machine ID kalitning yarmi (`license/status` uni faollashgan
       nusxada yashiradi, audit 2026-09-17), tiklash esa butun klinikani
       ochadi. Tunnel so'rovi ham loopback'dan keladi, lekin Cloudflare
       qo'shadigan `CF-Connecting-IP` bilan — shu bo'yicha ajratiladi.
     · Noto'g'ri kalit — 15 daqiqada 5 marta, keyin blok.
     · Parol almashgach eski sessiyalar o'zi bekor bo'ladi (`pv` muhri).
   ───────────────────────────────────────────────────────────────────────────── */

import type express from 'express';
import bcrypt from 'bcryptjs';
import { getMachineId } from './hwid';
import { verifyRecoveryKey } from './licenseService';

type Deps = {
    prisma: any;
    /** Parol tiklangach shu login bo'yicha kirish bloklarini tozalash */
    onReset?: (username: string) => void;
};

const MIN_PASSWORD = 8;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;
/* Standart parolni tiklash orqali qayta qo'yib bo'lmaydi (change-password bilan bir xil qoida) */
const DEFAULT_ADMIN_PASSWORD = 'admin';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Klinika kompyuterining o'zidanmi: loopback va tunnel sarlavhasisiz */
export function isLocalMachineRequest(req: { socket?: any; headers?: any }): boolean {
    const raw = String(req.socket?.remoteAddress || '');
    if (!LOOPBACK.has(raw)) return false;
    return !req.headers?.['cf-connecting-ip'];
}

let fails = { count: 0, resetAt: 0 };
const blockedMinutes = (now: number) =>
    fails.count >= MAX_FAILS && now < fails.resetAt ? Math.ceil((fails.resetAt - now) / 60000) : 0;
const noteFail = (now: number) => {
    fails = now > fails.resetAt ? { count: 1, resetAt: now + WINDOW_MS } : { ...fails, count: fails.count + 1 };
};

const ONLY_HERE = "Parolni tiklash faqat dastur o'rnatilgan kompyuterning o'zida ishlaydi";

export function registerAdminRecoveryRoutes(app: express.Express, deps: Deps) {
    const { prisma, onReset } = deps;

    /* Kompyuter kodi va admin logini — tiklash oynasi uchun */
    app.get('/api/auth/recovery-info', async (req, res) => {
        if (!isLocalMachineRequest(req)) return res.status(403).json({ error: ONLY_HERE });
        try {
            const clinic = await prisma.clinic.findFirst({ select: { username: true } });
            res.json({ machineId: getMachineId(), username: clinic?.username || null });
        } catch (e: any) {
            console.error('[recovery-info]', e?.message);
            res.status(500).json({ error: "Ma'lumotni o'qib bo'lmadi" });
        }
    });

    app.post('/api/auth/admin-recover', async (req, res) => {
        if (!isLocalMachineRequest(req)) return res.status(403).json({ error: ONLY_HERE });
        const now = Date.now();
        const wait = blockedMinutes(now);
        if (wait) {
            return res.status(429).json({ error: `Juda ko'p noto'g'ri urinish. ${wait} daqiqadan so'ng qayta urinib ko'ring.` });
        }
        try {
            const key = String(req.body?.recoveryKey || '').replace(/\s+/g, '');
            const next = String(req.body?.newPassword || '').trim();
            if (!key || !next) return res.status(400).json({ error: 'Tiklash kaliti va yangi parolni kiriting' });
            if (next.length < MIN_PASSWORD) {
                return res.status(400).json({ error: `Yangi parol kamida ${MIN_PASSWORD} belgidan iborat bo'lsin` });
            }
            if (next.toLowerCase() === DEFAULT_ADMIN_PASSWORD) {
                return res.status(400).json({ error: "Standart parolni qayta qo'yib bo'lmaydi" });
            }
            if (!verifyRecoveryKey(key)) {
                noteFail(now);
                return res.status(403).json({ error: "Tiklash kaliti noto'g'ri yoki bu kompyuter uchun emas" });
            }
            const clinic = await prisma.clinic.findFirst({ select: { id: true, username: true } });
            if (!clinic) return res.status(404).json({ error: 'Klinika topilmadi — avval sozlashni yakunlang' });

            await prisma.clinic.update({
                where: { id: clinic.id },
                data: { password: await bcrypt.hash(next, 10) },
            });
            fails = { count: 0, resetAt: 0 };
            onReset?.(String(clinic.username || ''));
            console.log(`🔑 "${clinic.username}" paroli tiklash kaliti bilan almashtirildi`);
            res.json({ success: true, username: clinic.username });
        } catch (e: any) {
            console.error('[admin-recover]', e?.message);
            res.status(500).json({ error: "Parolni tiklab bo'lmadi" });
        }
    });
}
