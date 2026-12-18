/* QABULNI O'TGAN SANAGA OCHISH (2026-12-18, egasining ro'yxati 9-band:
   «pasientlarni avvalgi datalarga yozish funksiyasi»).

   Nimani isbotlaydi:
     1. O'tgan sanali qabul navbatsiz, «Yakunlangan» va `lateEnteredAt`
        bilan ochiladi; o'sha zahoti olingan to'lov O'SHA kunga yoziladi.
     2. Odatdagi (bugungi) qabul to'lovi — bugun.
     3. Shifokor o'tgan sanaga yoza olmaydi (403).
     4. Registrator: 31 kundan eskiga va kassasi yopilgan kunga — yo'q;
        rahbar — ha.
     5. Noto'g'ri sana — 400; takror qabul xabari sanani aytadi.

   Ishga tushirish: cd backend && npm run test:api */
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
const phone = () => `+99897${String(1000000 + (seq++) + (Date.now() % 100000)).slice(-7)}`;

async function login(username: string) {
    return (await call('POST', '/auth/login', { username, password: 'testpass123' })).data?.token as string | undefined;
}

async function main() {
    const token = await login('admin');
    ok('ega kirdi', !!token);
    if (!token) return finish();

    const deps = (await call('GET', '/departments', undefined, token)).data || [];
    const dep = deps.find((d: any) => d.isActive && d.type === 'CLINICAL') || deps[0];
    const svc = (await call('POST', '/services', { name: `Kech qabul xizmati ${tag}`, price: 70000, duration: 15, departmentId: dep?.id }, token)).data;
    const mkPatient = async (n: string) => (await call('POST', '/patients',
        { firstName: 'Kech', lastName: `${n}${tag}`, gender: 'Female', phone: phone(), force: true }, token)).data;
    ok("bo'lim va xizmat bor", !!dep?.id && !!svc?.id);
    if (!dep?.id || !svc?.id) return finish();

    console.log("\n═══ 1. O'TGAN SANAGA QABUL VA SHU ZAHOTI TO'LOV ═══");
    const p1 = await mkPatient('Uchkun');
    const past = day(-3);
    const v = await call('POST', '/visits', { patientId: p1.id, departmentId: dep.id, date: past, status: 'Waiting' }, token);
    ok("qabul o'tgan sanaga ochildi", v.status === 200 && v.data?.date === past, `status ${v.status}: ${JSON.stringify(v.data).slice(0, 140)}`);
    ok('navbat raqami yo\'q', v.data?.queueNumber == null, String(v.data?.queueNumber));
    ok("holat — «Completed» (o'tgan kunda kutayotgan bemor bo'lmaydi)", v.data?.status === 'Completed', v.data?.status);
    ok('lateEnteredAt — bugun yozildi', !!v.data?.lateEnteredAt);
    ok("checkInTime o'sha kunga", String(v.data?.checkInTime || '').slice(0, 10) === past, v.data?.checkInTime);
    if (!v.data?.id) return finish();

    const proc = await call('POST', `/visits/${v.data.id}/procedures`, { serviceId: svc.id }, token);
    ok("o'tgan sanali qabulga xizmat qo'shildi", proc.status === 200, `status ${proc.status}: ${JSON.stringify(proc.data).slice(0, 120)}`);
    const charges = (await call('GET', `/visits/${v.data.id}/charges`, undefined, token)).data?.charges || [];
    const unpaid = charges.filter((c: any) => c.status === 'Unpaid');
    ok("to'lanmagan qator bor", unpaid.length === 1, `${unpaid.length} ta`);
    const pay = await call('POST', '/payments', { chargeIds: unpaid.map((c: any) => c.id), amount: 70000, method: 'Cash' }, token);
    ok("to'lov o'tdi", pay.status === 200, `status ${pay.status}: ${JSON.stringify(pay.data).slice(0, 120)}`);
    ok("CHEK QABUL KUNIGA YOZILDI", pay.data?.transaction?.date === past, `chek sanasi ${pay.data?.transaction?.date}, kutilgan ${past}`);

    console.log("\n═══ 2. ODATDAGI QABUL TO'LOVI — BUGUN ═══");
    const p2 = await mkPatient('Bugun');
    const v2 = await call('POST', '/visits', { patientId: p2.id, departmentId: dep.id, status: 'Waiting' }, token);
    ok('bugungi qabul navbat bilan', v2.status === 200 && v2.data?.queueNumber > 0 && !v2.data?.lateEnteredAt);
    await call('POST', `/visits/${v2.data?.id}/procedures`, { serviceId: svc.id }, token);
    const c2 = ((await call('GET', `/visits/${v2.data?.id}/charges`, undefined, token)).data?.charges || []).filter((c: any) => c.status === 'Unpaid');
    const pay2 = await call('POST', '/payments', { chargeIds: c2.map((c: any) => c.id), amount: 70000, method: 'Cash' }, token);
    ok('chek bugunga', pay2.data?.transaction?.date === day(0), `${pay2.data?.transaction?.date}`);

    console.log("\n═══ 3. SHIFOKOR O'TGAN SANAGA YOZA OLMAYDI ═══");
    const docUser = `latedoc${tag}`;
    await call('POST', '/doctors', { firstName: 'Kech', lastName: `Doktor${tag}`, specialty: 'Terapevt', phone: phone(), status: 'Active',
        username: docUser, password: 'testpass123', departmentId: dep.id }, token);
    const docToken = await login(docUser);
    ok('shifokor kirdi', !!docToken);
    const byDoc = await call('POST', '/visits', { patientId: p2.id, departmentId: dep.id, date: day(-1), force: true }, docToken);
    ok("shifokorga 403", byDoc.status === 403 && byDoc.data?.code === 'LATE_ENTRY_FORBIDDEN', `status ${byDoc.status}: ${JSON.stringify(byDoc.data)}`);

    console.log("\n═══ 4. REGISTRATOR: CHEGARA VA YOPILGAN KASSA ═══");
    const recUser = `laterec${tag}`;
    await call('POST', '/receptionists', { firstName: 'Kech', lastName: `Reg${tag}`, phone: phone(), username: recUser, password: 'testpass123' }, token);
    const recToken = await login(recUser);
    ok('registrator kirdi', !!recToken);
    const p3 = await mkPatient('Registr');
    const old = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: day(-40) }, recToken);
    ok('registratorga 40 kun oldin — 400', old.status === 400 && old.data?.code === 'LATE_ENTRY_TOO_OLD', `status ${old.status}: ${JSON.stringify(old.data)}`);
    const oldOwner = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: day(-40) }, token);
    ok('rahbarga 40 kun oldin — mumkin', oldOwner.status === 200, `status ${oldOwner.status}: ${JSON.stringify(oldOwner.data).slice(0, 120)}`);

    const closedDay = day(-6);
    const close = await call('POST', '/cash-register/close', { date: closedDay, countedCash: 0 }, token);
    ok(`${closedDay} kassasi yopildi`, close.status === 200, `status ${close.status}: ${JSON.stringify(close.data).slice(0, 120)}`);
    const intoClosed = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: closedDay }, recToken);
    ok('registratorga yopilgan kun — 409', intoClosed.status === 409 && intoClosed.data?.code === 'LATE_ENTRY_DAY_CLOSED',
        `status ${intoClosed.status}: ${JSON.stringify(intoClosed.data)}`);
    const recOk = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: day(-5) }, recToken);
    ok("registratorga yopilmagan o'tgan kun — mumkin", recOk.status === 200 && recOk.data?.status === 'Completed',
        `status ${recOk.status}: ${JSON.stringify(recOk.data).slice(0, 120)}`);

    console.log("\n═══ 5. NOTO'G'RI SANA VA TAKROR XABARI ═══");
    const bad = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: '2026-13-45' }, token);
    ok("noto'g'ri sana — 400", bad.status === 400, `status ${bad.status}`);
    const tomorrow = day(1);
    await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: tomorrow, status: 'Waiting' }, token);
    const dup = await call('POST', '/visits', { patientId: p3.id, departmentId: dep.id, date: tomorrow, status: 'Waiting' }, token);
    ok("takror xabari «bugun» demaydi, sanani aytadi", dup.status === 409 && String(dup.data?.error || '').includes(tomorrow),
        `status ${dup.status}: ${dup.data?.error}`);

    console.log("\n═══ 6. TAKROR KECH QABUL VA KEYINGI YOPILGAN KUN ═══");
    const again = await call('POST', '/visits', { patientId: p1.id, departmentId: dep.id, date: past }, token);
    ok("o'sha kunga ikkinchi marta — 409 (yakunlangani ham sanaladi)", again.status === 409 && again.data?.visitId === v.data.id,
        `status ${again.status}: ${JSON.stringify(again.data).slice(0, 120)}`);

    /* 8 kun oldingi qabul; 6 kun oldingi kun kassasi yopilgan (4-bo'lim).
       Chek 8 kun oldinga yozilsa, hech bir smenaning hisobiga tushmasdi. */
    const p4 = await mkPatient('Yopiq');
    const v4 = await call('POST', '/visits', { patientId: p4.id, departmentId: dep.id, date: day(-8) }, token);
    ok('rahbar 8 kun oldinga qabul ochdi', v4.status === 200, `status ${v4.status}`);
    await call('POST', `/visits/${v4.data?.id}/procedures`, { serviceId: svc.id }, token);
    const c4 = ((await call('GET', `/visits/${v4.data?.id}/charges`, undefined, token)).data?.charges || []).filter((c: any) => c.status === 'Unpaid');
    const pay4 = await call('POST', '/payments', { chargeIds: c4.map((c: any) => c.id), amount: 70000, method: 'Cash' }, token);
    ok("keyinroq kassasi yopilgan kun bor — chek BUGUNGA", pay4.status === 200 && pay4.data?.transaction?.date === day(0),
        `status ${pay4.status}, sana ${pay4.data?.transaction?.date}`);
    finish();
}

function finish() {
    console.log(`\n  Natija: ${pass} o'tdi, ${fail} yiqildi\n`);
    if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
