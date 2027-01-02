// World: none
import { test } from './journey.mjs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeContext } from '../../../../tooling/scripts/local-test-gates.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';
import { STACK_PORTS } from './stack.mjs';

// A look at the console's shop alarms on this machine alone: it raises one of its own, reads it, settles it and takes that back.
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));
async function db(run) {
  const ctx = await makeContext({ log: () => undefined });
  const { default: postgres } = createRequire(path.join(REPO, 'services', 'svc-ledger', 'package.json'))('postgres');
  const sql = postgres(`postgres://svc_bank:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${ctx.marker.ports.postgres ?? STACK_PORTS.postgres}/intafaced_local_test`, { max: 1, onnotice: () => {} });
  try { return await run(sql); } finally { await sql.end(); }
}
const say = (...x) => console.log('LOOK', ...x);
const words = async (l) => (await l.innerText().catch((e) => `none: ${String(e.message).slice(0, 80)}`)).replace(/\s+/g, ' ');

test('a staff member reads, settles and reopens a shop alarm', async ({ page }, info) => {
  test.setTimeout(240_000);
  const plan = '77777777-7777-4777-8777-777777777777';
  await db((sql) => sql`INSERT INTO bank.shop_alarms(kind, ref, says, at_ms) VALUES ('paid_twice', ${plan}, ${`Payment ${plan} reached its shop after the customer had paid another way. They have their dollars back; ask the shop for the rupiah.`}, ${Date.now() - 60_000})`);
  const shot = async (n) => { const file = info.outputPath(`${n}.png`); await page.screenshot({ path: file, fullPage: true }); await info.attach(n, { path: file, contentType: 'image/png' }); };
  await founderSignIn(page, 'a');
  say('home', (await words(page.locator('body'))).slice(0, 900));
  await page.goto(`${ADMIN}/bank-ops`, { waitUntil: 'load' });
  const read = page.getByTestId('read-bank.shop-alarms');
  await read.waitFor({ timeout: 30_000 });
  say('sections', (await page.locator('[data-testid^="section-"] h2, [data-testid^="section-"] h3').allInnerTexts()).join(' | '));
  const top = await read.evaluate((e) => Math.round(e.getBoundingClientRect().top + scrollY));
  say('alarms stand', top, 'px down of', await page.evaluate(() => document.documentElement.scrollHeight));
  say('read', (await words(read)).slice(0, 1200));
  await shot('1-list');
  const open = async () => { const b = read.getByRole('button').filter({ hasNotText: /CSV|Refresh/ }); say('buttons', (await b.allInnerTexts()).join(' | ')); const d = read.getByRole('button', { name: /Open|Details|Show/ }).first(); if (await d.count()) await d.click(); else await read.getByRole('row').nth(1).click(); await page.waitForTimeout(800); };
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.reload({ waitUntil: 'load' }); await read.waitFor({ timeout: 30_000 }); await page.waitForTimeout(1200);
    say(size.width, 'sideways', await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'table wider than its box', await read.locator('.dk-table-wrap').first().evaluate((e) => e.scrollWidth - e.clientWidth).catch(() => 'none'));
    await open();
    const form = page.getByTestId('shop-alarm-settle');
    say('detail', (await words(page.getByTestId('row-detail').first())).slice(0, 1200));
    say('form', await words(form)); await shot(`2-open-${size.width}`);
    const box = form.locator('textarea'), send = form.locator('button[type=submit]');
    say('empty reason: button off', await send.isDisabled());
    await box.fill('The shop gave the rupiah back in cash, I have their receipt.');
    say('button', await words(send), JSON.stringify(await send.boundingBox())); await send.click(); await page.waitForTimeout(3500);
    say('after settled', (await words(read)).slice(0, 1200)); await shot(`3-settled-${size.width}`);
    say('db', JSON.stringify(await db((sql) => sql`SELECT kind, ended_ms IS NOT NULL AS ended, settled_why, again_why FROM bank.shop_alarms ORDER BY id`)));
    if (!(await form.count())) await open();
    say('form now', await words(form));
    if (await box.count()) { await box.fill('The receipt was for another payment.'); await send.click(); await page.waitForTimeout(3500); }
    say('after taking it back', (await words(read)).slice(0, 1400)); await shot(`4-back-${size.width}`);
    say('db', JSON.stringify(await db((sql) => sql`SELECT kind, ended_ms IS NOT NULL AS ended, settled_why, again_why FROM bank.shop_alarms ORDER BY id`)));
  }
});
