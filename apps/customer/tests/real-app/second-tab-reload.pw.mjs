// World: none
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { absentIn } from './absent.mjs';

// A person signed in with the futures desk open in one tab reloads the desk in a second tab, again and again. Each load
// refreshes the sign-in from the cookie, and that ends every token of the sign-in before it at once, so the first tab's
// next read can be refused before the second tab has told it the new token. That refusal must not sign the first tab
// out: it takes the token the second tab shares, or asks the cookie itself. Signed out, the first
// tab would show "Sign in to trade futures" and send no more signed reads, so after every reload this waits for a
// signed read the first tab sends next to be accepted (any answer but 401: a room whose service is off still answers).
const DESK = '/trade/futures';
const SIGNED_OUT = 'Sign in to trade futures';
const RELOADS = 30;

/** Every read the page sends with a bearer, and what each was answered. */
function signedReads(page) {
  const answers = [];
  page.on('response', (response) => {
    const request = response.request();
    if (new URL(request.url()).pathname.startsWith('/api/') && request.headers().authorization)
      answers.push({ status: response.status(), path: new URL(request.url()).pathname });
  });
  return answers;
}

test('the desk in one tab stays signed in while the desk in a second tab is reloaded 30 times', async ({ page, context }) => {
  test.setTimeout(10 * 60_000);
  await signUp(page, 'tabs');
  const first = signedReads(page);
  await page.goto(DESK);
  await expect.poll(() => first.filter((a) => a.status !== 401).length, { timeout: 60_000 }).toBeGreaterThan(0);
  const desk = page.locator('[data-screen="futures"]').first();
  await absentIn(desk, desk.getByText(SIGNED_OUT));

  const second = await context.newPage();
  const secondReads = signedReads(second);
  for (let reload = 1; reload <= RELOADS; reload += 1) {
    const seenSecond = secondReads.length;
    if (reload === 1) await second.goto(DESK);
    else await second.reload();
    // The second tab is signed in on the new token: one of its own signed reads was accepted.
    await expect
      .poll(() => secondReads.slice(seenSecond).some((a) => a.status !== 401), { timeout: 60_000, message: `reload ${reload}: second tab` })
      .toBe(true);
    // The first tab keeps reading signed in: a signed read it sent after this reload was accepted.
    const seenFirst = first.length;
    await expect
      .poll(() => first.slice(seenFirst).some((a) => a.status !== 401), {
        timeout: 60_000,
        message: `reload ${reload}: the first tab sent no accepted signed read (refused: ${first.filter((a) => a.status === 401).length})`,
      })
      .toBe(true);
    await absentIn(desk, desk.getByText(SIGNED_OUT));
  }
  test.info().annotations.push({
    type: 'refused on a replaced token',
    description: `${first.filter((a) => a.status === 401).length} of the first tab's ${first.length} signed reads`,
  });
  await absentIn(desk, desk.getByText(SIGNED_OUT));
  await second.close();
});
