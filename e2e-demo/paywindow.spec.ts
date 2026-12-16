/* NAMOYISH NUSXASIDA: TO'LOV OYNASI — TURLAR, CHEGIRMA, IKKI USUL, QAYTIM (2026-11-28).
 *
 * Egasi DentaCRM'dagi to'lovni yoqtirdi: to'lov turlari ro'yxati, chegirma,
 * bir necha usul. Bu yerda — o'shalarning eng yaxshisi, yangi majburiy
 * qadamsiz: oddiy to'lov ilgarigidek ikki bosish.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};
const mutePrint = (page: Page) =>
    page.context().addInitScript(() => { window.print = () => { /* sinov */ }; });

test("Demo: Sozlamalarda «Humo terminal» yoqiladi, kassada chegirma va ikki usul bilan to'lanadi", async ({ page }) => {
    await mutePrint(page);

    /* 1. Sozlamalar → Umumiy → To'lov turlari */
    await go(page, '/settings');
    await page.getByRole('button', { name: /^Umumiy$/ }).click();
    const humo = page.getByRole('checkbox', { name: /Humo terminal/ });
    await expect(humo).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('checkbox', { name: /^Naqd/ })).toBeDisabled();
    await humo.check();
    const card = page.locator('div.p-6').filter({ has: humo });
    await card.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(page.getByText("To'lov turlari saqlandi")).toBeVisible({ timeout: 10_000 });

    /* 2. Kassa → To'lov qo'shish */
    await go(page, '/finance');
    await page.getByRole('button', { name: /^To'lov qo'shish$/ }).click();
    const modal = page.getByRole('dialog');
    /* Avval xizmat — keyin to'lov bloki chiqadi */
    await modal.getByRole('button', { name: /\d[\d\s]*$/ }).first().click();
    const methods = modal.getByRole('group', { name: 'Qanday olindi' });
    await expect(methods.getByRole('button', { name: 'Humo terminal' })).toBeVisible();
    const gross = Number((await modal.getByTestId('pay-net').innerText()).replace(/\D/g, ''));
    expect(gross).toBeGreaterThan(20_000);

    /* Chegirma 10% — DentaCRM'dagi kabi doim ko'rinib turadi (Foiz / Summa) */
    await modal.getByRole('button', { name: '10%' }).click();
    const net = Math.round(gross * 0.9);
    await expect(modal.getByTestId('pay-net')).toHaveText(new RegExp(String(net).replace(/\B(?=(\d{3})+(?!\d))/g, '\\s?')));

    /* Asosiy — Humo, ikkinchisi — Naqd 10 000 */
    await methods.getByRole('button', { name: 'Humo terminal' }).click();
    await expect(methods.getByRole('button', { name: 'Humo terminal' })).toHaveAttribute('aria-pressed', 'true');
    await modal.getByRole('button', { name: /Boshqa usul qo'shish/ }).click();
    await modal.getByRole('combobox', { name: 'Ikkinchi usul' }).selectOption({ label: 'Naqd' });
    await modal.getByRole('textbox', { name: 'Ikkinchi usul summasi' }).fill('10000');
    await expect(modal).toContainText(/Humo terminal: [\d\s]+ \+ Naqd: 10\s?000/);

    /* Naqd qismi uchun «Berdi» — qaytim */
    await modal.getByRole('textbox', { name: 'Berdi' }).fill('20000');
    await expect(modal.getByText('Qaytim')).toBeVisible();
    await expect(modal.getByRole('status').filter({ hasText: 'Qaytim' })).toContainText(/10\s?000/);

    await modal.getByRole('button', { name: /^(To'lovni|\d[\d\s]*) qabul qilish$/ }).click();
    await expect(modal.getByText("To'lov qabul qilindi")).toBeVisible({ timeout: 15_000 });
    await expect(modal).toContainText('Humo terminal + Naqd');
    await page.keyboard.press('Escape');

    /* Kassada ikkala chek — aniq nomi bilan */
    await page.getByRole('tab', { name: /^To'langanlar/ }).click();
    await expect(page.getByText(/Humo terminal/).first()).toBeVisible({ timeout: 10_000 });
});
