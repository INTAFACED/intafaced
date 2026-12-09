import { expect } from './journey.mjs';
import { api, mailedCodes, nextMailedCode } from './stack.mjs';

// The way in as a person drives it: one sheet over the page, its email, its code, then "About you" (J-identity-01).

export const sheet = (page) => page.getByTestId('way-in');

/** The sheet's refusal: the sentence, with its code under it. */
export const sheetRefusal = (page) => sheet(page).getByRole('alert');

/** Types the address (or number) on the sheet's first screen and presses Continue. */
export async function askCode(page, name) {
  await sheet(page).getByLabel('Email or phone number', { exact: true }).fill(name);
  await sheet(page).getByRole('button', { name: 'Continue', exact: true }).click();
}

/** Types the code the sheet asks for and presses Continue. */
export async function typeCode(page, code) {
  await sheet(page).getByLabel('Code', { exact: true }).fill(code);
  await sheet(page).getByRole('button', { name: 'Continue', exact: true }).click();
}

/**
 * Opens the sheet as a visitor does: the front page, then the top bar's "Sign up". Never `page.goto('/register')`: that
 * address only forwards to the desk with the sheet open, so no menu path reaches it and a step that typed it is not
 * proven (tooling/ci/menu-reach.mjs; run 20210 dropped J-identity-22 #1 for it).
 *
 * For a visitor `/` forwards to the futures desk. Where the public market states answer, the perp desk draws and its own
 * bar (`perps-bar`) takes the app's links and Sign up, and the app's banner goes; where they do not (a stack with test
 * markets off), today's desk keeps the banner (features/trade/screen/futures/index.tsx). Either bar's Sign up is the top
 * bar's, so the link is looked for in both: if the banner's link detaches as the desk mounts, the click finds the desk's.
 */
export async function openSignUp(page) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/trade\/futures(?:[?#]|$)/);
  const bar = page.getByRole('banner').or(page.getByTestId('perps-bar'));
  await bar.getByRole('link', { name: 'Sign up', exact: true }).first().click();
  await expect(sheet(page)).toBeVisible();
}

/** From the sheet `open` opens (by default the top bar's "Sign up") to "About you", with the code mailed to this new address. */
export async function reachAboutYou(page, who, { open = () => openSignUp(page) } = {}) {
  await open();
  const seen = mailedCodes(who.email).length;
  await askCode(page, who.email);
  await expect(sheet(page).getByText(`We sent 6 digits to ${who.email}`, { exact: true })).toBeVisible();
  await typeCode(page, await nextMailedCode(who.email, seen));
  await expect(page.getByRole('dialog', { name: 'About you', exact: true })).toBeVisible();
}

/** Fills "About you" and presses Continue. `usPerson: null` leaves that question unanswered. */
export async function aboutYou(
  page,
  who,
  {
    legalName = 'TEST Person',
    country = 'DE',
    subdivision,
    nationality = 'DE',
    usPerson = false,
    dateOfBirth = '1990-05-01',
    password = who.password,
  } = {},
) {
  const card = sheet(page);
  await card.getByLabel('Legal name', { exact: true }).fill(legalName);
  await card.getByLabel('Date of birth', { exact: true }).fill(dateOfBirth);
  await card.getByLabel('Country you live in', { exact: true }).selectOption(country);
  if (subdivision) await card.getByLabel('Province or territory you live in', { exact: true }).selectOption(subdivision);
  await card.getByLabel('Nationality', { exact: true }).selectOption(nationality);
  if (usPerson !== null)
    await card.getByRole('radio', { name: usPerson ? 'I am a US person' : 'I am not a US person', exact: true }).check();
  await card.getByLabel('Password', { exact: true }).fill(password);
  await card.getByRole('button', { name: 'Continue', exact: true }).click();
}

/** An account made on the sheet has a handle identity made; the stack's tools know a person by it. */
export async function readHandle(who) {
  who.handle = (await (await api(who)).get('/api/identity/trpc/me')).body.result.data.handle;
}

/** After "Sign in" was pressed on a page: the sheet opened over it, and the person picks their password (J-identity-02 #1). */
export async function usePassword(page) {
  await sheet(page).getByRole('button', { name: 'Use a password', exact: true }).click();
  await expect(page).toHaveURL(/\/login/);
}
