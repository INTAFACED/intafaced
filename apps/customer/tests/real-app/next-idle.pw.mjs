// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { serviceDb } from './support-request.mjs';
import { mailedLines, nextMailedCode, restartService, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';

const wait = { timeout: 30_000 };
const button = (page, name) => page.getByRole('button', { name, exact: true });
async function out(page) {
  await page.goto('/trade/futures');
  await expectFront(page, 'next');
  await expect(button(page, /^Sign in/).first()).toBeVisible(wait);
  await expect(page.getByText('Sign in to see it.', { exact: true }).first()).toBeVisible(wait);
  await page.goto('/uc/account');
  await expectFront(page, 'next');
  await expect(page.getByRole('heading', { name: 'Sign in', exact: true })).toBeVisible(wait);
  await expect(page.getByRole('textbox', { name: 'Email, phone or handle', exact: true })).toBeVisible(wait);
  await expect(button(page, /^Signed out by itself/)).toHaveCount(0);
}
// Catches an idle value that is saved but ignored, or removing the newest browser when four sign in.
test('J-identity-06 #4 shorter idle sign-out applies, a longer one is refused and only the oldest device loses access', async ({
  page,
  browser,
}) => {
  test.setTimeout(420_000);
  const sql = await serviceDb('svc_identity');
  const devices = [];
  await restartService('identity', { LOCAL_STACK_NEXT_FRONT: 'everyone', LOCAL_STACK_IDENTITY_SESSION_LIMITS: 'on' });
  try {
    const who = person('ns');
    await signUpInBrowser(page, who);
    const [family] = await liveFamilies(sql, who.email);
    expect(Boolean(family)).toBe(true);
    await leaveIdle(sql, family, 16);
    await page.goto('/uc/account');
    await expectFront(page, 'next');
    const row = button(page, /^Signed out by itself/);
    await row.click(wait);
    await page.getByRole('radiogroup', { name: 'Signed out after' }).getByRole('radio', { name: '15 minutes' }).click();
    const sent = page.waitForResponse((r) => r.url().includes('/trpc/setIdleSignout'));
    await button(page, 'Set it').click();
    const accepted = await sent;
    expect(accepted.ok()).toBe(true);
    await expect(row).toContainText(/15 (minutes|min)/, wait);
    const state = async () => {
      const [saved] = await sql`SELECT idle_signout_seconds FROM users WHERE lower(email)=lower(${who.email})`;
      return saved.idle_signout_seconds;
    };
    expect(await state()).toBe(900);
    const over = await page.request.fetch(accepted.request(), { data: { seconds: 3660 } });
    expect(over.ok()).toBe(false);
    const { error } = await over.json();
    expect(error?.data?.intafacedCode ?? error?.data?.cause?.code ?? error?.data?.code).toBe('identity.session_setting_out_of_range');
    expect(await state()).toBe(900);
    await leaveIdle(sql, family, 16);
    await out(page);
    expect((await liveFamilies(sql, who.email)).length).toBe(0);
    const many = person('nt');
    const pages = [];
    const live = () => liveFamilies(sql, many.email);
    let before;
    for (let i = 0; i < 4; i++) {
      const ctx = await browser.newContext();
      devices.push(ctx);
      await ctx.clearCookies();
      const fresh = await ctx.newPage();
      pages.push(fresh);
      if (!i) {
        await signUpInBrowser(fresh, many);
        await fresh.goto('/home');
      } else {
        const seen = mailedLines(many.email, 'new-device-code').length;
        await fresh.goto('/login?redirect=/home');
        await expectFront(fresh, 'next');
        await button(fresh, 'Password').click(wait);
        await fresh.getByLabel('Email, phone or handle', { exact: true }).fill(many.handle);
        await fresh.getByLabel('Password', { exact: true }).fill(many.password);
        await button(fresh, 'Sign in').click();
        await expect(fresh.getByRole('heading', { name: 'New on this browser' })).toBeVisible(wait);
        await fresh.getByLabel('The 6 digits', { exact: true }).fill(await nextMailedCode(many.email, seen, 20_000, 'new-device-code'));
      }
      await expectSignedIn(fresh, many);
      // Put the browser away between logins. A live Home would keep refreshing its session while others sign in.
      await fresh.goto('about:blank');
      if (i === 2) before = await live();
    }
    expect(before.length).toBe(3);
    const after = await live();
    after[0] = before[0];
    expect(after.length).toBe(3);
    expect(before.map((id) => after.includes(id))).toEqual([false, true, true]);
    await out(pages[0]);
    for (const fresh of pages.slice(1)) {
      await fresh.goto('/home');
      await fresh.reload();
      await expectFront(fresh, 'next');
      await expectSignedIn(fresh, many);
    }
  } finally {
    await Promise.all(devices.map((ctx) => ctx.close()));
    await sql.end();
    await restartService('identity');
  }
});
function person(prefix) {
  const handle = `${prefix}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

async function sessionRows(sql, email) {
  return sql`
    SELECT s.id, s.family_id, s.revoked, s.created_at FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE lower(u.email) = lower(${email}) ORDER BY s.created_at`;
}

/** The account's sign-in families that still hold a live session, oldest sign-in first. */
async function liveFamilies(sql, email) {
  const rows = await sessionRows(sql, email);
  const first = new Map();
  for (const row of rows) if (!first.has(row.family_id)) first.set(row.family_id, row.created_at);
  const live = new Set(rows.filter((row) => !row.revoked).map((row) => row.family_id));
  return [...first.keys()].filter((family) => live.has(family));
}

/** Moves every session of one sign-in back by `minutes`, as if the device had been left unused that long (TEST). */
async function leaveIdle(sql, family, minutes) {
  await sql`
    UPDATE sessions SET created_at = created_at - make_interval(mins => ${minutes}),
      last_used_at = last_used_at - make_interval(mins => ${minutes})
    WHERE family_id = ${family}`;
}
