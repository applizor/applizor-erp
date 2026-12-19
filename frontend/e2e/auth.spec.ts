import { test, expect } from '@playwright/test';

/**
 * Auth smoke specs. Read-only: these only exercise the login screen and the
 * redirect it performs, they never create or modify business records.
 */
const DEV_USER = {
  email: 'smoke-test@applizor.local',
  password: 'SmokeTest#2026',
};

test.describe('login', () => {
  test('renders email, password and sign-in controls', async ({ page }) => {
    await page.goto('/login');

    await expect(page.getByRole('heading', { name: /sign in to applizor erp/i })).toBeVisible();
    await expect(page.getByLabel(/email address/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  });

  test('wrong password shows an error and stays on /login', async ({ page }) => {
    await page.goto('/login');

    await page.getByLabel(/email address/i).fill(DEV_USER.email);
    await page.getByLabel(/password/i).fill('definitely-not-the-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    // Backend answers 401 { error: "Invalid credentials" } and the page renders it inline.
    await expect(page.getByText(/invalid credentials/i)).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('valid dev login redirects to /dashboard and renders the sidebar', async ({ page }) => {
    await page.goto('/login');

    await page.getByLabel(/email address/i).fill(DEV_USER.email);
    await page.getByLabel(/password/i).fill(DEV_USER.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
    // Sidebar nav is rendered for an authenticated session.
    await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
  });
});
