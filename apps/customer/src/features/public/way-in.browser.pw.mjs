import { expect, test } from '@playwright/test';

const session = {
  userId: '11111111-1111-4111-8111-111111111111',
  accessToken: 'way-in-walk',
  refreshToken: 'way-in-walk-refresh',
  expiresAt: '2027-10-08T00:00:00Z',
};
const reply = (route, data) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ result: { data } }) });

async function setup(page) {
  const calls = [];
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('intafaced.customer.view.v1', JSON.stringify({ language: 'en' })));
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) calls.push({ path: url.pathname, body: request.postDataJSON() ?? null });
  });
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Unavailable' }) }),
  );
  return { calls, errors, called: (name) => calls.filter((call) => call.path.endsWith(`/trpc/${name}`)) };
}

for (const [size, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desk', { width: 1440, height: 900 }],
]) {
  test.describe(`the way in at ${viewport.width}×${viewport.height} (${size})`, () => {
    test.use({ viewport });

    // Catches: a temporary restore outage opens signup over Desk before a returning visitor can reach Money.
    test('registration waits for an unavailable session and restores the requested room on retry', async ({ page }) => {
      const { errors, called } = await setup(page);
      const path = '/register?redirect=%2Fmoney';
      await page.goto(path);
      const retry = page.getByRole('button', { name: 'Retry', exact: true });
      await expect(retry).toBeVisible();
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(path);
      await expect(page.getByTestId('way-in')).toHaveCount(0);
      await page.route('**/api/identity/trpc/auth.refresh', (route) => reply(route, session));
      await retry.click();
      await expect(page).toHaveURL(/\/money$/);
      await expect(page.getByTestId('way-in')).toHaveCount(0);
      expect(called('auth.loginCodeRequest')).toHaveLength(0);
      expect(called('auth.signUpFinish')).toHaveLength(0);
      expect(errors).toEqual([]);
    });
  });
}
