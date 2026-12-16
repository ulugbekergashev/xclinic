/* NAMOYISH NUSXASIDA: STATSIONAR BEMOR KARTASI.
 *
 * Kartada tepada allergiya, keyin bugungi dorilar, so'ng harorat varag'i.
 * Hamshira o'lchovni shu yerda yozadi va u grafikka (yoki jadvalga) darhol
 * tushadi. Ilgari demo haroratni boshqa nom bilan saqlardi va grafik bo'sh
 * qolardi; obxod o'lchovlari esa varaqqa umuman yozilmasdi.
 */
import { test, expect, Page } from '@playwright/test';

const go = async (page: Page, route: string) => {
    await page.goto(`/?t=${Date.now()}#${route}`, { waitUntil: 'load' });
    await page.waitForTimeout(2300);
};

test("Demo: statsionar kartasi — allergiya ko'rinadi, o'lchov grafikka tushadi", async ({ page }) => {
    await go(page, '/inpatient?admission=demo-adm-1');

    // Allergiya — tayinlayotgan shifokor ko'rib tursin
    await expect(page.getByText(/allergiya: .+/i).first()).toBeVisible();

    // Mavjud demo o'lchovlari grafikka tushadi (ilgari tur nomi mos kelmasdi)
    const chart = page.getByTestId('vitals-chart');
    await expect(chart).toBeVisible();
    await expect(chart).toContainText('38.4');

    // Hamshira o'lchovi
    const row = page.getByRole('group', { name: "O'lchov" });
    await row.getByLabel('Harorat °C').fill('39.1');
    await row.getByLabel('Puls').fill('96');
    await row.getByLabel('Qon bosimi').fill('130/85');
    await row.getByRole('button', { name: 'Saqlash' }).click();

    await expect(chart).toContainText('39.1');
    await expect(row.getByLabel('Harorat °C')).toHaveValue('');
});

/* Klinika (2026-12-13): «koykalarni o'chirib bo'lmayapti» — palata
   oynasida o'chirish tugmasi yo'q edi. Yangi qo'shilgan koyka o'chadi. */
test("Demo: palata oynasida ortiqcha koyka o'chiriladi", async ({ page }) => {
    await go(page, '/inpatient');
    const add = page.getByRole('button', { name: /: Koyka qo'shish$/ }).first();
    const wardName = ((await add.getAttribute('aria-label')) || '').replace(/: Koyka qo'shish$/, '');
    await add.click();
    await page.waitForTimeout(400);

    await page.getByRole('button', { name: `${wardName}: Palatani tahrirlash` }).click();
    const dels = page.getByRole('button', { name: /: Koykani o'chirish$/ });
    const before = await dels.count();
    expect(before).toBeGreaterThan(0);
    await dels.last().click();
    await page.getByRole('button', { name: "Koykani o'chirish", exact: true }).click();
    await expect(dels).toHaveCount(before - 1);
});
