/* NAMOYISH NUSXASIDA: TO'LOVNI TUZATISH — DentaCRM'dagi kabi (2026-11-29).
 *
 * Egasi: «to'lov qilgandan keyin edit ham yo'q». Endi:
 *   · to'lovdan keyin chek oynasining o'zida «Tuzatish»;
 *   · kassadagi har bir chek qatorida «Tuzatish» — summa va usul bitta oynada;
 *   · «To'lovni o'chirish» — bugungi chek.
 * Backendli tekshiruv — backend/tests/api/paycorrect.ts.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};
const mutePrint = (page: Page) =>
    page.context().addInitScript(() => { window.print = () => { /* sinov */ }; });

test("Demo: to'lovdan keyin chek oynasida va kassada — summa, usul, o'chirish", async ({ page }) => {
    await mutePrint(page);
    await go(page, '/finance');

    /* Bemorsiz tez to'lov — naqd 50 000 (Konsultatsiya) */
    await page.getByRole('button', { name: /^To'lov qo'shish$/ }).click();
    const pay = page.getByRole('dialog').first();
    await pay.getByRole('button', { name: /Konsultatsiya/ }).first().click();
    await pay.getByRole('button', { name: /^(To'lovni|\d[\d\s]*) qabul qilish$/ }).click();
    await expect(pay.getByText("To'lov qabul qilindi")).toBeVisible({ timeout: 15_000 });

    /* 1. Chek oynasining o'zida «Tuzatish» — usulni Karta qilamiz */
    await pay.getByRole('button', { name: /^Tuzatish/ }).click();
    let fix = page.getByTestId('payment-fix');
    await expect(fix.getByLabel("Summa, so'm")).toHaveValue(/50\s?000/);
    await fix.getByRole('group', { name: "To'lov usuli" }).getByRole('button', { name: /^Karta/ }).click();
    await expect(fix.getByText(/naqd .* kamayadi/i)).toBeVisible();
    await fix.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(page.getByText("To'lov tuzatildi").last()).toBeVisible({ timeout: 10_000 });

    /* 2. Kassa qatorida — summani o'zgartiramiz */
    await page.getByRole('tab', { name: /^To'langanlar/ }).click();
    const row = page.locator('li').filter({ hasText: 'Konsultatsiya' }).filter({ has: page.getByRole('button', { name: 'Tuzatish' }) }).first();
    await expect(row).toContainText('Karta');
    await row.getByRole('button', { name: 'Tuzatish' }).click();
    fix = page.getByTestId('payment-fix');
    await fix.getByLabel("Summa, so'm").fill('40000');
    await fix.getByRole('button', { name: /^Saqlash$/ }).click();
    await expect(page.getByText("To'lov tuzatildi").last()).toBeVisible({ timeout: 10_000 });
    await expect(row).toContainText(/40\s?000/);

    /* 3. O'chirish */
    const before = await page.getByRole('button', { name: 'Tuzatish' }).count();
    await row.getByRole('button', { name: 'Tuzatish' }).click();
    await page.getByTestId('payment-fix').getByRole('button', { name: /To'lovni o'chirish/ }).click();
    /* Tasdiq oynasi — o'z nomi bilan (DOM da u to'lov oynasidan oldin turadi) */
    await page.getByRole('dialog', { name: /To'lovni o'chirish/ }).getByRole('button', { name: /^To'lovni o'chirish$/ }).click();
    await expect(page.getByText("To'lov o'chirildi")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Tuzatish' })).toHaveCount(before - 1, { timeout: 10_000 });
});
