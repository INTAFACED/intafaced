import { expect } from './journey.mjs';

// Security (/uc/safe) draws one row for each thing a person can do there, and the thing itself opens one tap away in a
// sheet. These helpers press that row, as the person does.

/** Each sheet, by the panel its row is in and the row's name; without a name, the panel's first row. */
const ROWS = {
  checklist: ['Your checklist', /^Money out/],
  methods: ['Sign-in methods', /^Phone number/],
  passkeys: ['Sign-in methods', /^Passkeys/],
  authenticator: ['Sign-in methods', /^An authenticator app/],
  password: ['Sign-in methods', /^Password/],
  devices: ['Your devices'],
  codes: ['Recovery', /^My codes do not work/],
  recoveryKeys: ['Recovery', /^Recovery keys/],
  phishing: ['Anti-phishing code'],
  idle: ['Idle sign-out', /^Sign out after this many minutes unused/],
  freeze: ['If something is wrong', /^Freeze your account/],
  lock: ['If something is wrong', /^Withdrawal lock/],
  channels: ['If something is wrong', /^Official channels/],
};

/** One of the page's panels, by its title. */
const securityPanel = (page, title) =>
  page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) });

/** Closes the sheet that is open, if one is, and a confirmation open over it first. */
export async function closeSecurity(page) {
  const sheet = page.getByRole('dialog');
  for (let open = await sheet.count(); open > 0; open = await sheet.count()) {
    await sheet.last().getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect.poll(() => sheet.count(), 'closing a confirmation may close the sheet under it too').toBeLessThan(open);
  }
  await expect(sheet).toHaveCount(0);
}

/** From Security, presses the row of one part and returns the sheet it opens. */
export async function openSecurity(page, part) {
  const [title, name] = ROWS[part];
  const rows = securityPanel(page, title).getByRole('listitem');
  await expect(rows.first(), 'each form opens one tap from its drawn row, project-state decision PR #4839').toBeVisible();
  await closeSecurity(page);
  await (name ? rows.getByRole('button', { name }) : rows.getByRole('button')).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  return sheet;
}

/** From Security, presses "Add passkey" on the Passkeys row and again in the sheet that says what happens next. */
export async function askAddPasskey(page) {
  const add = securityPanel(page, 'Sign-in methods').getByRole('button', { name: 'Add passkey', exact: true });
  await expect(add).toBeVisible();
  await closeSecurity(page);
  await add.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Add passkey', exact: true }).click();
}

/** The authenticator row's own key. */
export const setUpAuthenticator = (page) => securityPanel(page, 'Sign-in methods').getByRole('button', { name: 'Set up', exact: true });

/** From Security, presses "Set up" on the authenticator row and starts the setup in the sheet that says what happens next. */
export async function askAuthenticatorSetup(page) {
  const set = setUpAuthenticator(page);
  await expect(set).toBeVisible();
  await closeSecurity(page);
  await set.click();
  // Bounded so the page is still open to describe when it fails; the sheet opens on the press, with no call.
  await page.getByRole('dialog').getByRole('button', { name: 'Start authenticator setup', exact: true }).click({ timeout: 60_000 });
}
