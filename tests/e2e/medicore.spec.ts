import { expect, test } from '@playwright/test';

test.describe('MediCore End-to-End Clinical Role Flows', () => {
  test('renders portal cards and navigates role-based flows against live API', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('MediCore Hospital Platform')).toBeVisible();
    await expect(page.getByText('Patient Portal (Alex Mercer)')).toBeVisible();
    await expect(page.getByText('Doctor Portal (Dr. Maya Lin)')).toBeVisible();

    // Launch as Hospital Admin and verify audit logs render from backend
    await page.getByRole('button', { name: /Launch as admin/i }).click();
    await expect(page).toHaveURL(/\/admin\/audit/);
    await expect(page.getByText('Security & Access Audit Log')).toBeVisible();

    // Switch back and launch as Patient Alex Mercer
    await page.goto('/');
    await page.getByRole('button', { name: /Launch as patient/i }).click();
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.getByText('Patient Dashboard')).toBeVisible();
  });
});
