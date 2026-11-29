/* NAMOYISH NUSXASIDA: XATO TO'LOVNI TUZATISH (2026-11-28).
 *
 * Egasi: «to'lovni noto'g'ri qilsam, o'zgartirib bo'lmaydi». Endi kassadagi
 * chek qatorida «Tuzatish»: usulni o'zgartirish (Naqd → Karta) va bekor
 * qilish (chek yo'qoladi). Backendli tekshiruv — backend/tests/api/paycorrect.ts.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};
const mutePrint = (page: Page) =>
    page.context().addInitScript(() => { window.print = () => { /* sinov */ }; });

test("Demo: kassada xato to'lov — usul tuzatiladi, keyin bekor qilinadi", async ({ page }) => {
    await mutePrint(page);
    await go(page, '/finance');

    /* Bemorsiz tez to'lov — naqd */
    await page.getByRole('button', { name: /^To'lov qo'shish$/ }).click();
    const pay = page.getByRole('dialog');
    await pay.getByRole('button', { name: /\d[\d\s]*$/ }).first().click();
    await pay.getByRole('button', { name: /^To'lovni qabul qilish$/ }).click();
    await expect(pay.getByText("To'lov qabul qilindi")).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: /^To'langanlar/ }).click();
    const row = page.locator('li').filter({ has: page.getByRole('button', { name: 'Tuzatish' }) }).first();
    await expect(row).toBeVisible({ timeout: 10_000 });
    await expect(row).toContainText('Naqd');

    /* 1. Usul: Naqd → Karta */
    await row.getByRole('button', { name: 'Tuzatish' }).click();
    const fix = page.getByTestId('payment-fix');
    await fix.getByRole('button', { name: /To'lov usuli noto'g'ri/ }).click();
    await fix.getByRole('button', { name: /^Karta/ }).click();
    await expect(fix.getByText(/naqd .* kamayadi/i)).toBeVisible();
    await fix.getByRole('button', { name: /^Saqlash: Karta/ }).click();
    await expect(page.getByText(/To'lov usuli o'zgartirildi/)).toBeVisible({ timeout: 10_000 });
    await expect(row).toContainText('Karta');

    /* 2. Bekor qilish — ikki marta bosilgan */
    const before = await page.getByRole('button', { name: 'Tuzatish' }).count();
    await row.getByRole('button', { name: 'Tuzatish' }).click();
    await fix.getByRole('button', { name: /To'lovni bekor qilish/ }).click();
    await fix.getByRole('button', { name: 'Ikki marta bosildi' }).click();
    await expect(fix.getByRole('checkbox', { name: /Xizmatni ham olib tashlash/ })).toBeChecked();
    await fix.getByRole('button', { name: /^To'lovni bekor qilish$/ }).click();
    await expect(fix.getByRole('status')).toContainText("To'lov bekor qilindi", { timeout: 10_000 });
    await fix.getByRole('button', { name: /^Yopish$/ }).click();
    await expect(page.getByRole('button', { name: 'Tuzatish' })).toHaveCount(before - 1, { timeout: 10_000 });
});
