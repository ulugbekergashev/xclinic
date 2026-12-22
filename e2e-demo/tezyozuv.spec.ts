/* NAMOYISH NUSXASIDA: KLINIKANING 2026-12-21 SO'ROVLARI.
 *
 *   1. Laboratoriya va Diagnostikada «Bemor qo'shish» — «Bemorlar» ga o'tmasdan:
 *      qidiruv topmasa, yozilgan ism bilan yangi bemor shu oynada yoziladi.
 *   2. Yangi bemorga ism, familiya va telefon yetadi — jins shart emas va
 *      «Erkak»/«Ayol» deb taxmin qilinmaydi.
 *   3. Proba olindi → darhol «Natija kiritish» → «Natijani chop etish»; «24 soat» yo'q.
 *   4. Kassada o'tgan kunning to'lovi ham o'chadi — qatordagi axlat qutisi bilan.
 * 2026-12-22 (DentaCRM'dagi kabi):
 *   5. «Bugun» sarlavhasida «Bemor qo'shish»: familiya, ism, telefon → Saqlash, qabulsiz.
 *   6. Qidiruv topmagan ism yoki raqam yangi bemor formasiga o'zi tushadi.
 * Backendli tekshiruv — backend/tests/api/{validation,labverify,paycorrect}.ts.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};

test.use({ viewport: { width: 1366, height: 768 } });

test('Demo: laboratoriyada yangi bemor → proba → natija darhol', async ({ page }) => {
    await go(page, '/lab');
    await page.getByRole('button', { name: /^Bemor qo'shish$/ }).click();
    const modal = page.getByRole('dialog', { name: 'Bemorni tahlilga yozish' });
    await modal.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Tezyozuv Laziz');
    await modal.getByRole('button', { name: /Bazada topilmadi.*Tezyozuv Laziz/ }).click();

    /* Yozilgani qayta yozilmaydi */
    await expect(modal.getByPlaceholder('Familiya', { exact: true })).toHaveValue('Tezyozuv');
    await expect(modal.getByPlaceholder('Ism', { exact: true })).toHaveValue('Laziz');
    await modal.getByLabel('Telefon').fill('901112233');
    await expect(modal).not.toContainText(/\d+ soat/);
    await modal.getByRole('checkbox').first().check();
    await modal.getByRole('button', { name: /^Yaratish$/ }).click();
    await expect(modal).toHaveCount(0, { timeout: 10_000 });

    const line = page.locator('section[aria-labelledby="lab-line-title"]');
    await line.getByRole('button', { name: 'Tezyozuv Laziz: Olindi' }).click();
    await expect(line).not.toContainText(/qoldi/);
    await line.getByRole('button', { name: 'Tezyozuv Laziz: Natija kiritish' }).click();

    const results = page.locator('div.fixed.inset-0').filter({ hasText: 'Natijalarni saqlash' });
    await expect(results.getByText('Jins ko\'rsatilmagan')).toBeVisible({ timeout: 10_000 });
    await expect(results.getByRole('button', { name: 'Natijani chop etish' })).toHaveCount(0);
    const inputs = results.locator('tbody input');
    const n = await inputs.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) await inputs.nth(i).fill('5');
    await results.getByRole('button', { name: 'Natijalarni saqlash' }).click();
    await expect(results.getByRole('button', { name: 'Natijani chop etish' })).toBeVisible({ timeout: 10_000 });
    await results.getByRole('button', { name: /^Yopish$/ }).click();
    await expect(line.getByRole('button', { name: 'Tezyozuv Laziz: Natija kiritish' })).toHaveCount(0);
    await expect(line.locator('li', { hasText: 'Tezyozuv Laziz' })).toBeVisible();
});

test("Demo: diagnostikada yangi bemor to'g'ridan-to'g'ri qo'shiladi", async ({ page }) => {
    await go(page, '/diagnostics');
    await page.getByRole('button', { name: /^Bemor qo'shish$/ }).click();
    const modal = page.getByRole('dialog', { name: 'Bemorni tekshiruvga yozish' });
    /* Bazadagi bemor qidiruvdan topiladi */
    await modal.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Rahimova');
    await expect(modal.getByRole('button', { name: /Rahimova/ }).first()).toBeVisible({ timeout: 10_000 });
    /* Bazada yo'q raqam — telefon maydoniga tushadi */
    await modal.getByPlaceholder('Ism, telefon yoki karta raqami').fill('907776655');
    await modal.getByRole('button', { name: /Bazada topilmadi/ }).click();
    await expect(modal.getByLabel('Telefon')).toHaveValue('907776655');
    await modal.getByPlaceholder('Familiya', { exact: true }).fill('Tezdiag');
    await modal.getByPlaceholder('Ism', { exact: true }).fill('Nodira');
    const service = modal.locator('#study-service');
    await service.selectOption({ index: 1 });
    await modal.locator('button.bg-primary-600').last().click();
    await expect(modal).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('main')).toContainText('Tezdiag Nodira');
});

test("Demo: Bemorlar — uchta maydon yetadi, jins taxmin qilinmaydi", async ({ page }) => {
    await go(page, '/patients');
    await page.getByRole('button', { name: /^Bemor qo'shish$/ }).first().click();
    const form = page.getByRole('dialog');
    await expect(form.locator('input[name="dob"]')).toHaveCount(0);
    await form.locator('input[name="lastName"]').fill('Uchmaydon');
    await form.locator('input[name="firstName"]').fill('Sinov');
    await form.locator('input[name="phone"]').fill('901234599');
    await form.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(form).toHaveCount(0, { timeout: 10_000 });

    await page.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Uchmaydon');
    /* Server javob berguncha «topilmadi» chiqmaydi — bor bemor ikkinchi marta yozilmasin */
    expect(await page.getByText(/bo'yicha bemor topilmadi/).count()).toBe(0);
    await page.locator('tbody tr', { hasText: 'Uchmaydon' }).click();
    const card = page.locator('section[aria-labelledby="pt-name"]');
    await expect(card).toContainText('Uchmaydon Sinov', { timeout: 10_000 });
    await expect(card).not.toContainText(/Erkak|Ayol/);
});

test("Demo: kassada o'tgan kunning to'lovi o'chadi", async ({ page }) => {
    await go(page, '/finance');
    const paidTab = page.getByRole('tab', { name: /^To'langanlar/ });
    const removers = page.getByRole('button', { name: /: To'lovni o'chirish$/ });
    /* To'lovi bor eng yaqin o'tgan kun */
    let found = false;
    for (let i = 0; i < 10 && !found; i++) {
        await page.getByRole('button', { name: /Oldingi kun/ }).first().click();
        await page.waitForTimeout(300);
        if (await paidTab.count()) await paidTab.click();
        found = await removers.count() > 0;
    }
    expect(found, "o'tgan kunda to'lov bor").toBe(true);
    const before = await removers.count();
    await removers.first().click();
    const confirm = page.getByRole('dialog', { name: /To'lovni o'chirish/ });
    await expect(confirm).toContainText(/kungi to'lov o'chiriladi: o'sha kunning kassasidan [\d\s]+ so'm ayiriladi/);
    await confirm.getByRole('button', { name: /^To'lovni o'chirish$/ }).click();
    await expect(page.getByText("To'lov o'chirildi")).toBeVisible({ timeout: 10_000 });
    await expect(removers).toHaveCount(before - 1, { timeout: 10_000 });
});

test("Demo: Bugun — «Bemor qo'shish», uch maydon va Saqlash, qabul ochilmaydi", async ({ page }) => {
    await go(page, '/reception');
    await page.locator('main').getByRole('button', { name: "Bemor qo'shish", exact: true }).click();
    const form = page.getByRole('dialog', { name: "Yangi bemor qo'shish" });
    /* Kursor darhol Familiyada — sichqonchasiz yozish mumkin */
    await expect(form.locator('input[name="lastName"]')).toBeFocused();
    await form.locator('input[name="lastName"]').fill('Tezkor');
    await form.locator('input[name="firstName"]').fill('Bahrom');
    await form.locator('input[name="phone"]').fill('901230011');
    await form.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(form).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByText('Bemor saqlandi: Tezkor Bahrom')).toBeVisible({ timeout: 10_000 });
    /* Qabul oynasi ochilmaydi — registrator shu ekranda qoladi */
    await expect(page.getByRole('dialog', { name: 'Yangi qabul' })).toHaveCount(0);

    await page.locator('aside, nav').getByRole('link', { name: /^Bemorlar$/ }).first().click();
    await page.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Tezkor Bahrom');
    await expect(page.locator('tbody tr', { hasText: 'Tezkor Bahrom' })).toHaveCount(1, { timeout: 10_000 });
});

test("Demo: qidiruv topmagan ism yangi bemor formasiga o'zi tushadi", async ({ page }) => {
    /* «Yangi qabul» ichida: saqlangach qabul shu bemorga ochiladi */
    await go(page, '/reception');
    await page.getByRole('button', { name: /^Yangi qabul$/ }).click();
    const intake = page.getByRole('dialog', { name: 'Yangi qabul' });
    await intake.getByPlaceholder(/JSHSHIR/).fill('Toldirilgan Odil');
    await expect(intake.getByText('Topilmadi.')).toBeVisible({ timeout: 10_000 });
    await intake.getByRole('button', { name: "Yangi bemor qo'shish" }).click();
    const form = page.getByRole('dialog', { name: "Yangi bemor qo'shish" });
    await expect(form.locator('input[name="lastName"]')).toHaveValue('Toldirilgan');
    await expect(form.locator('input[name="firstName"]')).toHaveValue('Odil');
    await expect(form.locator('input[name="phone"]')).toBeFocused();
    await form.locator('input[name="phone"]').fill('901230022');
    await form.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(form).toHaveCount(0, { timeout: 10_000 });
    await expect(intake).toContainText('Toldirilgan Odil');

    /* «Bemorlar»: raqam yozilsa — telefon maydoniga. Sarlavhadagi tugma ham shunday */
    await go(page, '/patients');
    await page.getByPlaceholder('Ism, telefon yoki karta raqami').fill('905556677');
    await expect(page.getByText(/bo'yicha bemor topilmadi/)).toBeVisible({ timeout: 10_000 });
    await page.locator('main').getByRole('button', { name: "Bemor qo'shish", exact: true }).first().click();
    const form2 = page.getByRole('dialog', { name: "Yangi bemor qo'shish" });
    await expect(form2.locator('input[name="phone"]')).toHaveValue('905556677');
    await expect(form2.locator('input[name="lastName"]')).toHaveValue('');
});
