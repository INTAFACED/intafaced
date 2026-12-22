import { expect, test } from '@playwright/test';

const session = {
  userId: '11111111-1111-4111-8111-111111111111',
  accessToken: 'way-in-walk',
  refreshToken: 'way-in-walk-refresh',
  expiresAt: '2027-10-08T00:00:00Z',
};
const FLOW = '22222222-2222-4222-8222-222222222222';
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

async function openSignedOutRegistration(page) {
  await page.route('**/api/identity/trpc/auth.refresh', (route) =>
    route.fulfill({ status: 401, json: { error: { message: 'Session not found', data: { intafacedCode: 'auth.session_invalid' } } } }),
  );
  await page.goto('/register');
}

async function fillAboutYou(sheet) {
  await sheet.getByLabel('Legal name', { exact: true }).fill('TEST Person');
  await sheet.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await sheet.getByLabel('Country you live in', { exact: true }).selectOption('GB');
  await sheet.getByLabel('Nationality', { exact: true }).selectOption('GB');
  await sheet.getByRole('radio', { name: 'I am not a US person', exact: true }).check();
  await sheet.getByLabel('Password', { exact: true }).fill('test-password-123');
}

for (const [size, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desk', { width: 1440, height: 900 }],
]) {
  test.describe(`the way in at ${viewport.width}×${viewport.height} (${size})`, () => {
    test.use({ viewport });

    test('sign in: every control does what its label says', async ({ page }) => {
      const { errors, called } = await setup(page);
      await page.goto('/login');
      const panel = page.getByTestId('auth-form');
      await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible();
      const identifier = page.getByLabel('Email or handle', { exact: true });

      await page.getByRole('button', { name: 'Use a passkey' }).click();
      await expect(panel).toContainText('Enter your email or handle before using a passkey.');
      await expect(identifier).toHaveAttribute('aria-invalid', 'true');

      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(identifier).toBeFocused();
      expect(called('auth.login')).toHaveLength(0);

      await page.getByLabel('Email or handle for the code', { exact: true }).fill('walk@example.invalid');
      await page.getByRole('button', { name: 'Email me a code' }).click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(1);
      expect(JSON.stringify(called('auth.loginCodeRequest')[0].body)).toContain('walk@example.invalid');

      await page.getByRole('button', { name: 'Continue with a social account' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(1);
      await page.getByRole('button', { name: 'Continue with a wallet' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(2);

      await page.getByLabel('Language', { exact: true }).selectOption('es');
      await expect(page.getByRole('heading', { name: 'Inicia sesión en tu cuenta' })).toBeVisible();
      await page.getByLabel('Idioma', { exact: true }).selectOption('en');
      await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible();

      for (const [name, path] of [
        ['Create one', '/register'],
        ['Recover account access', '/findPwd'],
        ['I cannot sign in', '/cannot-sign-in'],
      ]) {
        await expect(panel.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
      }
      await panel.getByRole('link', { name: 'Create one', exact: true }).click();
      const sheet = page.getByTestId('way-in');
      await expect(sheet.getByRole('heading', { name: 'Sign in or create your account' })).toBeVisible();
      await expect(page).toHaveURL(/\/login$/);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(sheet).toHaveCount(0);

      await page.route('**/api/identity/trpc/auth.login', (route) => reply(route, session));
      await page.getByLabel('Email or handle', { exact: true }).fill('walk_user');
      await page.getByLabel('Password', { exact: true }).fill('test-password-123');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).not.toHaveURL(/\/login/);
      expect(errors).toEqual([]);
    });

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

    test('create account: every control of the sheet does what its label says, through the code and "About you"', async ({ page }) => {
      const { errors, called } = await setup(page);
      await openSignedOutRegistration(page);
      const sheet = page.getByTestId('way-in');
      await expect(sheet.getByRole('heading', { name: 'Sign in or create your account' })).toBeVisible();
      const name = sheet.getByLabel('Email or phone number', { exact: true });
      const next = sheet.getByRole('button', { name: 'Continue', exact: true });

      await next.click();
      await expect(name).toBeFocused();
      expect(called('auth.loginCodeRequest')).toHaveLength(0);

      await sheet.getByRole('button', { name: 'Use a passkey', exact: true }).click();
      await expect(sheet).toContainText('Type your email first, then press Use a passkey.');

      await page.route('**/api/identity/trpc/auth.loginCodeRequest', (route) =>
        reply(route, { accepted: true, flowId: FLOW, resendAfterSeconds: 1, expiresAt: '2027-01-01T00:10:00.000Z' }),
      );
      await name.fill('walk@example.invalid');
      await next.click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(1);
      expect(called('auth.loginCodeRequest')[0].body).toEqual({ identifier: 'walk@example.invalid' });
      await expect(sheet.getByText('We sent 6 digits to walk@example.invalid', { exact: true })).toBeVisible();
      await expect(sheet.locator('.app-lines').first()).toContainText(/Works until\s*\d{2}:\d{2}, once/);
      const code = sheet.getByLabel('Code', { exact: true });

      await next.click();
      await expect(code).toBeFocused();
      expect(called('auth.loginWithCode')).toHaveLength(0);

      await page.route('**/api/identity/trpc/auth.loginCodeResend', (route) =>
        reply(route, { accepted: true, flowId: FLOW, resendAfterSeconds: 30, expiresAt: '2027-01-01T00:10:00.000Z' }),
      );
      const resend = sheet.getByRole('button', { name: 'Send a new code', exact: true });
      await expect(resend).toBeEnabled({ timeout: 5000 });
      await resend.click();
      await expect.poll(() => called('auth.loginCodeResend').length).toBe(1);
      expect(called('auth.loginCodeResend')[0].body).toEqual({ flowId: FLOW });
      await expect(sheet).toContainText('A new code is on its way. Only the newest code works.');
      await expect(resend).toBeDisabled();

      await sheet.getByRole('button', { name: 'Use a different email or handle', exact: true }).click();
      await expect(name).toBeVisible();
      await name.fill('walk@example.invalid');
      await next.click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(2);
      await expect(code).toBeVisible();

      await page.route('**/api/identity/trpc/auth.loginWithCode', (route) =>
        reply(route, { next: 'about_you', flowId: FLOW, ticket: 'way-in-walk-ticket' }),
      );
      await code.fill('123456');
      await next.click();
      await expect.poll(() => called('auth.loginWithCode').length).toBe(1);
      expect(called('auth.loginWithCode')[0].body).toEqual({ flowId: FLOW, code: '123456' });
      await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
      // Catches: an empty field's example text drawing the field's hover frame as a second, square one inside it;
      // types, lint and the sheets' own tests read the rules, never what the browser draws on a placeholder.
      const example = await sheet
        .getByLabel('Date of birth', { exact: true })
        .evaluate((field) => getComputedStyle(field, '::placeholder').boxShadow);
      expect(example, 'the example text draws no frame').toBe('none');

      await page.route('**/api/identity/trpc/auth.signUpFinish', (route) =>
        reply(route, { ...session, accountType: 'individual', trading: { state: 'not_run' } }),
      );
      const province = sheet.getByLabel('Province or territory you live in', { exact: true });
      await sheet.getByLabel('Country you live in', { exact: true }).selectOption('ID');
      await province.selectOption('ID-BA');
      await expect(province.locator('option:checked')).toHaveText('Bali');
      await fillAboutYou(sheet);
      await expect(province).toBeDisabled();
      await expect(province.locator('option:checked')).toHaveText('None to choose');
      await next.click();
      await expect.poll(() => called('auth.signUpFinish').length).toBe(1);
      expect(called('auth.signUpFinish')[0].body).toMatchObject({
        flowId: FLOW,
        ticket: 'way-in-walk-ticket',
        legalName: 'TEST Person',
        country: 'GB',
        nationality: 'GB',
        usPerson: false,
        dateOfBirth: '1990-01-01',
        accountType: 'individual',
      });
      await expect(sheet).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test('your wallet: Back shows About you as sent, read only, and Continue comes back to the wallet card', async ({ page }) => {
      const { errors, called } = await setup(page);
      const json = (route, body) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
      await page.route('**/api/v1/venue/status**', (route) =>
        json(route, {
          enabled: true,
          available: true,
          venue: { id: 'hyperliquid', displayName: 'Hyperliquid', proofLevel: 'partner-sandbox' },
          test: true,
          label: 'TEST',
          chainId: 998,
        }),
      );
      await page.route('**/api/protocol/trpc/embeddedWallet.status**', (route) =>
        reply(route, {
          provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: true } },
          wallet: null,
          gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
        }),
      );
      await page.route('**/api/protocol/trpc/venueWallet.status**', (route) => reply(route, { connections: [], made: null }));
      await page.route('**/api/identity/trpc/auth.loginCodeRequest', (route) =>
        reply(route, { accepted: true, flowId: FLOW, resendAfterSeconds: 30, expiresAt: '2027-01-01T00:10:00.000Z' }),
      );
      await page.route('**/api/identity/trpc/auth.loginWithCode', (route) =>
        reply(route, { next: 'about_you', flowId: FLOW, ticket: 'way-in-walk-ticket' }),
      );
      await page.route('**/api/identity/trpc/auth.signUpFinish', (route) =>
        reply(route, { ...session, accountType: 'individual', trading: { state: 'cleared' } }),
      );
      await openSignedOutRegistration(page);
      const sheet = page.getByTestId('way-in');
      const next = sheet.getByRole('button', { name: 'Continue', exact: true });
      await sheet.getByLabel('Email or phone number', { exact: true }).fill('walk@example.invalid');
      await next.click();
      await sheet.getByLabel('Code', { exact: true }).fill('123456');
      await next.click();
      await fillAboutYou(sheet);
      await next.click();
      const wallet = page.getByRole('dialog', { name: 'Your wallet', exact: true });
      await expect(wallet.getByRole('radio', { name: /Create with a passkey/ })).toBeChecked();
      await expect(wallet.getByText('TEST wallet provider', { exact: true })).toBeVisible();

      await wallet.getByRole('button', { name: 'Back', exact: true }).click();
      const about = page.getByRole('dialog', { name: 'About you', exact: true });
      await expect(about.getByLabel('Legal name', { exact: true })).toHaveValue('TEST Person');
      await expect(about.getByLabel('Legal name', { exact: true })).toBeDisabled();
      await expect(about.getByLabel('Country you live in', { exact: true })).toHaveValue('GB');
      await expect(about.getByRole('radio', { name: 'I am not a US person', exact: true })).toBeChecked();
      await about.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(wallet.getByRole('radio', { name: /Create with a passkey/ })).toBeVisible();
      expect(called('auth.signUpFinish')).toHaveLength(1);
      expect(errors).toEqual([]);
    });
  });
}
