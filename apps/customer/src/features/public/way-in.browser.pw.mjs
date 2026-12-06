import { expect, test } from '@playwright/test';

// The way in on the desk's kit (issue 13833): every screen of sign-in and create-account, at a phone's and a desk's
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

async function fillSignUp(page) {
  await page.getByLabel('Email address', { exact: true }).fill('walk@example.invalid');
  await page.getByLabel('Handle', { exact: true }).fill('walk_user');
  await page.getByLabel('Password', { exact: true }).fill('test-password-123');
  await page.getByLabel('Country you live in', { exact: true }).selectOption('GB');
  await page.getByLabel('Date of birth', { exact: true }).fill('1990-01-01');
  await page.getByRole('radio', { name: 'No, I am not a US person' }).check();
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
      await panel.getByRole('link', { name: 'Create one', exact: true }).click();
      await expect(page).toHaveURL(/\/register$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/login$/);

      // "Sign in" with a handle and password signs in and leaves the way in.
      await page.route('**/api/identity/trpc/auth.login', (route) => reply(route, session));
      await page.getByLabel('Email or handle', { exact: true }).fill('walk_user');
      await page.getByLabel('Password', { exact: true }).fill('test-password-123');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(page).not.toHaveURL(/\/login/);
      expect(errors).toEqual([]);
    });

    test('create account: every control does what its label says, through the code screen', async ({ page }) => {
      const { errors, called } = await setup(page);
      await page.goto('/register');
      const panel = page.getByTestId('auth-form');
      await expect(page.getByRole('heading', { name: 'Open your account' })).toBeVisible();

      // "Create account" with an empty form sends nothing and puts the person on the first empty field.
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await expect(page.getByLabel('Email address', { exact: true })).toBeFocused();
      expect(called('auth.signUpStart')).toHaveLength(0);

      // The choice tiles and radios each select what they name.
      await page.getByRole('radio', { name: /^Business/ }).check();
      await expect(page.getByRole('radio', { name: /^Business/ })).toBeChecked();
      await page.getByRole('radio', { name: /^Personal/ }).check();
      await expect(page.getByRole('radio', { name: /^Personal/ })).toBeChecked();
      await page.getByRole('radio', { name: 'Phone', exact: true }).check();
      await expect(page.getByLabel('Phone number, international format (+…)', { exact: true })).toBeVisible();
      await page.getByRole('radio', { name: 'Email', exact: true }).check();
      await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();

      // "Add a nationality" adds the nationality field.
      await page.getByRole('button', { name: 'Add a nationality' }).click();
      await expect(page.getByLabel('Nationality (optional)', { exact: true })).toBeVisible();

      // Social and wallet each start their own sign-up with the service.
      await page.getByRole('button', { name: 'Continue with a social account' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(1);
      await page.getByRole('button', { name: 'Continue with a wallet' }).click();
      await expect.poll(() => called('auth.oauthStart').length).toBe(2);

      await expect(panel.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '/login');

      // "Create account" sends what was typed and opens the code screen.
      await page.route('**/api/identity/trpc/auth.signUpStart', (route) =>
        reply(route, { accepted: true, next: 'confirm_email', flowId: FLOW, resendAfterSeconds: 1 }),
      );
      await fillSignUp(page);
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await expect.poll(() => called('auth.signUpStart').length).toBe(1);
      expect(called('auth.signUpStart')[0].body).toMatchObject({
        channel: 'email',
        accountType: 'individual',
        handle: 'walk_user',
        email: 'walk@example.invalid',
        country: 'GB',
        usPerson: false,
        dateOfBirth: '1990-01-01',
      });
      const code = page.getByLabel('Code from the email', { exact: true });
      await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
      await expect(code).toBeVisible();
      const confirm = page.getByRole('button', { name: 'Confirm and open my account', exact: true });

      // "Confirm and open my account" with no code sends nothing and puts the person on the code field.
      await confirm.click();
      await expect(code).toBeFocused();
      expect(called('auth.signUpConfirm')).toHaveLength(0);

      // "Send a new code" waits out its timer, then asks for a new code for the same sign-up.
      await page.route('**/api/identity/trpc/auth.signUpResend', (route) =>
        reply(route, { accepted: true, next: 'confirm_email', flowId: FLOW, resendAfterSeconds: 30 }),
      );
      const resend = page.getByRole('button', { name: 'Send a new code', exact: true });
      await expect(resend).toBeEnabled({ timeout: 5000 });
      await resend.click();
      await expect.poll(() => called('auth.signUpResend').length).toBe(1);
      expect(called('auth.signUpResend')[0].body).toEqual({ flowId: FLOW });
      await expect(panel).toContainText('A new code is on its way. Only the newest code works.');
      await expect(resend).toBeDisabled();

      // "Change email" goes back to the form (it starts empty again), and "Create account" opens the code screen again.
      await page.getByRole('button', { name: 'Change email', exact: true }).click();
      await expect(page.getByLabel('Email address', { exact: true })).toBeVisible();
      await fillSignUp(page);
      await page.getByRole('button', { name: 'Create account', exact: true }).click();
      await expect.poll(() => called('auth.signUpStart').length).toBe(2);
      await expect(code).toBeVisible();

      // The code opens the account.
      await page.route('**/api/identity/trpc/auth.signUpConfirm', (route) => reply(route, { ...session, accountType: 'individual' }));
      await code.fill('123456');
      await confirm.click();
      await expect.poll(() => called('auth.signUpConfirm').length).toBe(1);
      expect(called('auth.signUpConfirm')[0].body).toEqual({ flowId: FLOW, code: '123456' });
      await expect(page).not.toHaveURL(/\/register/);
      expect(errors).toEqual([]);
    });
  });
}
