// A full group that nobody has closed when the hour is over: today gets its rounded number, and the close after it is exact.
import { open, wait } from './lib.mjs';
const w = await open(process.argv[2] ?? 'laptop', 'hour-open', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok } = w;
const drawn = () => p.locator('.group-room svg path[stroke-dasharray]').count();
try {
  await w.lead('Full Hour');
  await btn('let six made-up people join and trade').waitFor();
  await btn('let six made-up people join and trade').click();
  await until('the six', async () => /Six made-up people are in/.test(await text('.close-now')), 60);
  await wait(3_600_000 - (Date.now() % 3_600_000) + 16_000);
  w.say('hero:', (await text('.hero')).slice(0, 400));
  w.say('really:', (await text('.really')).slice(0, 400));
  await w.shot('after-the-hour');
  ok('today has its rounded number', /about|\$15/.test(await text('.hero')), await text('.hero'));
  await btn('Close today now').click();
  await until('the pay', async () => /Matched/.test(await text('.really')), 40);
  await wait(800);
  await w.shot('closed');
  ok('closed, and nothing is drawn on top of it', (await drawn()) === 0, await text('.hero'));
  w.say('hero:', (await text('.hero')).slice(0, 300));
} catch (e) {
  ok('the walk', false, `${e.stack ?? e} ${await text('.hero')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
