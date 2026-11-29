/* ADMIN PAROLINI TIKLASH (2026-11-28) — adminRecovery.ts.

   ASOSIY SAVOLLAR:
     1. Klinika kompyuterida kompyuter kodi va admin logini ko'rinadi.
     2. Tunnel (internet) orqali — 403: kod ham, tiklash ham yopiq.
     3. Noto'g'ri kalit, qisqa parol, standart parol — rad.
     4. To'g'ri kalit — parol almashadi, yangi parol bilan kirish ishlaydi,
        eski parol esa yo'q.
   Oxirida parol testpass123 ga qaytariladi — keyingi to'plamlar shu bilan kiradi.

   Ishga tushirish: cd backend && T_ONLY=recovery npm run test:api
*/
import { generateRecoveryKey } from '../../licenseService';

const BASE = process.env.T_BASE || 'http://localhost:3079';
const ORIGINAL = 'testpass123';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = '') => {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

async function call(method: string, path: string, body?: any, headers: Record<string, string> = {}) {
    const r = await fetch(BASE + '/api' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
    return { status: r.status, data };
}
const login = (password: string) => call('POST', '/auth/login', { username: 'admin', password });

async function main() {
    console.log('\n═══ 1. KOMPYUTER KODI ══════════════════════════════════');
    const info = await call('GET', '/auth/recovery-info');
    const machineId = String(info.data?.machineId || '');
    ok('shu kompyuterda — kod va login', info.status === 200 && /^HWID-/.test(machineId) && info.data?.username === 'admin',
        `${info.status} ${JSON.stringify(info.data)}`);
    const viaTunnel = await call('GET', '/auth/recovery-info', undefined, { 'CF-Connecting-IP': '203.0.113.9' });
    ok('tunnel orqali — 403, kod berilmaydi', viaTunnel.status === 403 && !viaTunnel.data?.machineId, `${viaTunnel.status}`);
    if (!machineId) return finish();
    const key = generateRecoveryKey(machineId);

    console.log('\n═══ 2. RAD ETILADIGANLAR ═══════════════════════════════');
    let r = await call('POST', '/auth/admin-recover', { recoveryKey: key, newPassword: 'Yangi2026!' }, { 'CF-Connecting-IP': '203.0.113.9' });
    ok("to'g'ri kalit ham tunnel orqali — 403", r.status === 403, `${r.status}`);
    r = await call('POST', '/auth/admin-recover', { recoveryKey: 'A'.repeat(20), newPassword: 'Yangi2026!' });
    ok("noto'g'ri kalit — 403", r.status === 403 && /kalit/i.test(r.data?.error || ''), `${r.status} ${r.data?.error}`);
    r = await call('POST', '/auth/admin-recover', { recoveryKey: key, newPassword: 'qisqa' });
    ok('qisqa parol — 400', r.status === 400, `${r.status}`);
    r = await call('POST', '/auth/admin-recover', { recoveryKey: key, newPassword: 'ADMIN' });
    ok("standart parol — 400", r.status === 400, `${r.status}`);
    ok("eski parol hali ishlaydi (hech narsa o'zgarmadi)", (await login(ORIGINAL)).status === 200);

    console.log('\n═══ 3. TIKLASH ═════════════════════════════════════════');
    try {
        /* Kalit kichik harf va bo'shliq bilan yozilsa ham qabul qilinadi */
        r = await call('POST', '/auth/admin-recover', { recoveryKey: ` ${key.slice(0, 10).toLowerCase()} ${key.slice(10)} `, newPassword: 'Yangi2026!' });
        ok('tiklandi — 200, login qaytdi', r.status === 200 && r.data?.username === 'admin', `${r.status} ${JSON.stringify(r.data)}`);
        ok('yangi parol bilan kirish', (await login('Yangi2026!')).status === 200);
        ok('eski parol endi ishlamaydi', (await login(ORIGINAL)).status === 401);
    } finally {
        const back = await call('POST', '/auth/admin-recover', { recoveryKey: key, newPassword: ORIGINAL });
        ok('parol qaytarildi', back.status === 200 && (await login(ORIGINAL)).status === 200, `${back.status}`);
    }
    finish();
}

function finish() {
    console.log(`\n  Natija: ${pass} o'tdi, ${fail} yiqildi\n`);
    if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
