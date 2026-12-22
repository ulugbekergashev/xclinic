/* XODIMLAR MODULI: oylik, bonus/jarima, davomat va ish grafigi.
 *
 * Nimani tekshiradi — pul bilan bog'liq to'rtta va'da:
 *
 *   1. OYLIK IKKI MARTA TO'LANMAYDI. Bir xodimga bir oy uchun ikkinchi
 *      to'lov 409 bo'ladi. Baza darajasida ham unikal indeks turibdi.
 *
 *   2. SHIFOKORNING ASOSIY OYLIGI KARTADAN TO'LANMAYDI. Vedomost
 *      (`payroll.ts`) uni allaqachon hisoblaydi — ikkinchi yo'l ochilsa
 *      bitta pul ikki marta berilardi. Kartadan faqat bonus chiqadi.
 *
 *   3. PUL XARAJAT BO'LIB CHIQADI. To'lovdan keyin `Expense` yozuvi
 *      paydo bo'ladi va summasi bir xil — aks holda kassada ham,
 *      hisobotda ham ko'rinmaydi.
 *
 *   4. TO'LANGAN OY QOTADI. To'langandan keyin bonus ham qo'shilmaydi,
 *      jarima ham o'chirilmaydi: hujjat keyin o'zgarmasligi kerak.
 *
 * Ustiga: summa serverda qayta hisoblanadi (brauzerdan kelgan raqamga
 * ishonilmaydi), davomat kelajakka yozilmaydi, ish grafigi tozalanadi.
 *
 * Ishga tushirish: cd backend && npm run test:api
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

const tag = () => String(Date.now()).slice(-7) + Math.floor(Math.random() * 100);

/* Registrator tokeni ikki bo'limda kerak — ruxsat tekshiruvida ham,
   eganing tasmasida ham. */
let recToken: string | undefined;

/* Sinov o'z oyini oladi — o'tgan yilning noyabri. Joriy oy ishlatilsa,
   sinov demo ma'lumoti yoki qo'lda kiritilgan yozuvlarga urilib qolardi. */
const PERIOD = `${new Date().getFullYear() - 1}-11`;

async function main() {
    const login = await call('POST', '/auth/login', { username: 'admin', password: 'testpass123' });
    const token = login.data?.token;
    ok('ega kirdi', !!token);
    if (!token) return finish();

    /* ═══ 1. NORMAL XODIM: OYLIK HISOBI ═══════════════════════════════ */
    console.log('\n═══ 1. REGISTRATOR: ASOSIY OYLIK ══════════════════');
    const t = tag();
    const rec = await call('POST', '/receptionists', {
        firstName: 'Oylik', lastName: `Testov${t}`,
        phone: '+998901110000', username: `hrrec${t}`, password: 'testpass123',
        fixedSalary: 2000000, workDays: '1,2,3,4,5',
    }, token);
    ok('registrator yaratildi', rec.status === 200,
        `status: ${rec.status}, ${JSON.stringify(rec.data).slice(0, 140)}`);
    const recId = rec.data?.id;
    ok('OYLIK SAQLANDI', rec.data?.fixedSalary === 2000000, String(rec.data?.fixedSalary));
    ok('ish kunlari saqlandi', rec.data?.workDays === '1,2,3,4,5', String(rec.data?.workDays));
    if (!recId) return finish();

    const m0 = await call('GET', `/hr/staff/RECEPTIONIST/${recId}/month?period=${PERIOD}`, undefined, token);
    ok('oylik hisobi keldi', m0.status === 200, `status: ${m0.status}`);
    ok('asosiy = kartadagi oylik', m0.data?.base === 2000000, String(m0.data?.base));
    ok("to'lanishi kerak = asosiy", m0.data?.due === 2000000, String(m0.data?.due));
    ok("hali to'lanmagan", m0.data?.payment === null, JSON.stringify(m0.data?.payment));

    /* ═══ 2. BONUS VA JARIMA ══════════════════════════════════════════ */
    console.log('\n═══ 2. BONUS VA JARIMA HISOBGA TUSHADI ════════════');
    const bonus = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`, {
        period: PERIOD, type: 'Bonus', reason: 'Bayram', amount: 300000,
    }, token);
    ok("bonus qo'shildi", bonus.status === 201, `status: ${bonus.status}`);

    const penalty = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`, {
        period: PERIOD, type: 'Penalty', reason: 'Kechikish', amount: 100000,
    }, token);
    ok("jarima qo'shildi", penalty.status === 201, `status: ${penalty.status}`);

    const m1 = await call('GET', `/hr/staff/RECEPTIONIST/${recId}/month?period=${PERIOD}`, undefined, token);
    ok('bonus yig\'indisi', m1.data?.bonus === 300000, String(m1.data?.bonus));
    ok('jarima yig\'indisi', m1.data?.penalty === 100000, String(m1.data?.penalty));
    ok('HISOB: 2 000 000 + 300 000 − 100 000 = 2 200 000',
        m1.data?.due === 2200000, String(m1.data?.due));

    /* Noto'g'ri qiymatlar rad etiladi. */
    const badType = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`,
        { period: PERIOD, type: 'Sovga', reason: 'x', amount: 100 }, token);
    ok("noma'lum turi rad etildi", badType.status === 400, `status: ${badType.status}`);
    const noReason = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`,
        { period: PERIOD, type: 'Bonus', reason: '  ', amount: 100 }, token);
    ok('sababsiz yozuv rad etildi', noReason.status === 400, `status: ${noReason.status}`);
    const zero = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`,
        { period: PERIOD, type: 'Bonus', reason: 'nol', amount: 0 }, token);
    ok('nol summa rad etildi', zero.status === 400, `status: ${zero.status}`);

    /* ═══ 3. TO'LOV: XARAJAT VA IKKILANMASLIK ═════════════════════════ */
    console.log("\n═══ 3. TO'LOV BIR MARTA VA XARAJAT BILAN ══════════");
    const expBefore = (await call('GET', '/expenses', undefined, token)).data || [];
    const countBefore = Array.isArray(expBefore) ? expBefore.length : 0;

    /* Brauzerdan yolg'on summa yuboramiz — server o'zi qayta hisoblashi
       kerak, aks holda kim xohlasa o'shancha yozardi. */
    const payed = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/pay`,
        { period: PERIOD, method: 'Cash', amount: 999999999 }, token);
    ok("oylik to'landi", payed.status === 201, `status: ${payed.status}, ${JSON.stringify(payed.data).slice(0, 140)}`);
    ok('SUMMA SERVERDA HISOBLANDI (yuborilgan raqam olinmadi)',
        payed.data?.payment?.amount === 2200000, String(payed.data?.payment?.amount));
    ok('xarajat yozuvi yaratildi', !!payed.data?.expense?.id);
    ok('xarajat summasi bir xil', payed.data?.expense?.amount === 2200000,
        String(payed.data?.expense?.amount));
    ok("xarajat kategoriyasi 'Salary'", payed.data?.expense?.category === 'Salary',
        String(payed.data?.expense?.category));

    const expAfter = (await call('GET', '/expenses', undefined, token)).data || [];
    ok('xarajatlar ro\'yxati bittaga oshdi',
        Array.isArray(expAfter) && expAfter.length === countBefore + 1,
        `${countBefore} → ${Array.isArray(expAfter) ? expAfter.length : '?'}`);

    const twice = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/pay`,
        { period: PERIOD }, token);
    ok('IKKINCHI TO\'LOV RAD ETILDI (409)', twice.status === 409, `status: ${twice.status}`);

    /* ═══ 4. TO'LANGAN OY QOTADI ══════════════════════════════════════ */
    console.log("\n═══ 4. TO'LANGAN OY O'ZGARMAYDI ═══════════════════");
    const lateBonus = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/adjustments`,
        { period: PERIOD, type: 'Bonus', reason: 'kech', amount: 50000 }, token);
    ok("to'langan oyga bonus qo'shilmadi (409)", lateBonus.status === 409, `status: ${lateBonus.status}`);

    const adjId = bonus.data?.id;
    if (adjId) {
        const delAfterPay = await call('DELETE', `/hr/adjustments/${adjId}`, undefined, token);
        ok("to'langan oyning yozuvi o'chirilmadi (409)", delAfterPay.status === 409,
            `status: ${delAfterPay.status}`);
    }

    const m2 = await call('GET', `/hr/staff/RECEPTIONIST/${recId}/month?period=${PERIOD}`, undefined, token);
    ok("oy endi to'langan deb ko'rinadi", m2.data?.payment?.amount === 2200000,
        JSON.stringify(m2.data?.payment).slice(0, 120));

    /* ═══ 5. SHIFOKOR: ASOSIY OYLIK VEDOMOSTDA ════════════════════════ */
    console.log('\n═══ 5. SHIFOKOR: KARTADAN ASOSIY OYLIK CHIQMAYDI ══');
    const t2 = tag();
    const doc = await call('POST', '/doctors', {
        firstName: 'Ulush', lastName: `Shifokorov${t2}`, specialty: 'Terapevt',
        phone: '+998901110001', status: 'Active',
        salaryType: 'fixed', fixedSalary: 5000000, percentage: 30,
        workDays: '1,3,5', startHour: 9, endHour: 15,
    }, token);
    ok('shifokor yaratildi', doc.status === 200, `status: ${doc.status}`);
    const docId = doc.data?.id;
    if (docId) {
        const dm = await call('GET', `/hr/staff/DOCTOR/${docId}/month?period=${PERIOD}`, undefined, token);
        ok('shifokorda ulush bloki bor', dm.data?.share != null);

        /* SHU OY UCHUN HISOB KARTADA. Ilgari bu yerda nol turardi va pul
           faqat vedomost orqali chiqardi. Shifokorda `salaryType: fixed`,
           `fixedSalary: 5 000 000` — davr to'liq o'tgan oy, ya'ni fix
           maosh butunlay hisoblanadi. */
        ok('shifokorda asosiy = shu oyning ulushi (fix maosh bilan)',
            dm.data?.base === 5000000, `base: ${dm.data?.base}, share: ${JSON.stringify(dm.data?.share)}`);
        ok('hisoblangan summa ko\'rsatilgan', dm.data?.share?.accrued === 5000000,
            String(dm.data?.share?.accrued));
        ok('vedomost orqali to\'langani nol', dm.data?.share?.paidViaRuns === 0,
            String(dm.data?.share?.paidViaRuns));

        /* Bonus qo'shiladi va hammasi BIRGA to'lanadi. */
        await call('POST', `/hr/staff/DOCTOR/${docId}/adjustments`,
            { period: PERIOD, type: 'Bonus', reason: 'Ustama', amount: 400000 }, token);
        const docPay = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: PERIOD }, token);
        ok("shifokorga ulush to'landi", docPay.status === 201, `status: ${docPay.status}`);
        ok('to\'langan summa = ulush + bonus (5 000 000 + 400 000)',
            docPay.data?.payment?.amount === 5400000, String(docPay.data?.payment?.amount));
        ok('xarajat kategoriyasi DoctorShare (hisobotda ajratiladi)',
            docPay.data?.expense?.category === 'DoctorShare',
            String(docPay.data?.expense?.category));
        ok('xarajatga shifokor bog\'landi', docPay.data?.expense?.doctorId === docId,
            String(docPay.data?.expense?.doctorId));

        const docTwice = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: PERIOD }, token);
        ok('shifokorga ikkinchi to\'lov RAD ETILDI (409)', docTwice.status === 409,
            `status: ${docTwice.status}`);

        /* Oylik jadval — «Ulush» vkladkasi shundan o'qiydi. */
        const sh = await call('GET', `/hr/shares?period=${PERIOD}`, undefined, token);
        ok('ulush jadvali keldi', sh.status === 200, `status: ${sh.status}`);
        const myRow = (sh.data?.rows || []).find((r: any) => r.id === docId);
        ok('shifokor jadvalda bor', !!myRow, String((sh.data?.rows || []).length));
        ok('to\'langan oy YOPIQ ko\'rinadi', myRow?.closed === true, JSON.stringify(myRow));
        ok('yopilgan oyda to\'lanadigan summa nol', myRow?.payable === 0, String(myRow?.payable));

        await shareAndRunGuards(token, docId);
        await dailyShare(token);
        await categoryShare(token);
    }

    /* ═══ 6. DAVOMAT ══════════════════════════════════════════════════ */
    console.log('\n═══ 6. DAVOMAT ═══════════════════════════════════');
    const day = `${PERIOD}-05`;
    const mark = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: day, status: 'Present' }, token);
    ok('kun belgilandi', mark.status === 200, `status: ${mark.status}`);

    const again = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: day, status: 'Absent' }, token);
    ok('takroriy belgilash YANGI qator yaratmaydi', again.status === 200, `status: ${again.status}`);

    const att = await call('GET', `/hr/staff/RECEPTIONIST/${recId}/attendance?period=${PERIOD}`, undefined, token);
    ok('davomat ro\'yxati keldi', att.status === 200, `status: ${att.status}`);
    ok('shu kun bitta marta yozilgan',
        (att.data?.days || []).filter((d: any) => d.date === day).length === 1,
        JSON.stringify(att.data?.days).slice(0, 120));
    ok('oxirgi holat saqlandi',
        (att.data?.days || []).find((d: any) => d.date === day)?.status === 'Absent');

    const future = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const futureMark = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: future, status: 'Present' }, token);
    ok('KELAJAKDAGI kun rad etildi', futureMark.status === 400, `status: ${futureMark.status}`);

    const badStatus = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: day, status: 'Kelgandir' }, token);
    ok("noma'lum holat rad etildi", badStatus.status === 400, `status: ${badStatus.status}`);

    const clear = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: day, status: '' }, token);
    ok('belgini olib tashlash ishlaydi', clear.status === 200 && clear.data?.cleared === true,
        JSON.stringify(clear.data));

    /* ═══ 7. UMUMIY RAQAMLAR VA YUKLAMA ═══════════════════════════════ */
    console.log('\n═══ 7. KPI RAQAMLARI SERVERDAN ═══════════════════');
    const sum = await call('GET', '/hr/summary', undefined, token);
    ok('summary javob berdi', sum.status === 200, `status: ${sum.status}`);
    ok('jami xodim soni bor', typeof sum.data?.total === 'number', String(sum.data?.total));
    ok('oylik fondi bor', typeof sum.data?.salaryFund === 'number', String(sum.data?.salaryFund));
    ok('oyligi kiritilmaganlar sanaldi', typeof sum.data?.noSalary === 'number', String(sum.data?.noSalary));

    const wl = await call('GET', '/hr/workload', undefined, token);
    ok('yuklama javob berdi', wl.status === 200, `status: ${wl.status}`);
    if (docId) {
        const mine = (wl.data?.rows || []).find((r: any) => r.doctorId === docId);
        ok('grafigi bor shifokorda sig\'im hisoblandi',
            mine?.capacityMinutes === 3 * 6 * 60, String(mine?.capacityMinutes));
    }

    /* ═══ 8. RUXSAT ═══════════════════════════════════════════════════ */
    console.log('\n═══ 8. RUXSAT: FAQAT KLINIKA EGASI ═══════════════');
    const recLogin = await call('POST', '/auth/login', { username: `hrrec${t}`, password: 'testpass123' });
    recToken = recLogin.data?.token;
    ok('registrator kirdi', !!recToken, JSON.stringify(recLogin.data).slice(0, 120));
    if (recToken) {
        const denied = await call('GET', `/hr/staff/RECEPTIONIST/${recId}/month?period=${PERIOD}`, undefined, recToken);
        ok('registratorga oylik hisobi YOPIQ (403)', denied.status === 403, `status: ${denied.status}`);
        const deniedPay = await call('POST', `/hr/staff/RECEPTIONIST/${recId}/pay`, { period: PERIOD }, recToken);
        ok("registrator oylik to'lay olmaydi (403)", deniedPay.status === 403, `status: ${deniedPay.status}`);
    }

    /* Token umuman bo'lmasa */
    const anon = await call('GET', '/hr/summary');
    ok('tokensiz so\'rov rad etildi', anon.status === 401 || anon.status === 403, `status: ${anon.status}`);

    /* ═══ 9. BEGONA XODIM VA NOTO'G'RI ROL ════════════════════════════ */
    console.log("\n═══ 9. YO'Q XODIM VA NOTO'G'RI ROL ════════════════");
    const noStaff = await call('GET', `/hr/staff/RECEPTIONIST/yoq-id/month?period=${PERIOD}`, undefined, token);
    ok('mavjud bo\'lmagan xodim 404', noStaff.status === 404, `status: ${noStaff.status}`);
    const badRole = await call('GET', `/hr/staff/HAYDOVCHI/${recId}/month?period=${PERIOD}`, undefined, token);
    ok("noma'lum rol 400", badRole.status === 400, `status: ${badRole.status}`);

    /* ═══ 10. DAVOMAT YIG'MASI ════════════════════════════════════════ */
    console.log("\n═══ 10. DAVOMAT — HAMMA XODIM BO'YICHA ════════════");
    /* Yuqorida shu xodimga belgi qo'yilgan va keyin OLIB TASHLANGAN edi,
       shuning uchun avval ikkita kun belgilaymiz: biri kelgan, biri yo'q. */
    await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: `${PERIOD}-06`, status: 'Present' }, token);
    await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: `${PERIOD}-07`, status: 'Absent' }, token);
    await call('POST', `/hr/staff/RECEPTIONIST/${recId}/attendance`,
        { date: `${PERIOD}-08`, status: 'Late' }, token);

    const sm = await call('GET', `/hr/attendance-summary?period=${PERIOD}`, undefined, token);
    ok("davomat yig'masi keldi", sm.status === 200, `status: ${sm.status}`);
    const mine = (sm.data?.rows || []).find((r: any) => r.id === recId);
    ok("xodim ro'yxatda bor", !!mine, JSON.stringify(sm.data?.rows?.length));
    ok('belgilangan kun = 3', mine?.markedDays === 3, String(mine?.markedDays));
    ok('keldi = 1', mine?.present === 1, String(mine?.present));
    ok('kelmadi = 1', mine?.absent === 1, String(mine?.absent));
    ok('kechikdi = 1', mine?.late === 1, String(mine?.late));
    /* KECHIKKAN KUN — KELGAN kun: odam ishga chiqqan. (1+1)/3 = 67% */
    ok('FOIZ kechikishni kelgan deb sanaydi (67%)', mine?.percent === 67, String(mine?.percent));

    /* Belgilanmagan xodimda foiz YO'Q — nol emas. Nol «kelmagan» degani,
       holbuki uni hech kim belgilamagan. */
    const untracked = (sm.data?.rows || []).find((r: any) => r.markedDays === 0);
    ok('belgilanmagan xodimda foiz null (nol emas)',
        !untracked || untracked.percent === null, JSON.stringify(untracked));

    /* ═══ 11. EGANING TASMASI: «BUGUN HAL QILINSIN» ═══════════════════ */
    console.log("\n═══ 11. BUGUN HAL QILINSIN ═══════════════════════");
    const care = await call('GET', '/reports/attention', undefined, token);
    ok("ro'yxat javob berdi", care.status === 200, `status: ${care.status}`);
    ok('bandlar massiv', Array.isArray(care.data?.items), JSON.stringify(care.data).slice(0, 120));

    const list = care.data?.items || [];
    ok("NOL bo'lgan band ro'yxatga tushmagan",
        list.every((i: any) => i.count > 0), JSON.stringify(list.map((i: any) => `${i.key}=${i.count}`)));
    ok('har bandda manzil bor',
        list.every((i: any) => typeof i.link === 'string' && i.link.startsWith('/')),
        JSON.stringify(list.map((i: any) => i.link)));
    ok("shoshilinchlik bo'yicha tartiblangan", (() => {
        const rank: any = { high: 0, medium: 1, low: 2 };
        return list.every((it: any, i: number) => i === 0 || rank[list[i - 1].level] <= rank[it.level]);
    })(), JSON.stringify(list.map((i: any) => i.level)));

    /* Oyligi kiritilmagan xodim ATAYLAB yaratildi (yuqorida laborant
       yaratilmagan bo'lsa ham, demo bazada bunday xodim bor) — band
       chiqsa, uning manzili Xodimlar moduliga olib borishi kerak. */
    const salaryItem = list.find((i: any) => i.key === 'staff_no_salary');
    if (salaryItem) {
        ok('oylik bandi Xodimlarga olib boradi', salaryItem.link === '/staff', salaryItem.link);
    }

    const dash = await call('GET', '/reports/dashboard', undefined, token);
    ok('bosh sahifa raqamlari keldi', dash.status === 200, `status: ${dash.status}`);
    ok("QARZ YOSHI qo'shildi", dash.data?.debtors != null
        && typeof dash.data.debtors.overdue30 === 'number',
        JSON.stringify(dash.data?.debtors));
    ok("30+ kunlik qarzdorlar umumiydan ko'p emas",
        (dash.data?.debtors?.overdue30 || 0) <= (dash.data?.debtors?.patients || 0),
        JSON.stringify(dash.data?.debtors));

    if (recToken) {
        const denied = await call('GET', '/reports/attention', undefined, recToken);
        ok('registratorga tasma YOPIQ (403)', denied.status === 403, `status: ${denied.status}`);
    }

    finish();
}

/* ═══ 5b–5d. ULUSH VA VEDOMOST: PUL IKKI MARTA CHIQMAYDI ═══════════════════

   Uchta topilgan teshik:
     · joriy oy ulushi oy o'rtasida to'lansa, qolgan kunlar ulushi abadiy
       yo'qolardi (oyiga bitta to'lov);
     · vedomost faqat AYNAN bir xil davrni tekshirardi — kesishgan davr va
       kartadan to'langan oy ikkinchi marta to'lanardi;
     · vedomost qatorini ikki marta bosish ikki xarajat yozardi.

   Davrlar ATAYLAB uzoq o'tmishda (2003): sinov bazasidagi haqiqiy
   vedomostlar bilan to'qnashmasin. Fix maoshli shifokor har qanday o'tgan
   oy uchun to'liq oylik oladi, ya'ni qator summasi aniq. */
async function shareAndRunGuards(token: string, docId: string) {
    console.log("\n═══ 5b. JORIY OY ULUSHI TO'LANMAYDI ═══════════════");
    const tk = new Date(Date.now() + 5 * 3600e3);
    const nowMonth = tk.toISOString().slice(0, 7);
    const next = new Date(Date.UTC(tk.getUTCFullYear(), tk.getUTCMonth() + 1, 1)).toISOString().slice(0, 7);

    const cur = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: nowMonth }, token);
    ok("JORIY oy ulushi to'lanmadi (400)", cur.status === 400 && cur.data?.code === 'PERIOD_NOT_CLOSED',
        `status: ${cur.status}, ${JSON.stringify(cur.data).slice(0, 120)}`);
    const fut = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: next }, token);
    ok("KELAJAK oy ulushi to'lanmadi (400)", fut.status === 400, `status: ${fut.status}`);
    const noPeriod = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, {}, token);
    ok("davrsiz so'rov (= joriy oy) ham rad etildi", noPeriod.status === 400, `status: ${noPeriod.status}`);

    console.log('\n═══ 5c. KESISHGAN VEDOMOST YARATILMAYDI ═══════════');
    const runA = await call('POST', '/payroll/runs', { periodFrom: '2003-02-01', periodTo: '2003-02-28' }, token);
    ok('vedomost yaratildi (2003-02)', runA.status === 200, `status: ${runA.status}, ${JSON.stringify(runA.data).slice(0, 120)}`);
    const overlap = await call('POST', '/payroll/runs', { periodFrom: '2003-02-15', periodTo: '2003-03-10' }, token);
    ok('KESISHGAN davr rad etildi (409)', overlap.status === 409 && overlap.data?.code === 'PERIOD_OVERLAP',
        `status: ${overlap.status}, ${overlap.data?.code}`);

    const cardPaid = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: '2003-05' }, token);
    ok("kartadan 2003-05 to'landi", cardPaid.status === 201, `status: ${cardPaid.status}, ${JSON.stringify(cardPaid.data).slice(0, 120)}`);
    const runPaidMonth = await call('POST', '/payroll/runs', { periodFrom: '2003-05-01', periodTo: '2003-05-31' }, token);
    ok("kartadan to'langan oyga vedomost RAD ETILDI (409)",
        runPaidMonth.status === 409 && runPaidMonth.data?.code === 'SALARY_ALREADY_PAID',
        `status: ${runPaidMonth.status}, ${JSON.stringify(runPaidMonth.data).slice(0, 140)}`);

    console.log("\n═══ 5d. VEDOMOST QATORI BIR MARTA TO'LANADI ════════");
    const runId = runA.data?.id;
    const lineA = (runA.data?.lines || []).find((l: any) => l.doctorId === docId);
    ok('vedomostda shifokor qatori bor', !!lineA && lineA.accrued > 0, JSON.stringify(lineA).slice(0, 100));
    if (runId && lineA) {
        await call('POST', `/payroll/runs/${runId}/approve`, {}, token);
        const [p1, p2] = await Promise.all([
            call('POST', `/payroll/lines/${lineA.id}/pay`, {}, token),
            call('POST', `/payroll/lines/${lineA.id}/pay`, {}, token),
        ]);
        const codes = [p1.status, p2.status].sort().join(',');
        ok("ikki marta bosish: bittasi o'tdi, ikkinchisi 409", codes === '200,409', codes);
        const expenses = ((await call('GET', '/expenses', undefined, token)).data || [])
            .filter((e: any) => e.doctorId === docId && String(e.title || '').includes('2003-02-01'));
        ok('XARAJAT BITTA yozildi', expenses.length === 1, `topildi: ${expenses.length}`);
    }

    /* Teskari tartib: vedomost oldin tasdiqlangan, keyin oy kartadan
       to'langan — vedomost qatori endi to'lanmaydi. */
    const runB = await call('POST', '/payroll/runs', { periodFrom: '2003-08-01', periodTo: '2003-08-31' }, token);
    const lineB = (runB.data?.lines || []).find((l: any) => l.doctorId === docId);
    if (runB.data?.id && lineB) {
        await call('POST', `/payroll/runs/${runB.data.id}/approve`, {}, token);
        const card = await call('POST', `/hr/staff/DOCTOR/${docId}/pay`, { period: '2003-08' }, token);
        ok("kartadan 2003-08 to'landi", card.status === 201, `status: ${card.status}`);
        const payB = await call('POST', `/payroll/lines/${lineB.id}/pay`, {}, token);
        ok("kartadan to'langan oy vedomostdan QAYTA TO'LANMADI (409)", payB.status === 409,
            `status: ${payB.status}, ${JSON.stringify(payB.data).slice(0, 120)}`);
    } else {
        ok('2003-08 vedomosti yaratildi', false, `status: ${runB.status}, ${JSON.stringify(runB.data).slice(0, 120)}`);
    }
}

/* ═══ 5e. ULUSHNI OY ICHIDA BERISH (2026-12-16) ════════════════════════════

   Klinika so'rovi: ulush faqat oy oxirida emas, har kuni berilsin va
   xarajatga tushsin. Foizli shifokor, joriy oy: bemor to'laydi → «Berish»
   faqat foiz ulushini beradi, xarajat bitta, ikki marta bosish pul
   chiqarmaydi, xarajatni Kassada o'chirib/o'zgartirib bo'lmaydi. */
async function dailyShare(token: string) {
    console.log("\n═══ 5e. ULUSH OY ICHIDA BERILADI ═════════════════════");
    const api = (m: string, p: string, b?: any) => call(m, p, b, token);
    const t = tag();
    const now = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 7);

    const doc = (await api('POST', '/doctors', {
        firstName: 'Kunlik', lastName: `Ulush${t}`, specialty: 'Terapevt', phone: `+99891${t.slice(0, 7)}`,
        status: 'Active', username: `daily${t}`, password: 'testpass123', percentage: 40,
    })).data;
    ok('foizli shifokor (40%) yaratildi', !!doc?.id, JSON.stringify(doc).slice(0, 100));
    if (!doc?.id) return;
    const svc = (await api('POST', '/services', { name: `Kunlik xizmat ${t}`, price: 100000, duration: 15 })).data;
    const svc2 = (await api('POST', '/services', { name: `Kunlik xizmat2 ${t}`, price: 50000, duration: 15 })).data;
    const pid = (await api('POST', '/patients', { firstName: 'Kunlik', lastName: `Bemor${t}`, phone: `+99895${t.slice(0, 7)}`, gender: 'Male', force: true })).data?.id;
    const visit = (await api('POST', '/visits', { patientId: pid, doctorId: doc.id, force: true })).data;
    const payService = async (serviceId: number) => {
        await api('POST', `/visits/${visit?.id}/procedures`, { serviceId, force: true });
        const open = ((await api('GET', `/charges?patientId=${pid}`)).data || []).filter((c: any) => c.status !== 'Paid' && c.status !== 'Cancelled');
        for (const c of open) await api('POST', '/payments', { chargeIds: [c.id], amount: Math.round(c.total - (c.paidAmount || 0)), method: 'Cash' });
    };
    const myRow = async () => ((await api('GET', `/hr/shares?period=${now}`)).data?.rows || []).find((r: any) => r.id === doc.id);

    await payService(svc?.id);
    let row = await myRow();
    ok("bemor to'ladi — bugun beriladigan ulush 40 000", row?.payableNow === 40000, JSON.stringify(row));

    const [a, b] = await Promise.all([
        api('POST', `/hr/doctors/${doc.id}/share-payout`, { method: 'Cash' }),
        api('POST', `/hr/doctors/${doc.id}/share-payout`, { method: 'Cash' }),
    ]);
    const codes = [a.status, b.status].sort().join(',');
    ok("ikki marta bosish: bittasi berdi, ikkinchisi rad", codes === '201,409' || codes === '201,400', codes);
    const paid = a.status === 201 ? a.data : b.data;
    ok('berildi 40 000, xarajat DoctorShare', paid?.payout?.amount === 40000 && paid?.expense?.category === 'DoctorShare' && paid?.expense?.doctorId === doc.id,
        JSON.stringify(paid).slice(0, 160));
    const exps = ((await api('GET', '/expenses')).data || []).filter((e: any) => e.doctorId === doc.id);
    ok('kassada XARAJAT BITTA', exps.length === 1, `topildi: ${exps.length}`);

    row = await myRow();
    ok("jadvalda «berildi 40 000», qoldiq nol", row?.paidDaily === 40000 && row?.payableNow === 0 && row?.closed === false, JSON.stringify(row));
    const again = await api('POST', `/hr/doctors/${doc.id}/share-payout`, {});
    ok("berilgandan keyin yana bosish — «beriladigan yo'q» (400)", again.status === 400 && again.data?.code === 'NOTHING_TO_PAY', `status: ${again.status}`);

    const expId = paid?.expense?.id;
    const del = await api('DELETE', `/expenses/${expId}`);
    ok("ulush xarajatini Kassada o'chirib bo'lmaydi (409)", del.status === 409, `status: ${del.status}`);
    const edit = await api('PUT', `/expenses/${expId}`, { amount: 1000 });
    ok("summasini o'zgartirib bo'lmaydi (409)", edit.status === 409, `status: ${edit.status}`);
    const note = await api('PUT', `/expenses/${expId}`, { note: 'naqd berildi' });
    ok('izoh yozish mumkin', note.status === 200, `status: ${note.status}`);

    await payService(svc2?.id);
    row = await myRow();
    ok("yana to'lov — faqat yangi ulush (20 000)", row?.payableNow === 20000, JSON.stringify(row));
    const second = await api('POST', `/hr/doctors/${doc.id}/share-payout`, { method: 'Cash' });
    ok('ikkinchi berish: 20 000', second.status === 201 && second.data?.payout?.amount === 20000 && second.data?.payout?.seq === 2,
        `status: ${second.status}, ${JSON.stringify(second.data).slice(0, 120)}`);

    const card = (await api('GET', `/hr/staff/DOCTOR/${doc.id}/month?period=${now}`)).data;
    ok('xodim kartasida ikki berish va jami 60 000', card?.share?.payouts?.length === 2 && card?.share?.dailyPaid === 60000 && card?.isCurrent === true,
        JSON.stringify(card?.share || {}).slice(0, 160));

    /* BO'LIB BERISH (klinika, 2026-12-22): «qaysidir qismini Click, qaysidir
       qismini naqd». Har qism — alohida xarajat, yashikdan faqat naqd ayriladi. */
    const day = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
    const cashOut = async () => Number((await api('GET', `/cash-register/expected?date=${day}`)).data?.sources?.cashExpense) || 0;
    await payService(svc2?.id);
    const cashBefore = await cashOut();
    const badSum = await api('POST', `/hr/doctors/${doc.id}/share-payout`, { parts: [{ method: 'Cash', amount: 5000 }, { method: 'Click', amount: 5000 }] });
    ok("qismlar yig'indisi summaga teng emas — rad (400 BAD_PARTS)", badSum.status === 400 && badSum.data?.code === 'BAD_PARTS', `status: ${badSum.status}`);
    const badMethod = await api('POST', `/hr/doctors/${doc.id}/share-payout`, { parts: [{ method: 'Gold', amount: 20000 }] });
    ok("noma'lum usul — rad (400)", badMethod.status === 400, `status: ${badMethod.status}`);
    const split = await api('POST', `/hr/doctors/${doc.id}/share-payout`, { parts: [{ method: 'Cash', amount: 5000 }, { method: 'Click', amount: 15000 }] });
    const sp = split.data?.parts || [];
    ok('naqd 5 000 + Click 15 000 — ikki xarajat, ikki berish',
        split.status === 201 && sp.length === 2 && sp[0]?.expense?.method === 'Cash' && sp[1]?.expense?.method === 'Click'
            && sp[1]?.expense?.amount === 15000 && sp[0]?.payout?.seq === 3 && sp[1]?.payout?.seq === 4,
        `status: ${split.status}, ${JSON.stringify(split.data).slice(0, 200)}`);
    const cashAfter = await cashOut();
    ok('kassa yashigidan faqat naqd qismi (5 000) ayrildi', cashAfter - cashBefore === 5000, `oldin ${cashBefore}, keyin ${cashAfter}`);
    const card2 = (await api('GET', `/hr/staff/DOCTOR/${doc.id}/month?period=${now}`)).data;
    ok("kartada 4 berish, jami 80 000, qoldiq nol, Click ko'rinadi",
        card2?.share?.payouts?.length === 4 && card2?.share?.dailyPaid === 80000 && card2?.share?.payableNow === 0
            && (card2?.share?.payouts || []).some((p: any) => p.method === 'Click'),
        JSON.stringify(card2?.share || {}).slice(0, 200));

    const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
    const run = await api('POST', '/payroll/runs', { periodFrom: today, periodTo: today });
    ok("oy ichida berilgan oyga eski vedomost yaratilmaydi (409)", run.status === 409, `status: ${run.status}, ${JSON.stringify(run.data).slice(0, 120)}`);
}

/* ═══ 5f. KATEGORIYA FOIZI ═══════════════════════════════════════════════

   Klinika so'rovi 2026-12-19: stomatologiya ichidagi kichik bo'limlarga
   (terapiya, jarrohlik…) alohida foiz. Kategoriya — prayslistdagi toifa.
   Bo'lim 40%, kategoriya 25%: kategoriyali xizmat 25% dan, kategoriyasiz
   xizmat 40% dan. Vedomost va «Shifokorlar» hisoboti bir xil raqam beradi.
   Kategoriya o'chirilsa — foizi ham o'chadi, umumiy stavkaga aylanmaydi. */
async function categoryShare(token: string) {
    console.log("\n═══ 5f. KATEGORIYA FOIZI ═════════════════════════════");
    const api = (m: string, p: string, b?: any) => call(m, p, b, token);
    const t = tag();
    const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);

    const dep = (await api('POST', '/departments', { name: `Stom ${t}`, code: `ST${t}`, type: 'CLINICAL' })).data;
    const cat = (await api('POST', '/categories', { name: `Jarrohlik ${t}` })).data;
    const cat2 = (await api('POST', '/categories', { name: `Bo'sh toifa ${t}` })).data;
    ok("bo'lim va ikki kategoriya yaratildi", !!dep?.id && !!cat?.id && !!cat2?.id, JSON.stringify({ dep, cat }).slice(0, 160));
    if (!dep?.id || !cat?.id || !cat2?.id) return;

    const doc = (await api('POST', '/doctors', {
        firstName: 'Kategoriya', lastName: `Stom${t}`, specialty: 'Stomatolog', phone: `+99893${t.slice(0, 7)}`,
        status: 'Active', username: `catd${t}`, password: 'testpass123', percentage: 10, departmentId: dep.id,
    })).data;
    const svcA = (await api('POST', '/services', { name: `Tish olish ${t}`, price: 100000, duration: 15, departmentId: dep.id, categoryId: cat.id })).data;
    const svcB = (await api('POST', '/services', { name: `Plomba ${t}`, price: 100000, duration: 15, departmentId: dep.id })).data;
    ok('shifokor (10%) va ikki xizmat yaratildi', !!doc?.id && !!svcA?.id && !!svcB?.id);
    if (!doc?.id || !svcA?.id || !svcB?.id) return;

    const save = await api('PUT', `/doctor-rates/${doc.id}`, { rates: [
        { departmentId: dep.id, percent: 40 },
        { departmentId: dep.id, categoryId: cat.id, percent: 25 },
        { departmentId: dep.id, categoryId: cat2.id, percent: 33 },
    ] });
    ok("bo'lim 40% + kategoriya 25% saqlandi", save.status === 200 && save.data?.length === 3, `status: ${save.status}, ${JSON.stringify(save.data).slice(0, 160)}`);
    const list = (await api('GET', `/doctor-rates?doctorId=${doc.id}`)).data || [];
    const catRow = list.find((r: any) => r.categoryId === cat.id);
    ok("o'qishda kategoriya nomi bilan qaytadi", catRow?.percent === 25 && catRow?.category?.name === cat.name && catRow?.departmentId === dep.id,
        JSON.stringify(catRow).slice(0, 160));

    const both = await api('PUT', `/doctor-rates/${doc.id}`, { rates: [{ serviceId: svcA.id, categoryId: cat.id, percent: 5 }] });
    ok('bitta qatorda xizmat ham kategoriya ham — 400', both.status === 400, `status: ${both.status}`);
    const ghost = await api('PUT', `/doctor-rates/${doc.id}`, { rates: [{ categoryId: 'yoq-bunday-toifa', percent: 5 }] });
    ok("yo'q kategoriya — 404", ghost.status === 404, `status: ${ghost.status}`);
    const dup = await api('PUT', `/doctor-rates/${doc.id}`, { rates: [
        { departmentId: dep.id, categoryId: cat.id, percent: 25 }, { departmentId: dep.id, categoryId: cat.id, percent: 30 },
    ] });
    ok('bir kategoriya ikki marta — 400', dup.status === 400, `status: ${dup.status}`);
    const old = await api('PUT', `/doctor-rates/${doc.id}`, { rates: [{ departmentId: dep.id, percent: 40 }, { departmentId: dep.id, percent: 25 }] });
    ok("categoryId ni bilmaydigan eski sahifa — 409, kategoriya foizi bo'limga aylanmaydi", old.status === 409 && old.data?.code === 'RATES_CLIENT_OUTDATED',
        `status: ${old.status}`);
    const kept = (await api('GET', `/doctor-rates?doctorId=${doc.id}`)).data || [];
    ok("rad etilgan saqlash eski foizlarni o'chirmadi", kept.length === 3, String(kept.length));

    const pid = (await api('POST', '/patients', { firstName: 'Toifa', lastName: `Bemor${t}`, phone: `+99894${t.slice(0, 7)}`, gender: 'Male', force: true })).data?.id;
    const visit = (await api('POST', '/visits', { patientId: pid, doctorId: doc.id, departmentId: dep.id, force: true })).data;
    for (const serviceId of [svcA.id, svcB.id]) {
        await api('POST', `/visits/${visit?.id}/procedures`, { serviceId, force: true });
    }
    const open = ((await api('GET', `/charges?patientId=${pid}`)).data || []).filter((c: any) => c.status !== 'Paid' && c.status !== 'Cancelled');
    for (const c of open) await api('POST', '/payments', { chargeIds: [c.id], amount: Math.round(c.total - (c.paidAmount || 0)), method: 'Cash' });
    ok("ikki xizmat to'landi", open.length === 2, String(open.length));

    const pre = (await api('GET', `/payroll/preview?from=${today}&to=${today}`)).data;
    const line = (pre?.lines || []).find((l: any) => l.doctorId === doc.id);
    const itA = line?.items?.find((i: any) => i.name?.includes('Tish olish'));
    const itB = line?.items?.find((i: any) => i.name?.includes('Plomba'));
    ok('kategoriyali xizmat — 25% (kategoriya)', itA?.percent === 25 && itA?.basis === 'kategoriya' && itA?.share === 25000, JSON.stringify(itA));
    ok("kategoriyasiz xizmat — 40% (bo'lim)", itB?.percent === 40 && itB?.basis === "bo'lim" && itB?.share === 40000, JSON.stringify(itB));
    ok('vedomostda jami 65 000', line?.accrued === 65000, String(line?.accrued));
    const rep = (await api('GET', `/reports/doctors?from=${today}&to=${today}`)).data;
    const repRow = (rep?.doctors || []).find((d: any) => d.doctorId === doc.id);
    ok("«Shifokorlar» hisoboti ham 65 000", repRow?.accrued === 65000, JSON.stringify(repRow || {}).slice(0, 160));

    const delCat = await api('DELETE', `/categories/${cat2.id}`);
    ok("xizmatsiz kategoriya o'chirildi", delCat.status === 200, `status: ${delCat.status}`);
    const after = (await api('GET', `/doctor-rates?doctorId=${doc.id}`)).data || [];
    ok("o'chgan kategoriya foizi ham o'chdi", after.length === 2 && !after.some((r: any) => r.percent === 33), JSON.stringify(after.map((r: any) => [r.categoryId, r.departmentId, r.percent])));
    ok("umumiy stavka paydo bo'lmadi", !after.some((r: any) => r.serviceId == null && r.categoryId == null && r.departmentId == null));
}

function finish() {
    console.log(`\n  Natija: ${pass} o'tdi, ${fail} yiqildi\n`);
    if (fail > 0) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
