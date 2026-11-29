/* Admin parolini tiklash — kirish oynasidan (2026-11-28, adminRecovery.ts).
 *
 * Brauzerda tekshiriladigan narsa: tugma ko'rinadi, kompyuter kodi chiqadi,
 * noto'g'ri kalit tushunarli xato beradi, to'g'ri kalit bilan parol almashib
 * kirish oynasiga login to'ldirilgan holda qaytadi. Oxirida parol API orqali
 * qaytariladi — keyingi sinovlar testpass123 bilan kiradi.
 */
import { test, expect } from '@playwright/test';
import { generateRecoveryKey } from '../backend/licenseService';
import { login, PASSWORD } from './helpers';

test('Parolni unutdingizmi? — kod, xato kalit, tiklash', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /Parolni unutdingizmi/i }).click();

    const code = page.getByTestId('recovery-machine-id');
    await expect(code).toHaveText(/^HWID-[0-9A-F]{16}$/, { timeout: 15_000 });
    const machineId = (await code.textContent())!.trim();

    const box = page.getByTestId('admin-recovery');
    await box.locator('input[name="recoveryKey"]').fill('A'.repeat(20));
    await box.locator('input[name="newPassword"]').fill('Yangi2026!');
    await box.locator('input[name="repeatPassword"]').fill('Yangi2026!');
    await box.getByRole('button', { name: /Parolni tiklash/i }).click();
    await expect(box.getByRole('alert')).toContainText(/kalit/i);

    const key = generateRecoveryKey(machineId);
    try {
        await box.locator('input[name="recoveryKey"]').fill(key);
        await box.getByRole('button', { name: /Parolni tiklash/i }).click();
        await expect(page.getByRole('status')).toContainText(/Parol almashtirildi/i);
        await expect(page.locator('input[name="username"]')).toHaveValue('admin');
        await page.locator('input[type="password"]').fill('Yangi2026!');
        await page.getByRole('button', { name: /Tizimga kirish/i }).click();
        await expect(page.locator('main')).toBeVisible({ timeout: 60_000 });
    } finally {
        const back = await page.request.post('/api/auth/admin-recover', { data: { recoveryKey: key, newPassword: PASSWORD } });
        expect(back.status()).toBe(200);
    }
    await page.context().clearCookies();
    await login(page);
});
