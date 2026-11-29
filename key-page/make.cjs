/**
 * SOTUVCHI VOSITASI — telefon uchun kalit sahifasi (2026-11-28, dentalocal'dagi kabi).
 *
 * Machine ID → aktivatsiya kaliti yoki admin parolini tiklash kaliti.
 * `backend/scripts/generateKey.ts` bilan AYNAN bir xil kalit chiqaradi, faqat
 * terminal o'rniga bitta HTML fayl: telefonda, internetsiz ochiladi.
 *
 * Maxfiy tuzlar `backend/licenseService.ts` dan o'qiladi va siz tanlagan parol
 * bilan shifrlanib (PBKDF2-HMAC-SHA256, 300 000 marta) faylga joylanadi.
 * Parolsiz bu fayldan kalit chiqarib bo'lmaydi.
 *
 * Ishga tushirish: KALIT_SAHIFASI.bat   (yoki: node key-page/make.cjs [chiqish-fayli])
 * Sinov uchun parolni muhit o'zgaruvchisi bilan berish mumkin:
 *   KEY_PAGE_PASSWORD=... node key-page/make.cjs out.html
 *
 * Bu papka dasturga (exe) va demo saytga TUSHMAYDI: electron-builder faqat
 * dist/, electron-main/, public/, backend/dist-bundle/ ni oladi.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const readline = require('readline');

const ITERATIONS = 300000;
const MIN_LENGTH = 8;

const root = path.join(__dirname, '..');
const outFile = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(os.homedir(), 'Desktop', 'XClinic-kalit.html');

function readSalts() {
    const src = fs.readFileSync(path.join(root, 'backend', 'licenseService.ts'), 'utf8');
    const pick = (name) => {
        const m = src.match(new RegExp(`const ${name} = '([^']+)';`));
        if (!m) throw new Error(`backend/licenseService.ts ichida ${name} topilmadi`);
        return m[1];
    };
    return { l: pick('SECRET_SALT'), r: pick('RECOVERY_SALT') };
}

/** Sahifadagi unlock() bilan bir xil sxema: PBKDF2 → HMAC oqimi bilan XOR → HMAC belgi */
function encrypt(password, plain, iterations = ITERATIONS) {
    const salt = crypto.randomBytes(16);
    const dk = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, 32, "sha256");
    const pt = Buffer.from(plain, 'utf8');
    const ct = Buffer.alloc(pt.length);
    for (let off = 0, n = 0; off < pt.length; off += 32, n++) {
        const ks = crypto.createHmac('sha256', dk).update(Buffer.concat([Buffer.from('enc'), Buffer.from([n])])).digest();
        for (let i = 0; i < 32 && off + i < pt.length; i++) ct[off + i] = pt[off + i] ^ ks[i];
    }
    const macKey = crypto.createHmac('sha256', dk).update('mac').digest();
    const tag = crypto.createHmac('sha256', macKey).update(ct).digest();
    return { v: 1, it: iterations, s: salt.toString('hex'), c: ct.toString('hex'), t: tag.toString('hex') };
}

let rl = null;
function ask(question) {
    if (!rl) rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    return new Promise((resolve) => rl.question(question, resolve));
}

function checkPassword(pw) {
    if (pw.length < MIN_LENGTH) return `Parol kamida ${MIN_LENGTH} ta belgi bo'lsin.`;
    // Faqat lotin harflari, raqam va oddiy belgilar: Windows konsoli va telefon klaviaturasi bir xil yozishi uchun
    if (!/^[\x21-\x7e]+$/.test(pw)) return "Parolda faqat lotin harflari, raqamlar va belgilar bo'lsin (bo'shliq va kirill harflarisiz).";
    if (/^\d+$/.test(pw)) return "Faqat raqamdan iborat parol oson topiladi — kamida bitta harf qo'shing.";
    return null;
}

async function main() {
    const salts = readSalts();
    let password = process.env.KEY_PAGE_PASSWORD || '';
    if (password) {
        const problem = checkPassword(password);
        if (problem) { console.error(problem); process.exit(1); }
    } else {
        console.log('\n======================================================');
        console.log('   XClinic — telefon uchun kalit sahifasi');
        console.log('======================================================\n');
        console.log(`Sahifani ochish uchun parol o'ylab toping (kamida ${MIN_LENGTH} ta belgi, harf + raqam).`);
        console.log("Bu parolni eslab qoling: u hech qayerda saqlanmaydi, unutsangiz sahifani qaytadan yaratasiz.\n");
        for (;;) {
            password = (await ask('Parol: ')).trim();
            const problem = checkPassword(password);
            if (problem) { console.log('  ' + problem + '\n'); continue; }
            const again = (await ask('Parolni takrorlang: ')).trim();
            if (again !== password) { console.log('  Parollar bir xil emas.\n'); continue; }
            break;
        }
        rl.close();
    }

    const payload = encrypt(password, JSON.stringify(salts));
    const template = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
    const marker = '/*__PAYLOAD__*/null';
    if (!template.includes(marker)) throw new Error('template.html ichida PAYLOAD belgisi topilmadi');
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, template.replace(marker, JSON.stringify(payload)), 'utf8');

    console.log('\nTayyor: ' + outFile);
    console.log("Bu faylni telefoningizga yuboring (masalan Telegram'da \"Saqlangan xabarlar\"ga) va brauzerda oching.");
    console.log("Faylni boshqalarga bermang: parol himoya qiladi, lekin maxfiy so'z baribir uning ichida.\n");
}

if (require.main === module) {
    main().catch((err) => { console.error('Xatolik: ' + err.message); process.exit(1); });
}

module.exports = { encrypt, readSalts, checkPassword, ITERATIONS };
