/* Kalit sahifasi (key-page/) va admin parolini tiklash — sof qismlar (2026-11-28).

   ASOSIY SAVOL: telefondagi sahifa chiqargan kalit server tekshiradigan
   kalit bilan AYNAN bir xilmi. Sahifa SHA-256 va PBKDF2 ni sof JS da
   qayta yozgan (faylda crypto.subtle bo'lmasligi mumkin) — bitta bit
   farq qilsa, mijozga berilgan kalit «noto'g'ri» chiqadi. */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import crypto from 'crypto';
import { generateExpectedKey, generateRecoveryKey } from '../licenseService';
import { isLocalMachineRequest } from '../adminRecovery';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const make = require('../../key-page/make.cjs');

const template = fs.readFileSync(path.join(__dirname, '..', '..', 'key-page', 'template.html'), 'utf8');
/* Sahifa skriptining hisoblash qismi (interfeysdan oldingi hammasi) */
const script = template.split('<script>')[1].split('/* ───────── Interfeys')[0];

function loadPage(payload: unknown) {
    const ctx: any = { TextEncoder, TextDecoder, setTimeout, Uint8Array, Int32Array, JSON, Math, Array, String, parseInt };
    vm.createContext(ctx);
    vm.runInContext(script.replace('/*__PAYLOAD__*/null', JSON.stringify(payload)) +
        ';globalThis.__api = { unlock, licenseKey, recoveryKey, sha256, hex, enc };', ctx);
    return ctx.__api;
}

const HWID = 'HWID-0123456789ABCDEF';

describe('kalit sahifasi', () => {
    const salts = make.readSalts();
    /* Kam takrorlash — sinov tez bo'lsin; sxema bir xil, son PAYLOAD.it dan o'qiladi */
    const payload = make.encrypt('Sinov2026', JSON.stringify(salts), 2000);
    const page = loadPage(payload);

    it("sof JS SHA-256 node bilan bir xil", () => {
        /* Blok chegaralari: 55/56, 63/64, 119/120 — to'ldirish xatosi aynan shu yerda chiqadi */
        const lengths = [0, 1, 54, 55, 56, 57, 63, 64, 65, 118, 119, 120, 183, 200];
        for (const s of [...lengths.map(n => 'x'.repeat(n)), 'abc', "o'zbek ✓"]) {
            expect(page.hex(page.sha256(page.enc(s)))).toBe(crypto.createHash('sha256').update(s, 'utf8').digest('hex'));
        }
    });

    it("to'g'ri parol — tuzlar ochiladi; noto'g'risi — null", async () => {
        expect(await page.unlock('Sinov2026')).toEqual(salts);
        expect(await page.unlock('Sinov2027')).toBeNull();
    });

    it('sahifa kalitlari server kalitlari bilan aynan bir xil', async () => {
        const s = await page.unlock('Sinov2026');
        expect(page.licenseKey(HWID, s.l)).toBe(generateExpectedKey(HWID));
        expect(page.recoveryKey(HWID, s.r)).toBe(generateRecoveryKey(HWID));
        expect(generateRecoveryKey(HWID)).not.toBe(generateExpectedKey(HWID).slice(0, 20));
    });

    it('shablonda maxfiy tuz ochiq holda yo\'q', () => {
        expect(template).not.toContain(salts.l);
        expect(template).not.toContain(salts.r);
        expect(template).toContain('/*__PAYLOAD__*/null');
    });

    it('sahifa paroli qoidasi', () => {
        expect(make.checkPassword('qisqa1')).toMatch(/kamida/);
        expect(make.checkPassword('12345678')).toMatch(/raqam/);
        expect(make.checkPassword('parol bor1')).toMatch(/lotin/);
        expect(make.checkPassword('Sinov2026')).toBeNull();
    });
});

describe('tiklash faqat shu kompyuterdan', () => {
    const req = (ip: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress: ip }, headers });
    it('loopback — ruxsat', () => {
        expect(isLocalMachineRequest(req('127.0.0.1'))).toBe(true);
        expect(isLocalMachineRequest(req('::1'))).toBe(true);
        expect(isLocalMachineRequest(req('::ffff:127.0.0.1'))).toBe(true);
    });
    it('tarmoqdagi kompyuter va tunnel — rad', () => {
        expect(isLocalMachineRequest(req('192.168.1.20'))).toBe(false);
        expect(isLocalMachineRequest(req('127.0.0.1', { 'cf-connecting-ip': '1.2.3.4' }))).toBe(false);
        expect(isLocalMachineRequest(req(''))).toBe(false);
    });
});
