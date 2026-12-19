import { test, expect } from '@playwright/test';

/**
 * Authenticated dashboard smoke: injects a real JWT into localStorage before
 * the app boots (same key the app writes on login) instead of driving the
 * login form. Read-only: navigates and asserts, never writes business data.
 */
const DEV_USER = {
  email: 'smoke-test@applizor.local',
  password: 'SmokeTest#2026',
};

// Backend origin used only to mint the token for localStorage injection.
const API_URL = process.env.E2E_API_URL || 'http://localhost:5000';

// Console messages that mean a JS chunk failed to load (stale/missing build output).
const CHUNK_FAILURE_PATTERN =
  /ChunkLoadError|Loading chunk [\w.-]+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|_next\/static\/[^\s]* 404/i;

test('authenticated /dashboard loads without chunk-load failures', async ({ page, request }) => {
  const res = await request.post(`${API_URL}/api/auth/login`, {
    data: { email: DEV_USER.email, password: DEV_USER.password },
  });
  expect(res.ok(), `login API responded ${res.status()}`).toBeTruthy();
  const { token } = (await res.json()) as { token: string };
  expect(token).toBeTruthy();

  await page.addInitScript((jwt) => {
    localStorage.setItem('token', jwt);
  }, token);

  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.goto('/dashboard');

  // Known dashboard heading (admin view for the dev user; employee view fallback).
  await expect(
    page.getByRole('heading', { level: 1, name: /Executive Command Center|My Workspace/ }),
  ).toBeVisible({ timeout: 20_000 });
  // Sidebar rendered for the authenticated session.
  await expect(page.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();

  const chunkFailures = consoleErrors.filter((text) => CHUNK_FAILURE_PATTERN.test(text));
  expect(chunkFailures, `chunk load failures:\n${chunkFailures.join('\n')}`).toEqual([]);
});
