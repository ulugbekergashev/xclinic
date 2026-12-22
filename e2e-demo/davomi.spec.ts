/* NAMOYISH NUSXASIDA: KLINIKANING 2026-12-22 SO'ROVLARI (Maruf aka).
 *
 *   1. «Davomi»: o'tgan safar koronkaga o'lcham olingan va puli yozilgan.
 *      Bugun sementlash — o'sha xizmat tanlansa dastur so'raydi: «Davomi»
 *      (kassaga qo'shilmaydi) yoki «Yangi ish» (narxi bilan). Kalendar
 *      yozuvida ham shu tanlov bor.
 *   2. Shifokor ulushini berish: qanchasi naqd, qanchasi Click — bir oynada.
 *
 * Backendli tekshiruv — backend/tests/api/{continuation,hr}.ts.
 */
import { test, expect, Page } from '@playwright/test';
import { openVisitInCard } from '../e2e/helpers';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};

const isoDaysAgo = (n: number) => new Date(Date.now() + 5 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split('-').reverse().join('.');

test.use({ viewport: { width: 1366, height: 768 } });

test("Demo: o'tgan safar puli yozilgan xizmat — «Davomi» kassaga qo'shilmaydi, kalendarda ham", async ({ page }) => {
    /* Uch ekranli uzun oqim: band kompyuterda 60 soniya kam */
    test.setTimeout(120_000);
    /* 1. O'tgan safar: yangi bemor, stomatologiya, xizmat — o'tgan sanaga */
    await go(page, '/reception');
    await page.getByRole('button', { name: /^Yangi qabul$/ }).click();
    const intake = page.getByRole('dialog', { name: 'Yangi qabul' });
    await intake.getByPlaceholder(/JSHSHIR/).fill('Davomiy Viktor');
    await intake.getByRole('button', { name: "Yangi bemor qo'shish" }).click();
    const form = page.getByRole('dialog', { name: "Yangi bemor qo'shish" });
    await form.locator('input[name="phone"]').fill('901239988');
    await form.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(form).toHaveCount(0, { timeout: 10_000 });
    await expect(intake).toContainText('Davomiy Viktor');

    await intake.locator('#rc-dept').selectOption({ label: 'Stomatologiya' });
    const docSel = intake.locator('#rc-doctor');
    await expect(docSel.locator('option').nth(1)).toBeAttached({ timeout: 10_000 });
    await docSel.selectOption({ index: 1 });
    const svcSel = intake.locator('#rc-service');
    await expect(svcSel.locator('option').nth(2)).toBeAttached({ timeout: 10_000 });
    /* Konsultatsiyadan keyingi — haqiqiy ish (plomba, koronka…) */
    await svcSel.selectOption({ index: 2 });
    const svcName = (await svcSel.locator('option:checked').innerText()).split(' — ')[0].trim();
    await intake.getByTestId('visit-date-toggle').click();
    const past = isoDaysAgo(10);
    await intake.getByTestId('visit-date').fill(past);
    const openBtn = intake.getByRole('button', { name: 'Qabulni ochish', exact: true });
    await expect(openBtn).toContainText(/Qabulni ochish — /);
    await openBtn.click();
    await expect(intake).toHaveCount(0, { timeout: 10_000 });

    /* 2. Bugun: bemor kartasida qabul, o'sha xizmat. Ilova ICHIDA o'tiladi:
       demoda qabullar sahifa qayta yuklansa yo'qoladi. */
    await page.locator('aside, nav').getByRole('link', { name: /^Bemorlar$/ }).first().click();
    await page.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Davomiy Viktor');
    await page.locator('tbody tr', { hasText: 'Davomiy Viktor' }).first().click();
    await page.waitForTimeout(2000);
    const patientUrl = page.url();
    const sheet = page.locator('section[aria-labelledby="visit-title"]');
    if (await page.getByRole('button', { name: /^Qabul ochish/ }).count()) await openVisitInCard(page, 'Stomatologiya');
    await expect(sheet.getByRole('heading', { name: 'Tayinlovlar' })).toBeVisible({ timeout: 15_000 });

    await sheet.getByRole('button', { name: /^Xizmat$/ }).click();
    const box = page.getByRole('group', { name: "Xizmat qo'shish" });
    const tile = box.getByRole('button', { name: new RegExp(`^${svcName}`) }).first();
    await tile.click();
    const ask = box.getByRole('group', { name: 'Bu xizmat bemorga oldin yozilgan' });
    await expect(ask).toBeVisible({ timeout: 10_000 });
    await expect(ask).toContainText(dmy(past));
    await expect(ask.getByRole('button', { name: /^Yangi ish — [\d\s]+ so'm$/ })).toBeVisible();

    /* «Yangi ish» — avvalgidek: stomatologiyada tish xaritasi ochiladi */
    await ask.getByRole('button', { name: /^Yangi ish/ }).click();
    await expect(box.getByRole('group', { name: "Yuqori jag'" })).toBeVisible();
    await expect(ask).toHaveCount(0);
    await box.getByRole('button', { name: /^Bekor qilish$/ }).first().click();

    /* «Davomi» — ish yoziladi, kassaga qo'shilmaydi */
    await tile.click();
    await ask.getByRole('button', { name: /^Davomi — kassaga qo'shilmaydi/ }).click();
    await expect(page.getByText("Davomi yozildi — kassaga qo'shilmadi").first()).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(sheet).toContainText(`— davomi (${dmy(past)})`, { timeout: 10_000 });

    /* 3. Kalendar yozuvi: o'sha xizmat tanlansa — davomi belgisi */
    const cardRoute = new URL(patientUrl).hash.slice(1).split('?')[0];
    expect(cardRoute).toMatch(/^\/patients\/./);
    await page.evaluate(h => { window.location.hash = h; }, `#${cardRoute}?book=1`);
    const appt = page.getByRole('dialog', { name: /^Yangi Qabul$/ });
    await expect(appt).toBeVisible({ timeout: 15_000 });
    await appt.getByLabel('Muolaja turi').selectOption({ label: svcName });
    const mark = appt.getByRole('group', { name: 'Bu xizmat bemorga oldin yozilgan' });
    await expect(mark).toBeVisible({ timeout: 10_000 });
    await expect(mark).toContainText(dmy(past));
    await expect(mark.getByRole('radio', { name: /^Yangi ish/ })).toBeChecked();
    await mark.getByRole('radio', { name: /^Davomi/ }).check();
    await appt.getByRole('button', { name: /^Band qilish$/ }).click();
    await expect(appt).toHaveCount(0, { timeout: 10_000 });
});

test("Demo: ulushni berish — naqd va Click bo'lib, biri yozilsa ikkinchisi to'ladi", async ({ page }) => {
    await go(page, '/staff?tab=payroll');
    const give = page.getByRole('button', { name: /^Berish · [\d\s]+$/ }).first();
    await expect(give, "demoda bugun beriladigan ulush bo'lishi kerak").toBeVisible({ timeout: 15_000 });
    const total = Number((await give.innerText()).replace(/\D/g, ''));
    await give.click();

    const dlg = page.getByRole('dialog', { name: /berilsinmi\?$/ });
    await expect(dlg).toBeVisible();
    const cash = dlg.getByLabel('Naqd', { exact: true });
    const click = dlg.getByLabel('Click / Payme');
    await expect(cash).toHaveValue(String(total));
    await expect(click).toHaveValue('0');

    const clickPart = Math.floor(total / 3);
    await click.fill(String(clickPart));
    await expect(cash).toHaveValue(String(total - clickPart));
    /* Jamidan ortiq yozib bo'lmaydi */
    await cash.fill(String(total + 1000));
    await expect(cash).toHaveValue(String(total));
    await expect(click).toHaveValue('0');
    await click.fill(String(clickPart));
    await expect(dlg).toContainText(/Naqd: .* \+ Click: /);

    await dlg.getByRole('button', { name: /^Berish$/ }).click();
    await expect(dlg).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByText(/ — berildi$/).first()).toBeVisible({ timeout: 10_000 });
});
