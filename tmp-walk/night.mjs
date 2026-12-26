// The leader closes the day by hand, a member trades again, and then the night comes: the whole day takes the place of the first count.
import { execSync } from 'node:child_process';
import { open, wait } from './lib.mjs';
const w = await open(process.argv[2] ?? 'laptop', 'night', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok, phone } = w;
const money = async () => (await text('.hero .fig')).replace(/[^\d.]/g, '');
const units = (s) => BigInt(s.split('.')[0]) * 10n ** 12n + BigInt((s.split('.')[1] ?? '').padEnd(12, '0'));
const got = async () => {
  await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')), 40);
  return /to your leader \/ \$([\d.]+)/.exec(await text('.steps'))[1];
};
try {
  await w.lead('Night Shift');
  await btn('Join it as a member').click();
  await p.locator('.invite h1').waitFor();
  await w.buyReady();
  await w.main().click();
  const first = await got();
  await w.main().click();
  await btn('Close today now').click();
  await until('the first pay', async () => (await money()) === first, 40);
  await btn('Member').click();
  await until('the press for another', async () => /Another trade/.test(await text('.steps')));
  await btn('Another trade').click();
  await p.getByLabel('Amount in dollars').fill('2000');
  await wait(400);
  await w.main().click();
  await until('the second receipt', async () => /^Bought/.test(await text('.steps .pane')) && (await got()) !== first, 40);
  const second = await got();
  await btn(phone ? 'Leader’s side' : 'Leader').click();
  await wait(2500);
  ok('what is traded later moves nothing before the night', (await money()) === first, await money());
  w.say('before the night:', (await text('.hero')).slice(0, 330));
  await w.shot('before');
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  execSync(`sudo date -u -s "${day} 01:01:40"`);
  w.say('the clock says', new Date().toISOString());
  const t = performance.now();
  await until('the whole day', async () => units(await money()) === units(first) + units(second), 200);
  await wait(600);
  await w.shot('after');
  ok(`the whole day took its place after ${((performance.now() - t) / 1000).toFixed(0)} s: $${first} and $${second} are $${await money()}, each once`, /Matched/.test(await text('.really')), await text('.really'));
  w.say('after the night:', (await text('.hero')).slice(0, 420));
  w.say('really:', (await text('.really')).slice(0, 300));
  w.say('members:', (await text('.members')).slice(0, 200));
} catch (e) {
  ok('the walk', false, `${e.stack ?? e}\nSTANDS THERE: ${await text('.hero')} | ${await text('.steps')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
