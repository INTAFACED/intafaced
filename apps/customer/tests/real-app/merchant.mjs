import { createHash } from 'node:crypto';
import { expect } from './journey.mjs';
import { answerAfterNavigation } from './navigation.mjs';
import { nextCode } from './identity-factors.mjs';

/**
 * The sign-in form, with the authenticator's next code once the person has one. The form is used only once the page's
 * own session check (`auth.refresh`) has answered: a sign-in sent while that answer lands is discarded by the form as
 * "sign-in context changed", which a person typing never meets but a script filling in 200 ms does.
 */
export async function signInWithCode(page, who, destination) {
  await answerAfterNavigation(
    page,
    (r) => r.url().includes('auth.refresh'),
    () => page.goto(`/login?redirect=${encodeURIComponent(destination)}`),
    {
      timeout: 10_000,
    },
  ).catch(() => null);
  await expect(page.getByRole('button', { name: /^sign in$/i })).toBeEnabled();
  if (who.secret) {
    const { code, step } = await nextCode(who.totp, who.secret, who.step);
    who.step = step;
    await page.fill('input[name=totp]', code);
  }
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  const login = page.waitForResponse((r) => r.url().includes('auth.login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  const sent = await (await login).json().catch(() => null);
  who.userId = (Array.isArray(sent) ? sent[0] : sent)?.result?.data?.userId ?? who.userId;
  await expect(page).toHaveURL(new RegExp(`${destination.replace(/[/.]/g, '\\$&')}$`));
}

/** A stable uuid for a journey key, so a retried create names the same thing (idempotency keys are business keys). */
export function uuidOf(seed) {
  const h = createHash('sha256').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
