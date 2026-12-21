/* TO'LOVNI TUZATISH (2026-11-28) — paymentCorrection.ts.

   ASOSIY SAVOLLAR:
     1. Qatorga bog'langan chekning USULI tuzatiladi (Naqd → Karta): qator
        to'langanligicha qoladi, kassadagi naqd kamayadi, jurnalda iz bor.
     2. «Avansdan» to'lovning usulini o'zgartirib bo'lmaydi (409).
     3. BEKOR QILISH: chek yo'qoladi, qator yana to'lanmagan, kutilgan naqd
        qaytadi; `cancelLines` bilan qo'lda yozilgan qator ham bekor bo'ladi.
     4. Ikki marta bekor qilish — 404/409, pul ikki marta qaytmaydi.
     5. Registrator — o'z to'lovini 15 daqiqa ichida tuzatadi. O'TGAN KUNNIKINI
        ega o'chiradi (2026-12-21), registrator — yo'q; qaytarish boshqa kunda
        bo'lsa — rad.
     6. Bugun qaytarilgan chek: avval so'raydi (NEEDS_REFUND_CONFIRM), tasdiqlansa
        to'lov ham, qaytarish ham o'chadi — kassa va avans to'lovdan oldingi holatda.
        Boshqa chek bilan ham to'langan qator — baribir 409 HAS_REFUND.

   Ishga tushirish: cd backend && T_ONLY=paycorrect npm run test:api
*/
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

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date());

async function main() {
    const login = await call('POST', '/auth/login', { username: 'admin', password: 'testpass123' });
    const token = login.data?.token;
    ok('ega kirdi', !!token);
    if (!token) return finish();
    const api = (m: string, p: string, b?: any, tk = token) => call(m, p, b, tk);
    const tag = String(Date.now()).slice(-6);

    const recUser = `fixrec${tag}`;
    await api('POST', '/receptionists', { firstName: 'Tuzatish', lastName: `Kassir${tag}`, phone: `+99893${tag}1`, username: recUser, password: 'testpass123' });
    const recToken = (await call('POST', '/auth/login', { username: recUser, password: 'testpass123' })).data?.token;
    ok('registrator kirdi', !!recToken);

    const patientId = (await api('POST', '/patients', {
        firstName: 'Tuzat', lastName: `Sinov${tag}`, phone: `+99890${tag}7`, gender: 'Female',
    })).data?.id;
    ok('bemor yaratildi', !!patientId);

    const newCharge = async (name: string, price: number) => (await api('POST', '/charges', {
        patientId, patientName: `Sinov${tag} Tuzat`, name: `${name} ${tag}`, unitPrice: price, quantity: 1, source: 'Service',
    })).data?.id as string;
    const charge = async (id: string) =>
        (await api('GET', `/charges?patientId=${patientId}`)).data?.find((c: any) => c.id === id);
    const pay = async (chargeId: string, amount: number, method: string, tk = token) =>
        (await api('POST', '/payments', { chargeIds: [chargeId], amount, method }, tk)).data?.transaction?.id as string;
    const expectedCash = async () => Number((await api('GET', `/cash-register/expected?date=${today()}`)).data?.expectedCash ?? NaN);
    const audit = async () => (await api('GET', `/cash-audit?date=${today()}`)).data || [];

    console.log('\n═══ 1. USULNI TUZATISH ═════════════════════════════════');
    const c1 = await newCharge('Konsultatsiya', 120000);
    const cash0 = await expectedCash();
    const tx1 = await pay(c1, 120000, 'Cash');
    ok("naqd to'landi", !!tx1 && (await expectedCash()) - cash0 === 120000, `${await expectedCash()} vs ${cash0}`);
    let r = await api('PUT', `/transactions/${tx1}`, { type: 'Card' });
    ok('eski yo\'l (PUT) hali ham bog\'langan chekni o\'zgartirmaydi — 409', r.status === 409, `${r.status}`);
    r = await api('POST', `/transactions/${tx1}/method`, { method: 'Card', reason: 'bemor karta bilan to\'ladi' });
    ok("Naqd → Karta — 200", r.status === 200 && r.data?.type === 'Card', `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    ok('kutilgan naqd qaytdi (o\'zgarishsiz)', (await expectedCash()) === cash0, `${await expectedCash()} vs ${cash0}`);
    const ch1 = await charge(c1);
    ok("qator to'langanligicha qoldi", ch1?.status === 'Paid' && Math.round(ch1?.paidAmount) === 120000, JSON.stringify(ch1).slice(0, 120));
    ok('jurnalda «Naqd → Karta» va sabab', (await audit()).some((a: any) => a.action === 'Method' && /Naqd → Karta/.test(a.summary) && /karta bilan/.test(a.summary)));
    r = await api('POST', `/transactions/${tx1}/method`, { method: 'Balance' });
    ok("«Avansdan» ga o'tkazib bo'lmaydi — 400", r.status === 400, `${r.status}`);

    console.log('\n═══ 2. AVANSDAN TO\'LOV — USUL O\'ZGARMAYDI ══════════════');
    await api('POST', '/payments/advance', { patientId, amount: 50000, method: 'Cash' });
    const c2 = await newCharge('Ukol', 30000);
    const tx2 = await pay(c2, 30000, 'Balance');
    r = await api('POST', `/transactions/${tx2}/method`, { method: 'Cash' });
    ok('Avansdan → Naqd — 409', r.status === 409 && r.data?.code === 'BALANCE_METHOD', `${r.status} ${r.data?.code}`);
    const bal0 = (await api('GET', `/patients/${patientId}`)).data?.balance;
    r = await api('POST', `/transactions/${tx2}/void`, {});
    const bal1 = (await api('GET', `/patients/${patientId}`)).data?.balance;
    ok('«Avansdan» bekor qilinsa avansga qaytadi', r.status === 200 && Math.round(bal1 - bal0) === 30000, `${r.status} ${bal0} → ${bal1}`);

    console.log('\n═══ 3. BEKOR QILISH ════════════════════════════════════');
    const c3 = await newCharge('UZI', 200000);
    const cashA = await expectedCash();
    const tx3 = await pay(c3, 200000, 'Cash');
    r = await api('POST', `/transactions/${tx3}/void`, { reason: 'summa noto\'g\'ri' });
    ok('bekor qilindi — 200', r.status === 200 && r.data?.unpaidLines?.includes(c3), `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    const ch3 = await charge(c3);
    ok("qator yana to'lanmagan, paidAmount 0", ch3?.status === 'Unpaid' && Math.round(ch3?.paidAmount || 0) === 0, JSON.stringify(ch3).slice(0, 120));
    ok('kutilgan naqd qaytdi', (await expectedCash()) === cashA, `${await expectedCash()} vs ${cashA}`);
    const txs = (await api('GET', '/transactions')).data || [];
    ok("chek kassada yo'q", !txs.some((t: any) => t.id === tx3));
    r = await api('POST', `/transactions/${tx3}/void`, {});
    ok('ikkinchi marta — 404', r.status === 404, `${r.status}`);
    ok('jurnalda «bekor qilindi» va sabab', (await audit()).some((a: any) => a.action === 'Void' && a.entityId === tx3 && /summa noto/.test(a.summary)));
    const again = await pay(c3, 200000, 'Card');
    ok("o'sha qator qaytadan to'g'ri to'landi", !!again && (await charge(c3))?.status === 'Paid');

    console.log('\n═══ 4. QATOR BILAN BIRGA BEKOR ═════════════════════════');
    const c4 = await newCharge('Ikki marta', 80000);
    const tx4 = await pay(c4, 80000, 'Cash');
    r = await api('POST', `/transactions/${tx4}/void`, { cancelLines: true, reason: 'ikki marta bosildi' });
    /* Bekor qilingan qator ro'yxatdan chiqadi (yoki Cancelled bo'lib turadi) — qarz sifatida qolmaydi */
    const c4after = await charge(c4);
    ok('qator ham bekor — qarz bo\'lib qolmadi', r.status === 200 && r.data?.cancelledLines?.includes(c4)
        && (!c4after || c4after.status === 'Cancelled'), `${r.status} ${String(JSON.stringify(c4after)).slice(0, 120)}`);
    const debt = (await api('GET', '/reports/debtors')).data?.patients?.find((p: any) => p.patientId === patientId);
    ok("bemorning qarzida bu qator yo'q", !debt || Math.round(debt.due) === 0 || !(JSON.stringify(debt).includes('Ikki marta')), String(JSON.stringify(debt)).slice(0, 120));

    console.log('\n═══ 5. REGISTRATOR — 15 DAQIQA ═════════════════════════');
    const c5 = await newCharge('Kassir xatosi', 60000);
    const tx5 = await pay(c5, 60000, 'Cash', recToken);
    ok('registrator to\'lov oldi', !!tx5);
    r = await api('POST', `/transactions/${tx5}/method`, { method: 'Click' }, recToken);
    ok('o\'z to\'lovini darhol tuzatadi (Naqd → Click)', r.status === 200 && r.data?.type === 'Click', `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    r = await api('POST', `/transactions/${tx5}/void`, {}, recToken);
    ok('o\'z to\'lovini darhol bekor qiladi', r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);

    console.log('\n═══ 6. QAYTARISH YOZILGAN CHEK ═════════════════════════');
    const c6 = await newCharge('Qaytarilgan', 100000);
    const cash6 = await expectedCash();
    const tx6 = await pay(c6, 100000, 'Cash');
    await api('POST', `/charges/${c6}/refund`, { amount: 40000, method: 'Cash', reason: 'sinov' });
    ok('qaytarishdan keyin kassada +60 000', (await expectedCash()) - cash6 === 60000, `${(await expectedCash()) - cash6}`);
    r = await api('POST', `/transactions/${tx6}/void`, {});
    ok("qaytarilgan chek — avval so'raydi (409 NEEDS_REFUND_CONFIRM, 40 000)",
        r.status === 409 && r.data?.code === 'NEEDS_REFUND_CONFIRM' && r.data?.refunded === 40000, `${r.status} ${JSON.stringify(r.data)}`);
    ok('so\'ralganda hech narsa o\'zgarmadi', (await expectedCash()) - cash6 === 60000 && (await charge(c6))?.paidAmount === 60000);
    r = await api('POST', `/transactions/${tx6}/void`, { withRefunds: true, reason: 'adashib' });
    ok('tasdiqlansa — 200', r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    const ch6 = await charge(c6);
    ok("qator to'lanmagan, paidAmount 0", ch6?.status === 'Unpaid' && Math.round(ch6?.paidAmount || 0) === 0, JSON.stringify(ch6).slice(0, 120));
    ok("kassa to'lovdan oldingi holatda", (await expectedCash()) === cash6, `${await expectedCash()} vs ${cash6}`);
    const txs6 = (await api('GET', '/transactions')).data || [];
    ok("to'lov ham, qaytarish cheki ham yo'q", !txs6.some((t: any) => t.id === tx6 || (t.type === 'Refund' && String(t.service).includes(`Qaytarilgan ${tag}`))));
    ok('jurnalda «qaytarish ham o\'chirildi»', (await audit()).some((a: any) => a.action === 'Void' && a.entityId === tx6 && /qaytarish ham o'chirildi: 40 000/.test(a.summary)));
    /* Avansga qaytarilgan bo'lsa — avansdan qayta ayiriladi */
    const c6c = await newCharge('Avansga qaytgan', 70000);
    const tx6c = await pay(c6c, 70000, 'Cash');
    const balA6 = (await api('GET', `/patients/${patientId}`)).data?.balance || 0;
    await api('POST', `/charges/${c6c}/refund`, { amount: 70000, method: 'Balance', reason: 'sinov' });
    const balB6 = (await api('GET', `/patients/${patientId}`)).data?.balance || 0;
    r = await api('POST', `/transactions/${tx6c}/void`, { withRefunds: true });
    const balC6 = (await api('GET', `/patients/${patientId}`)).data?.balance || 0;
    ok('avansga qaytarilgan: o\'chirilsa avans ham joyiga qaytadi', r.status === 200 && Math.round(balB6 - balA6) === 70000 && Math.round(balC6 - balA6) === 0, `${r.status} ${balA6} → ${balB6} → ${balC6}`);
    r = await api('POST', `/transactions/${tx6c}/void`, { withRefunds: true });
    ok('ikkinchi marta — 404', r.status === 404, `${r.status}`);
    /* Xavfsizlik sharhi: 100 to'landi, 50 qaytarildi, yana 50 to'landi — birinchi
       chek bekor qilinsa paidAmount yetadi, lekin kassada 100 ortiqcha qolardi */
    const c6b = await newCharge('Qaytarib qayta', 100000);
    const tx6a = await pay(c6b, 100000, 'Cash');
    await api('POST', `/charges/${c6b}/refund`, { amount: 50000, method: 'Cash', reason: 'sinov' });
    await pay(c6b, 50000, 'Cash');
    r = await api('POST', `/transactions/${tx6a}/void`, {});
    ok("qaytarib, qayta to'langan qatordagi eski chek — 409 HAS_REFUND", r.status === 409 && r.data?.code === 'HAS_REFUND', `${r.status} ${r.data?.code}`);

    console.log('\n═══ 6b. O\'TGAN KUNNING TO\'LOVI (2026-12-21) ══════════════');
    const yesterday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(Date.now() - 864e5));
    const cashOn = async (d: string) => Number((await api('GET', `/cash-register/expected?date=${d}`)).data?.expectedCash ?? NaN);
    const cP = await newCharge('Kechagi', 80000);
    const yCash0 = await cashOn(yesterday);
    const txP = await pay(cP, 80000, 'Cash', recToken);
    r = await api('PUT', `/transactions/${txP}`, { date: yesterday });
    ok('chek kechagi sanaga ko\'chirildi', r.status === 200 && r.data?.date === yesterday, `${r.status} ${r.data?.date}`);
    ok('kechagi kassa +80 000', (await cashOn(yesterday)) - yCash0 === 80000, `${(await cashOn(yesterday)) - yCash0}`);
    r = await api('POST', `/transactions/${txP}/void`, {}, recToken);
    ok("registrator kechagini o'chira olmaydi — 403, sababi «o'chirish» haqida",
        r.status === 403 && /o'chirish/.test(String(r.data?.error)), `${r.status} ${r.data?.error}`);
    r = await api('POST', `/transactions/${txP}/void`, { reason: 'adashib' });
    ok("ega kechagi to'lovni o'chiradi — 200", r.status === 200, `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`);
    ok('kechagi kassa joyiga qaytdi', (await cashOn(yesterday)) === yCash0, `${await cashOn(yesterday)} vs ${yCash0}`);
    const chP = await charge(cP);
    ok("xizmat yana to'lanmagan", chP?.status === 'Unpaid' && Math.round(chP?.paidAmount || 0) === 0, JSON.stringify(chP).slice(0, 120));
    const auditP = (await api('GET', `/cash-audit?date=${yesterday}`)).data || [];
    ok("jurnalda — o'sha kun ostida, sababi bilan", auditP.some((a: any) => a.action === 'Void' && a.entityId === txP && /adashib/.test(a.summary)));
    /* Kecha to'landi, bugun qaytarildi — pul haqiqatda chiqib ketgan: o'chirilmaydi */
    const cQ = await newCharge('Kecha tolandi bugun qaytdi', 50000);
    const txQ = await pay(cQ, 50000, 'Cash');
    await api('PUT', `/transactions/${txQ}`, { date: yesterday });
    await api('POST', `/charges/${cQ}/refund`, { amount: 50000, method: 'Cash', reason: 'sinov' });
    r = await api('POST', `/transactions/${txQ}/void`, { withRefunds: true });
    ok('qaytarish boshqa kunda — 409 HAS_REFUND', r.status === 409 && r.data?.code === 'HAS_REFUND', `${r.status} ${r.data?.code}`);

    console.log('\n═══ 7. HAMKASBINING CHEKI ══════════════════════════════');
    const rec2User = `fixrec2${tag}`;
    await api('POST', '/receptionists', { firstName: 'Ikkinchi', lastName: `Kassir${tag}`, phone: `+99894${tag}1`, username: rec2User, password: 'testpass123' });
    const rec2Token = (await call('POST', '/auth/login', { username: rec2User, password: 'testpass123' })).data?.token;
    const c7 = await newCharge('Hamkasb', 70000);
    const tx7 = await pay(c7, 70000, 'Cash', recToken);
    r = await api('POST', `/transactions/${tx7}/method`, { method: 'Card' }, rec2Token);
    ok("boshqa registrator hamkasbining naqd chekini «karta» qila olmaydi — 403 NOT_OWN", r.status === 403 && r.data?.code === 'NOT_OWN', `${r.status} ${r.data?.code}`);
    r = await api('POST', `/transactions/${tx7}/void`, {}, rec2Token);
    ok('va bekor qila olmaydi — 403', r.status === 403, `${r.status}`);
    r = await api('POST', `/transactions/${tx7}/void`, {});
    ok('ega bekor qiladi — 200', r.status === 200, `${r.status}`);

    console.log("\n═══ 8. TO'LOV TURLARI (0053) ═══════════════════════════");
    const clinicId = login.data?.user?.clinicId || (await api('GET', '/clinics')).data?.[0]?.id;
    r = await api('PUT', `/clinics/${clinicId}/payment-types`, { on: ['humo'] }, recToken);
    ok('registrator sozlamani o\'zgartira olmaydi — 403', r.status === 403, `${r.status}`);
    r = await api('PUT', `/clinics/${clinicId}/payment-types`, {
        on: ['humo', 'payme', 'xakker', 'k1'],
        custom: [{ id: 'k1', label: 'Apelsin', base: 'Click' }, { id: 'k2', label: 'Soxta', base: 'Bitcoin' }],
    });
    const saved = JSON.parse(r.data?.paymentMethods || '{}');
    ok("ega saqladi — Naqd qo'shildi, noma'lumlar tashlandi",
        r.status === 200 && JSON.stringify(saved.on) === JSON.stringify(['cash', 'humo', 'payme', 'k1']) && saved.custom?.length === 1,
        `${r.status} ${r.data?.paymentMethods}`);
    const clinicNow = (await api('GET', `/clinics/${clinicId}`)).data;
    ok('klinika javobida ro\'yxat bor', clinicNow?.paymentMethods === r.data?.paymentMethods);

    const c8 = await newCharge('Humo bilan', 90000);
    r = await api('POST', '/payments', { chargeIds: [c8], amount: 90000, method: 'Card', methodLabel: '  Humo\nterminal ' });
    const tx8 = r.data?.transaction;
    ok("chekda aniq nom (bir qatorga tozalangan), hisob — Karta", tx8?.type === 'Card' && tx8?.methodLabel === 'Humo terminal',
        JSON.stringify(tx8 || r.data).slice(0, 160));
    const c9 = await newCharge('Ikki usul', 500000);
    r = await api('POST', '/payments', {
        chargeIds: [c9], amount: 500000,
        payments: [{ method: 'Cash', amount: 300000, label: 'Naqd' }, { method: 'Click', amount: 200000, label: 'Payme' }],
    });
    const labels = (r.data?.transactions || []).map((x: any) => `${x.type}:${x.methodLabel}:${x.amount}`).sort();
    ok("bo'lib to'lash — har chekda o'z nomi", JSON.stringify(labels) === JSON.stringify(['Cash:Naqd:300000', 'Click:Payme:200000']), JSON.stringify(labels));
    const c10 = await newCharge('Notanish usul', 10000);
    r = await api('POST', '/payments', { chargeIds: [c10], amount: 10000, method: 'Bitcoin' });
    ok("noma'lum usul — 400, chek yozilmaydi", r.status === 400 && (await charge(c10))?.status === 'Unpaid', `${r.status}`);
    r = await api('POST', `/transactions/${tx8?.id}/method`, { method: 'Click', label: 'Payme' });
    ok('usul tuzatilganda aniq nom ham almashadi', r.status === 200 && r.data?.type === 'Click' && r.data?.methodLabel === 'Payme',
        `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    await api('PUT', `/clinics/${clinicId}/payment-types`, { on: [], custom: [] });

    console.log("\n═══ 9. SUMMANI TUZATISH (DentaCRM'dagi kabi) ═══════════");
    const c11 = await newCharge('Summa tuzatish', 100000);
    const cashB = await expectedCash();
    const tx11 = await pay(c11, 100000, 'Cash');
    r = await api('POST', `/transactions/${tx11}/edit`, { amount: 80000, reason: 'kassir adashdi' });
    let ch11 = await charge(c11);
    ok("100 000 → 80 000: chek 80 000, qatorda 20 000 qarz", r.status === 200 && r.data?.amount === 80000
        && Math.round(ch11?.paidAmount) === 80000 && ch11?.status === 'Unpaid', `${r.status} ${JSON.stringify(r.data).slice(0, 100)} paid=${ch11?.paidAmount}`);
    ok('kutilgan naqd 80 000 ga o\'sdi (100 000 emas)', (await expectedCash()) - cashB === 80000, `${(await expectedCash()) - cashB}`);
    r = await api('POST', `/transactions/${tx11}/edit`, { amount: 100000 });
    ch11 = await charge(c11);
    ok('qaytadan 100 000 — qator yana to\'langan', r.status === 200 && ch11?.status === 'Paid' && Math.round(ch11?.paidAmount) === 100000, `${r.status} ${ch11?.status}`);
    r = await api('POST', `/transactions/${tx11}/edit`, { amount: 150000 });
    ok("narxdan ko'p — 400 OVER_DUE, hech narsa o'zgarmaydi", r.status === 400 && r.data?.code === 'OVER_DUE'
        && Math.round((await charge(c11))?.paidAmount) === 100000, `${r.status} ${r.data?.code}`);
    r = await api('POST', `/transactions/${tx11}/edit`, { amount: 90000, method: 'Card', label: 'Humo terminal' });
    ok('summa va usul birga', r.status === 200 && r.data?.amount === 90000 && r.data?.type === 'Card' && r.data?.methodLabel === 'Humo terminal',
        `${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
    ok("jurnalda «Edit» — eski → yangi", (await audit()).some((a: any) => a.action === 'Edit' && a.entityId === tx11 && /100 000 → 90 000/.test(a.summary)));
    const adv = (await api('POST', '/payments/advance', { patientId, amount: 70000, method: 'Cash' })).data?.transaction;
    const balA = (await api('GET', `/patients/${patientId}`)).data?.balance;
    r = await api('POST', `/transactions/${adv?.id}/edit`, { amount: 50000 });
    const balB = (await api('GET', `/patients/${patientId}`)).data?.balance;
    ok('avans cheki 70 000 → 50 000 — avans 20 000 ga kamaydi', r.status === 200 && Math.round(balA - balB) === 20000, `${r.status} ${balA} → ${balB}`);
    const c12 = await newCharge('Hamkasb summasi', 40000);
    const tx12 = await pay(c12, 40000, 'Cash', recToken);
    r = await api('POST', `/transactions/${tx12}/edit`, { amount: 10000 }, rec2Token);
    ok("hamkasbining chekini summa bo'yicha ham tuzata olmaydi — 403", r.status === 403, `${r.status}`);
    r = await api('POST', `/transactions/${tx12}/edit`, { amount: 30000 }, recToken);
    ok("o'z chekini darhol tuzatadi", r.status === 200 && r.data?.amount === 30000, `${r.status}`);

    finish();
}

function finish() {
    console.log(`\n  Natija: ${pass} o'tdi, ${fail} yiqildi\n`);
    if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
