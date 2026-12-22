/* «DAVOMI» — OLDIN PULI YOZILGAN ISHNING KEYINGI BOSQICHI (klinika, 2026-12-22).

   «O'tgan safar tishga razmer olganmiz, kompyuterga kiritganmiz… bu kelishiga
   o'sha narsani bossak, yana ustiga summa qo'shib beryapti».

   Nimani isbotlaydi:
     1. Davomi qabulga yoziladi, narxi 0, kassaga qator TUSHMAYDI.
     2. Faqat o'sha bemorning, o'sha xizmatining, boshqa qabuldagi, puli
        yozilgan ishiga — aks holda istalgan xizmat tekin bo'lib qolardi.
     3. Kalendar yozuvi davomi belgisini saqlaydi; xizmat o'zgarsa — yechiladi.

   Ishga tushirish: cd backend && T_ONLY=continuation npm run test:api */
const BASE = process.env.T_BASE || 'http://localhost:3079';

let pass = 0, fail = 0;
const ok = (name: string, cond: boolean, extra = '') => {
    if (cond) { pass++; console.log(`  ✅ ${name}`); }
    else { fail++; console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`); }
};

async function call(method: string, path: string, body?: any, token?: string) {
    const r = await fetch(BASE + '/api' + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text.slice(0, 200) }; }
    return { status: r.status, data };
}

const day = (offset = 0) => new Date(Date.now() + 5 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);
const tag = String(Date.now()).slice(-7);
let seq = 0;
const phone = () => `+99893${String(1000000 + (seq++) + (Date.now() % 100000)).slice(-7)}`;

async function main() {
    const token = process.argv[2] || (await call('POST', '/auth/login', { username: 'admin', password: 'testpass123' })).data?.token;
    ok('ega kirdi', !!token);
    if (!token) return finish();
    const api = (m: string, p: string, b?: any) => call(m, p, b, token);

    const deps = (await api('GET', '/departments')).data || [];
    const dep = deps.find((d: any) => d.isActive && d.type === 'CLINICAL') || deps[0];
    const crown = (await api('POST', '/services', { name: `Koronka ${tag}`, price: 1200000, duration: 30, departmentId: dep?.id })).data;
    const other = (await api('POST', '/services', { name: `Plomba ${tag}`, price: 300000, duration: 30, departmentId: dep?.id })).data;
    const mkPatient = async (n: string) => (await api('POST', '/patients',
        { firstName: 'Davomi', lastName: `${n}${tag}`, gender: 'Male', phone: phone(), force: true })).data;
    const p = await mkPatient('Viktor');
    const q = await mkPatient('Boshqa');
    ok("bo'lim, xizmatlar, bemorlar bor", !!dep?.id && !!crown?.id && !!other?.id && !!p?.id && !!q?.id);
    if (!dep?.id || !crown?.id || !other?.id || !p?.id || !q?.id) return finish();

    /* To'liq ism bilan qidiruv — «Kasonkin Viktor» (2026-12-22) */
    const byFull = (await api('GET', `/patients/search?q=${encodeURIComponent(`${p.lastName} Davomi`)}`)).data || [];
    const byFull2 = (await api('GET', `/patients/search?q=${encodeURIComponent(`Davomi ${p.lastName}`)}`)).data || [];
    ok('qidiruv: «Familiya Ism» va «Ism Familiya» — ikkalasi topadi',
        byFull.some((x: any) => x.id === p.id) && byFull2.some((x: any) => x.id === p.id), `${byFull.length}/${byFull2.length}`);

    const unpaidOf = async (visitId: string) =>
        ((await api('GET', `/visits/${visitId}/charges`)).data?.charges || []).filter((c: any) => c.status !== 'Cancelled');

    console.log("\n═══ 1. O'TGAN SAFAR — O'LCHAM OLINDI, PULI YOZILDI ═══");
    const v1 = (await api('POST', '/visits', { patientId: p.id, departmentId: dep.id, date: day(-10), status: 'Waiting' })).data;
    const first = await api('POST', `/visits/${v1?.id}/procedures`, { serviceId: crown.id, teeth: [16] });
    ok('koronka 1 200 000 yozildi', first.status === 200 && first.data?.finalPrice === 1200000, `status ${first.status}: ${JSON.stringify(first.data).slice(0, 140)}`);
    if (!first.data?.id) return finish();

    console.log('\n═══ 2. BUGUN — SEMENTLASH, DAVOMI ═══');
    const v2 = (await api('POST', '/visits', { patientId: p.id, departmentId: dep.id, force: true })).data;
    ok('bugungi qabul ochildi', !!v2?.id, JSON.stringify(v2).slice(0, 120));
    const cont = await api('POST', `/visits/${v2?.id}/procedures`, { serviceId: crown.id, continuationOf: first.data.id });
    ok('davomi yozildi: narx 0', cont.status === 200 && cont.data?.finalPrice === 0, `status ${cont.status}: ${JSON.stringify(cont.data).slice(0, 160)}`);
    const d1 = day(-10).split('-');
    ok("nomida oldingi ish va sana: «Koronka … (tish 16) — davomi (dd.mm.yyyy)»",
        String(cont.data?.procedureName || '') === `Koronka ${tag} (tish 16) — davomi (${d1[2]}.${d1[1]}.${d1[0]})`, cont.data?.procedureName);
    ok('KASSAGA QATOR TUSHMADI', (await unpaidOf(v2.id)).length === 0, JSON.stringify(await unpaidOf(v2.id)).slice(0, 160));
    const full = (await api('GET', `/visits/${v2.id}`)).data;
    ok("qabul kartasida ish ko'rinadi", (full?.procedures || []).some((x: any) => x.id === cont.data?.id));

    console.log("\n═══ 3. NOTO'G'RI DAVOMI — RAD ═══");
    const noSvc = await api('POST', `/visits/${v2.id}/procedures`, { procedureName: 'Nimadir', continuationOf: first.data.id });
    ok('xizmatsiz — 400', noSvc.status === 400, `status ${noSvc.status}`);
    const wrongSvc = await api('POST', `/visits/${v2.id}/procedures`, { serviceId: other.id, continuationOf: first.data.id });
    ok('boshqa xizmat (plomba) — 400 BAD_CONTINUATION', wrongSvc.status === 400 && wrongSvc.data?.code === 'BAD_CONTINUATION', `status ${wrongSvc.status}`);
    const ofFree = await api('POST', `/visits/${v2.id}/procedures`, { serviceId: crown.id, continuationOf: cont.data?.id });
    ok('puli yozilmagan ishning davomi — 400', ofFree.status === 400, `status ${ofFree.status}`);
    const missing = await api('POST', `/visits/${v2.id}/procedures`, { serviceId: crown.id, continuationOf: 'yoq-id' });
    ok("yo'q ish — 404", missing.status === 404, `status ${missing.status}`);
    const sameVisit = await api('POST', `/visits/${v2.id}/procedures`, { serviceId: other.id });
    const ofSame = await api('POST', `/visits/${v2.id}/procedures`, { serviceId: other.id, continuationOf: sameVisit.data?.id });
    ok("shu qabuldagi ishning davomi — 400", sameVisit.status === 200 && ofSame.status === 400, `status ${sameVisit.status}/${ofSame.status}`);
    const vq = (await api('POST', '/visits', { patientId: q.id, departmentId: dep.id, force: true })).data;
    const otherPatient = await api('POST', `/visits/${vq?.id}/procedures`, { serviceId: crown.id, continuationOf: first.data.id });
    ok('boshqa bemorning ishi — 400', otherPatient.status === 400, `status ${otherPatient.status}`);
    const plain = await api('POST', `/visits/${vq?.id}/procedures`, { serviceId: crown.id });
    ok('davomisiz — avvalgidek narxi bilan', plain.status === 200 && plain.data?.finalPrice === 1200000, `status ${plain.status}`);

    console.log('\n═══ 4. KALENDAR YOZUVI ═══');
    const doctors = (await api('GET', '/doctors')).data || [];
    const doc = doctors.find((d: any) => d.status !== 'Inactive') || doctors[0];
    const appt = (date: string, extra: any) => api('POST', '/appointments', {
        patientId: p.id, patientName: `${p.lastName} ${p.firstName}`, doctorId: doc?.id, doctorName: doc?.lastName || 'Shifokor',
        date, time: '10:00', duration: 30, status: 'Pending', force: true, ...extra,
    });
    const badAppt = await appt(day(3), { serviceId: other.id, continuationOf: first.data.id });
    ok('yozuv: boshqa xizmatga davomi — 400', badAppt.status === 400 && badAppt.data?.code === 'BAD_CONTINUATION', `status ${badAppt.status}`);
    const a = await appt(day(2), { serviceId: crown.id, continuationOf: first.data.id });
    ok('yozuv davomi belgisi bilan saqlandi', a.status === 200 && a.data?.continuationOf === first.data.id, `status ${a.status}: ${JSON.stringify(a.data).slice(0, 160)}`);
    if (a.data?.id) {
        const moved = await api('PUT', `/appointments/${a.data.id}`, { time: '11:00', force: true });
        ok("vaqt o'zgardi — belgi qoldi", moved.status === 200 && moved.data?.continuationOf === first.data.id, `status ${moved.status}: ${moved.data?.continuationOf}`);
        const svcChanged = await api('PUT', `/appointments/${a.data.id}`, { serviceId: other.id });
        ok("xizmat o'zgardi — belgi yechildi", svcChanged.status === 200 && svcChanged.data?.continuationOf == null, `status ${svcChanged.status}: ${svcChanged.data?.continuationOf}`);
        const badPut = await api('PUT', `/appointments/${a.data.id}`, { continuationOf: first.data.id });
        ok('plomba yozuviga koronka davomi — 400', badPut.status === 400, `status ${badPut.status}`);
        const back = await api('PUT', `/appointments/${a.data.id}`, { serviceId: crown.id, continuationOf: first.data.id });
        ok('qaytadan koronka + davomi', back.status === 200 && back.data?.continuationOf === first.data.id, `status ${back.status}`);
        const cleared = await api('PUT', `/appointments/${a.data.id}`, { continuationOf: null });
        ok('belgi qo\'lda yechildi', cleared.status === 200 && cleared.data?.continuationOf == null, `status ${cleared.status}`);
    }
    finish();
}

function finish() {
    console.log(`\n  Natija: ${pass} o'tdi, ${fail} yiqildi\n`);
    if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
