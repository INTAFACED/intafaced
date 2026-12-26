// Somebody comes back day after day: trades on the member's side, closes the day, and once leaves it to the night.
import { execSync } from 'node:child_process';
import { open, wait } from './lib.mjs';
const size = process.argv[2] ?? 'laptop';
const w = await open(size, 'days', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok, phone } = w;
const units = (s) => BigInt(s.split('.')[0]) * 10n ** 12n + BigInt((s.split('.')[1] ?? '').padEnd(12, '0'));
const money = async () => units((await text('.hero .fig')).replace(/[^\d.]/g, ''));
const start = Date.now();
const jump = (n, t) => execSync(`sudo date -u -s "${new Date(start + n * 86_400_000).toISOString().slice(0, 10)} ${t}"`);
const words = () => p.evaluate(() => {
  const all = [...document.querySelectorAll('.glass svg text')].filter((t) => t.checkVisibility() && t.textContent.trim() && t.getBoundingClientRect().width).map((t) => ({ t: t.textContent.trim(), b: t.getBoundingClientRect(), v: t.ownerSVGElement }));
  const out = [];
  for (const [i, x] of all.entries()) {
    const v = x.v.getBoundingClientRect();
    if (x.b.left < v.left - 4 || x.b.right > v.right + 4) out.push(`cut: ${x.t}`);
    for (const y of all.slice(i + 1)) {
      if (x.v !== y.v) continue;
      const wide = Math.min(x.b.right, y.b.right) - Math.max(x.b.left, y.b.left), high = Math.min(x.b.bottom, y.b.bottom) - Math.max(x.b.top, y.b.top);
      if (wide > 1 && high > 3) out.push(`“${x.t}” on “${y.t}”`);
    }
  }
  return out;
});
const got = async () => { await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')), 40); return units(/to your leader \/ \$([\d.]+)/.exec(await text('.steps'))[1]); };
const leader = () => btn(phone ? 'Leader’s side' : 'Leader');
let sum = 0n;
try {
  await w.lead('Every Day');
  await btn('Join it as a member').click();
  await p.locator('.invite h1').waitFor();
  await w.buyReady();
  await w.main().click();
  sum += await got();
  await w.main().click();
  await btn('Close today now').click();
  await until('day 1', async () => (await money()) === sum, 40);
  for (const [n, dollars, byHand] of [[1, '2000', true], [2, '500', false], [3, '1500', true], [4, '4000', true]]) {
    jump(n, '08:00:00');
    await p.reload();
    await until('the group again', async () => (await text('.group-room .hero h1')).startsWith('Every Day'), 40);
    await wait(900);
    if (n === 3) { await until('the day nobody closed', async () => (await money()) === sum, 90); ok('the day nobody closed stands there by itself', true); }
    ok(`day ${n + 1}, before the trade: every word has its place`, (await words()).length === 0, (await words()).join(' | '));
    await btn('Member').click();
    await until('the member’s side', async () => /Another trade|Buy \d|Your first trade/.test(await text('.steps')) || /^Buy/.test(await w.mainSays()), 40);
    if (await btn('Another trade').isVisible()) await btn('Another trade').click();
    await w.buyReady();
    await p.getByLabel('Amount in dollars').fill(dollars);
    await wait(500);
    await w.main().click();
    sum += await got();
    ok(`day ${n + 1}, the member’s side: every word has its place`, (await words()).length === 0, (await words()).join(' | '));
    if (n === 4) await w.shot('member');
    await leader().click();
    await btn('Close today now').waitFor();
    if (!byHand) continue;
    await btn('Close today now').click();
    await until(`day ${n + 1}`, async () => (await money()) === sum, 60);
    await wait(900);
    ok(`day ${n + 1}, closed: the sum is exact and every word has its place`, (await words()).length === 0, (await words()).join(' | '));
    await w.shot(`day-${n + 1}`);
  }
  w.say('hero:', (await text('.hero')).slice(0, 500));
} catch (e) {
  ok('the walk', false, `${e.stack ?? e}\nSUM ${sum}\n${await text('.hero')} | ${await text('.steps')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
