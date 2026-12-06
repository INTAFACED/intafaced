import { expect, test } from '@playwright/test';

// The way in on the desk's kit (issue 13833): the sign-in page and the way-in sheet (email, code, "About you"), at a phone's and a desk's
// size, every control pressed and checked against what its label says, with no script error on the console. The API
// is mocked: a call the walk does not answer gets a 503, and the browser's own "Failed to load resource" line for that
// refusal is the only console error let through.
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
  // Every call is counted here, whichever route answers it.
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith('/api/')) calls.push({ path: url.pathname, body: request.postDataJSON() ?? null });
  });
  await page.route('**/api/**', (route) =>
    route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Unavailable' }) }),
  );
  return { calls, errors, called: (name) => calls.filter((call) => call.path.endsWith(`/trpc/${name}`)) };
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

      // "Use a passkey" with no handle asks for the handle first, on the field.
      await page.getByRole('button', { name: 'Use a passkey' }).click();
      await expect(panel).toContainText('Enter your email or handle before using a passkey.');
      await expect(identifier).toHaveAttribute('aria-invalid', 'true');

      // "Sign in" with an empty form sends nothing and puts the person on the first empty field.
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(identifier).toBeFocused();
      expect(called('auth.login')).toHaveLength(0);

      // "Email me a code" asks the service for a code to that address.
      await page.getByLabel('Email or handle for the code', { exact: true }).fill('walk@example.invalid');
      await page.getByRole('button', { name: 'Email me a code' }).click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(1);
      expect(JSON.stringify(called('auth.loginCodeRequest')[0].body)).toContain('walk@example.invalid');

      // "Continue with a social account" and "Continue with a wallet" each start their own sign-in with the service.
      await page.getByRole('button', { name: 'Continue with a social account' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(1);
      await page.getByRole('button', { name: 'Continue with a wallet' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(2);

      // The language menu changes the words on the page.
      await page.getByLabel('Language', { exact: true }).selectOption('es');
      await expect(page.getByRole('heading', { name: 'Inicia sesión en tu cuenta' })).toBeVisible();
      await page.getByLabel('Idioma', { exact: true }).selectOption('en');
      await expect(page.getByRole('heading', { name: 'Sign in to your account' })).toBeVisible();

      // Each link opens the page it names.
      for (const [name, path] of [
        ['Create one', '/register'],
        ['Recover account access', '/findPwd'],
        ['I cannot sign in', '/cannot-sign-in'],
      ]) {
        await expect(panel.getByRole('link', { name, exact: true })).toHaveAttribute('href', path);
      }
      // "Create one" opens the way-in sheet over the sign-in page, and its Close puts the page back.
      await panel.getByRole('link', { name: 'Create one', exact: true }).click();
      const sheet = page.getByTestId('way-in');
      await expect(sheet.getByRole('heading', { name: 'Sign in or create your account' })).toBeVisible();
      await expect(page).toHaveURL(/\/login$/);
      await sheet.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(sheet).toHaveCount(0);

      // "Sign in" with a handle and password signs in and leaves the way in.
      await page.route('**/api/identity/trpc/auth.login', (route) => reply(route, session));
      await page.getByLabel('Email or handle', { exact: true }).fill('walk_user');
      await page.getByLabel('Password', { exact: true }).fill('test-password-123');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).not.toHaveURL(/\/login/);
      expect(errors).toEqual([]);
    });

    test('create account: every control of the sheet does what its label says, through the code and "About you"', async ({ page }) => {
      const { errors, called } = await setup(page);
      // `/register` is the desk with the way-in sheet open over it.
      await page.goto('/register');
      const sheet = page.getByTestId('way-in');
      await expect(sheet.getByRole('heading', { name: 'Sign in or create your account' })).toBeVisible();
      const name = sheet.getByLabel('Email or phone number', { exact: true });
      const next = sheet.getByRole('button', { name: 'Continue', exact: true });

      // "Continue" with no address sends nothing and puts the person on the field.
      await next.click();
      await expect(name).toBeFocused();
      expect(called('auth.loginCodeRequest')).toHaveLength(0);

      // "Use a passkey" with no address asks for the address first.
      await sheet.getByRole('button', { name: 'Use a passkey', exact: true }).click();
      await expect(sheet).toContainText('Type your email first, then press Use a passkey.');

      // "Continue" asks the service for a code to that address and opens the code screen.
      await page.route('**/api/identity/trpc/auth.loginCodeRequest', (route) =>
        reply(route, { accepted: true, flowId: FLOW, resendAfterSeconds: 1 }),
      );
      await name.fill('walk@example.invalid');
      await next.click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(1);
      expect(called('auth.loginCodeRequest')[0].body).toEqual({ identifier: 'walk@example.invalid' });
      await expect(sheet.getByText('We sent 6 digits to walk@example.invalid', { exact: true })).toBeVisible();
      const code = sheet.getByLabel('Code', { exact: true });

      // "Continue" with no code sends nothing and puts the person on the code field.
      await next.click();
      await expect(code).toBeFocused();
      expect(called('auth.loginWithCode')).toHaveLength(0);

      // "Send a new code" waits out its timer, then asks for a new code for the same flow.
      await page.route('**/api/identity/trpc/auth.loginCodeResend', (route) =>
        reply(route, { accepted: true, flowId: FLOW, resendAfterSeconds: 30 }),
      );
      const resend = sheet.getByRole('button', { name: 'Send a new code', exact: true });
      await expect(resend).toBeEnabled({ timeout: 5000 });
      await resend.click();
      await expect.poll(() => called('auth.loginCodeResend').length).toBe(1);
      expect(called('auth.loginCodeResend')[0].body).toEqual({ flowId: FLOW });
      await expect(sheet).toContainText('A new code is on its way. Only the newest code works.');
      await expect(resend).toBeDisabled();

      // "Use a different email or handle" goes back to the address, and "Continue" opens the code screen again.
      await sheet.getByRole('button', { name: 'Use a different email or handle', exact: true }).click();
      await expect(name).toBeVisible();
      await name.fill('walk@example.invalid');
      await next.click();
      await expect.poll(() => called('auth.loginCodeRequest').length).toBe(2);
      await expect(code).toBeVisible();

      // The code of a new address opens "About you".
      await page.route('**/api/identity/trpc/auth.loginWithCode', (route) =>
        reply(route, { next: 'about_you', flowId: FLOW, ticket: 'way-in-walk-ticket' }),
      );
      await code.fill('123456');
      await next.click();
      await expect.poll(() => called('auth.loginWithCode').length).toBe(1);
      expect(called('auth.loginWithCode')[0].body).toEqual({ flowId: FLOW, code: '123456' });
      await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();

      // "Continue" on "About you" sends what was typed and opens the account; trading checks not yet run, the sheet closes.
      await page.route('**/api/identity/trpc/auth.signUpFinish', (route) =>
        reply(route, { ...session, accountType: 'individual', trading: { state: 'not_run' } }),
      );
      await fillAboutYou(sheet);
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
  });
}
