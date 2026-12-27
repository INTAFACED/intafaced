// A group closed by hand before midnight UTC, traded in again, and the day closed by hand once it is over: no new total ever stands beside the old number of that day.
import { open, wait } from './lib.mjs';
const size = process.argv[2] ?? 'laptop', w = await open(size, 'ended', { timezoneId: 'Asia/Makassar' }), { p, btn, text, until, ok, shot } = w;
const got = async () => /to your leader \/ \$([\d.]+)/.exec(await text('.steps'))?.[1];
const units = (t) => { const [a, b = ''] = t.split('.'); return BigInt(a + b.padEnd(18, '0')); };
const fig = async () => (await text('.hero .fig')).replace(/[^\d.]/g, '');
try {
  await wait(500); await w.lead('Old desk'); await btn('Join it as a member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady(); await w.main().click();
  await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); const first = await got();
  await w.main().click(); await btn('Close today now').click(); await until('the pay', async () => (await fig()) === first, 40);
  await btn(size === 'phone' ? 'Member' : 'Member').click(); await btn('Another trade').click(); await w.buyReady(); await w.main().click();
  await until('the second receipt', async () => /^Bought/.test(await text('.steps .pane')) && (await w.bought()) === 2); await wait(600); const second = await got();
  await btn(/^Leader/).click(); await until('the group', async () => (await fig()) === first); ok('all of it before midnight', new Date().getUTCHours() === 23, new Date().toISOString());
  await wait(86_400_000 - (Date.now() % 86_400_000) + 14_000); await until('the press for the ended day', async () => btn(/^Close the day that ended/).isVisible(), 30); await shot('new-day');
  const both = units(first) + units(second), odd = [], seen = new Set();
  await btn(/^Close the day that ended/).click();
  for (const end = Date.now() + 14_000; Date.now() < end; await wait(40)) {
    const now = await p.evaluate(() => { const t = (s) => document.querySelector(s)?.textContent ?? ''; const kv = [...document.querySelectorAll('.really .kv')].map((x) => x.textContent); const side = [...document.querySelectorAll('.side-fig')].filter((x) => !x.hidden).map((x) => x.textContent); return { fig: t('.hero .fig').replace(/[^\d.]/g, ''), day: (kv.find((x) => /add up to/.test(x)) ?? '').replace(/[^\d.]/g, ''), side: side.find((x) => /Yesterday/.test(x)) ?? '' }; });
    seen.add(JSON.stringify(now)); if (now.fig && now.day && units(now.fig) !== units(now.day)) odd.push(JSON.stringify(now));
  }
  await shot('closed'); w.say('seen', [...seen].join(' ')); ok('the total and the day are never of two moments', odd.length === 0, [...new Set(odd)].join(' '));
  ok('both trades are in, each once', units(await fig()) === both, `${await fig()} and ${first} + ${second}`); ok('matched', /Matched/.test(await text('.really')));
} catch (e) { ok('the walk', false, `${e.stack ?? e}\n${(await text()).slice(0, 900)}`); await shot('error'); }
await w.end();
