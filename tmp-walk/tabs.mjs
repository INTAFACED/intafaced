// One browser, two tabs side by side: the leader in one, the invitation in the other.
import { BASE, open, wait } from './lib.mjs';
const w = await open(process.argv[2] ?? 'laptop', 'tabs', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok, phone } = w;
const money = async () => (await text('.hero .fig')).replace(/[^\d.]/g, '');
let q;
const says = async (sel) => (await q.locator(sel).filter({ visible: true }).first().innerText({ timeout: 4000 }).catch(() => '')).replace(/\s*\n\s*/g, ' / ');
const main = () => (phone ? q.locator('.dock .main-do') : q.locator('.steps .main-do').first());
const there = async (what, f, s = 30) => until(what, f, s);
try {
  await w.lead('Two Tabs');
  const link = () => p.locator('.addr').filter({ visible: true }).first().innerText({ timeout: 2000 });
  await until('the link', async () => /#invite=/.test(await link()));
  const hash = /#invite=[\w-]+/.exec(await link())[0];
  q = await w.ctx.newPage();
  q.setDefaultTimeout(12_000);
  await q.goto(`${BASE}/${hash}`);
  await there('the invitation in the second tab', async () => /Two Tabs/.test(await says('.invite h1')));
  ok('the second tab opens the invitation', true);
  await there('the press that buys', async () => {
    const s = q.locator('.sheet .main-do');
    if (await s.isVisible().catch(() => false)) await s.click();
    const l = await main().innerText({ timeout: 700 }).catch(() => '');
    if (/^Buy \d/.test(l)) return true;
    if (/Join|Make the/.test(l) && (await main().isEnabled())) await main().click();
    return false;
  }, 40);
  await main().click();
  await there('the receipt', async () => /^Bought/.test(await says('.steps .pane')), 40);
  const got = /to your leader \/ \$([\d.]+)/.exec(await says('.steps'))[1];
  await q.screenshot({ path: `shots/tabs-member-${phone ? 'phone' : 'laptop'}.png` });
  await p.bringToFront();
  await wait(1000);
  await w.shot('leader-after');
  ok('the leader’s tab still leads', (await text('.group-room .hero h1')).startsWith('Two Tabs'), await text('.hero'));
  await btn('Close today now').click();
  await wait(700);
  const asked = await p.locator('.sheet').isVisible();
  ok('the leader’s tab knows that somebody bought, and doesn’t ask', !asked, await text('.sheet'));
  if (asked) await btn('Close it now').click();
  await until('the exact pay', async () => (await money()) === got, 40);
  ok(`the exact pay $${got} in the first tab`, /Matched/.test(await text('.really')), await text('.really'));
  await w.shot('closed');
  // Both are loaded again, and each is still who they were.
  await p.reload();
  await q.reload();
  await until('the leader after a reload', async () => (await text('.group-room .hero h1')).startsWith('Two Tabs'));
  await q.bringToFront();
  await there('the member after a reload', async () => /Buy|Another trade|Bought/.test(await says('.steps')));
  ok('both tabs come back as who they were', true);
  // The member goes on trading while the leader looks.
  if (await q.getByRole('button', { name: 'Another trade' }).isVisible()) await q.getByRole('button', { name: 'Another trade' }).click();
  await there('the order again', async () => /^Buy \d/.test(await main().innerText({ timeout: 700 }).catch(() => '')));
  await main().click();
  await there('the second receipt', async () => /^Bought/.test(await says('.steps .pane')), 40);
  ok('and the member trades on', true);
  await p.bringToFront();
  await wait(1500);
  ok('the leader’s number stays until the day closes', (await money()) === got, await money());
} catch (e) {
  ok('the walk', false, `${e.stack ?? e}\nLEADER: ${await text('.hero')}\nMEMBER: ${q ? await says('.steps') : ''}`);
  await w.shot('error').catch(() => 0);
  await q?.screenshot({ path: 'shots/tabs-error-second.png' }).catch(() => 0);
}
await w.end();
