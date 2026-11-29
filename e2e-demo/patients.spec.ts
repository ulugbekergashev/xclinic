/* NAMOYISH NUSXASIDA: BEMORLAR RO'YXATI va KARTA SARLAVHASI (2026-11-28).
 *
 *   · Bitta asboblar qatori, ostida Hammasi · Yangi · Qarzdorlar (soni bilan).
 *   · «Qarzdorlar» soni = filtrdan keyingi qatorlar soni = qizil summali qatorlar.
 *     Ilgari ikki karta (6 va 10) bitta ro'yxatni ochardi.
 *   · Jadval 1366 kenglikda yon tomonga surilmaydi; xom «ID: …» yo'q.
 *   · Qator amallari «⋯» da, matn bilan; karta sarlavhasidagi kam
 *     ishlatiladigan amallar ham «Yana» menyusida.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};

test.use({ viewport: { width: 1366, height: 768 } });

test('Demo: Bemorlar ro\'yxati — filtrlar, qarz ustuni, qator menyusi', async ({ page }) => {
    await go(page, '/patients');
    const main = page.locator('main');

    await expect(page.getByRole('heading', { level: 1, name: 'Bemorlar' })).toBeAttached();
    await expect(main.getByPlaceholder('Ism, telefon yoki karta raqami')).toBeVisible();
    await expect(main).not.toContainText('ID: demo-patient');
    await expect(main).not.toContainText('Kutilmoqda');

    /* Jadval sig'adi — gorizontal aylantirish yo'q */
    const wrap = main.locator('.card .overflow-x-auto').first();
    const overflow = await wrap.evaluate(el => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    /* Qarzdorlar: son = qatorlar = qizil summalar */
    const group = main.getByRole('group', { name: "Ro'yxat" });
    const debtorBtn = group.getByRole('button', { name: /Qarzdorlar/ });
    const debtorCount = Number((await debtorBtn.innerText()).replace(/\D/g, ''));
    expect(debtorCount).toBeGreaterThan(0);
    await debtorBtn.click();
    await expect(debtorBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(main.locator('tbody tr')).toHaveCount(debtorCount);
    await expect(main.locator('tbody tr td.text-right span.text-red-600')).toHaveCount(debtorCount);

    /* Filtrni tozalash — hammasi qaytadi */
    await main.getByRole('button', { name: 'Filtrni tozalash' }).first().click();
    await expect(group.getByRole('button', { name: /Hammasi/ })).toHaveAttribute('aria-pressed', 'true');
    expect(await main.locator('tbody tr').count()).toBeGreaterThan(debtorCount);

    /* Topilmadi — tushunarli xabar va «Bemor qo'shish» */
    await main.getByPlaceholder('Ism, telefon yoki karta raqami').fill('Zzzxq');
    await expect(main.getByText("«Zzzxq» bo'yicha bemor topilmadi")).toBeVisible({ timeout: 10_000 });
    await main.getByRole('button', { name: 'Qidiruvni tozalash' }).click();

    /* Qator menyusi: Tahrirlash formani ochadi, qator kartani ochmaydi */
    await main.locator('tbody tr').first().getByRole('button', { name: 'Amallar' }).click();
    const menu = page.getByRole('menu', { name: 'Amallar' });
    await expect(menu.getByRole('menuitem', { name: "O'chirish" })).toBeVisible();
    await menu.getByRole('menuitem', { name: 'Tahrirlash' }).click();
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 10_000 });
    await expect(page).toHaveURL(/#\/patients$/);
});

test('Demo: karta sarlavhasi — «Yana» menyusi va qarz so\'mda', async ({ page }) => {
    await go(page, '/patients/demo-patient-1');
    const card = page.locator('section[aria-labelledby="pt-name"]');
    await expect(card.getByRole('button', { name: /Qarz .*so'm/ })).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Tahrirlash' })).toBeVisible();

    await card.getByRole('button', { name: 'Yana' }).click();
    const menu = page.getByRole('menu', { name: 'Yana' });
    await expect(menu.getByRole('menuitem', { name: 'Xabar yuborish' })).toBeVisible();
    await expect(menu.getByRole('menuitem', { name: /Shifokor/ })).toBeVisible();
    /* Klaviatura: birinchi band fokusda, ↓ keyingisiga, Escape — tugmaga qaytadi */
    await expect(menu.getByRole('menuitem', { name: 'Xabar yuborish' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: /Shifokor/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Yana' })).toBeFocused();
});
