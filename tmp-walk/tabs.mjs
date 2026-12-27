// Two windows of one person: the first one loses its answer, the second one presses Buy.
import { open, wait } from './lib.mjs';
const size = process.argv[2] ?? 'laptop', w = await open(size, 'tabs', { timezoneId: 'Asia/Makassar' }), { p, ctx, btn, text, until, ok, phone } = w;
let q;
try {
  await wait(500); await w.lead('Two windows'); await btn('Join it as a member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady();
  q = await ctx.newPage(); q.setDefaultTimeout(12_000); await q.goto(p.url());
  const main = () => (phone ? q.locator('.dock .main-do') : q.locator('.steps .main-do').first()), says = async () => (await q.locator('.steps').innerText()).replace(/\s*\n\s*/g, ' / ');
  await until('Buy in the second window', async () => /^Buy \d/.test(await main().innerText()), 30);
  let lost = 0;
  await p.route('**/v1/orders/*/submit', async (r) => { await r.fetch(); lost++; await r.abort(); });
  await w.main().click(); await until('the first window reads it all the same', async () => /^Bought/.test(await text('.steps .pane')), 40);
  ok('its answer was lost', lost === 1); w.say('first window:', await text('.steps .pane')); await w.shot('first');
  await main().click(); await until('the second window', async () => /This press bought nothing/.test(await says()), 40); await wait(400);
  w.say('second window:', await says()); await q.screenshot({ path: `shots/tabs-${size}-second.png` });
  ok('the second window says that it bought nothing', /^Bought/.test(await says()) && !/The answer to your press got lost/.test(await says()));
  const orders = async () => q.locator('.yours .item').count();
  if (!phone) ok('one order in all', (await orders()) === 1, String(await orders()));
  await q.getByRole('button', { name: 'Another trade' }).filter({ visible: true }).first().click(); await until('Buy again', async () => /^Buy \d/.test(await main().innerText()));
  await main().click(); await until('its own purchase', async () => /^Bought/.test(await says()) && !/bought nothing/.test(await says()), 40);
  ok('the next press buys', true); if (!phone) ok('two in all', (await orders()) === 2, String(await orders()));
} catch (e) { ok('the walk', false, `${e.stack ?? e}\nFIRST: ${(await text()).slice(0, 600)}\nSECOND: ${q ? (await q.locator('body').innerText()).slice(0, 600) : ''}`); await w.shot('error'); await q?.screenshot({ path: `shots/tabs-${size}-error.png` }); }
await w.end();
