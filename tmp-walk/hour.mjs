// A full group is closed by hand just before a full hour. Then the hour is over: what stands there must stay as it is.
import { open, wait } from './lib.mjs';
const w = await open(process.argv[2] ?? 'laptop', 'hour', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok } = w;
const drawn = () => p.locator('.group-room svg path[stroke-dasharray]').count();
try {
  await w.lead('Full Hour');
  await btn('let six made-up people join and trade').waitFor();
  await btn('let six made-up people join and trade').click();
  await until('the six', async () => /Six made-up people are in/.test(await text('.close-now')), 60);
  await btn('Close today now').click();
  await until('the pay', async () => /Matched/.test(await text('.really')), 40);
  await wait(500);
  const before = await text('.hero'), lines = await drawn();
  ok('closed before the hour', new Date().getUTCHours() === 22, new Date().toISOString());
  await wait(3_600_000 - (Date.now() % 3_600_000) + 16_000);
  w.say('now', new Date().toISOString());
  await w.shot('after-the-hour');
  ok('nothing new is drawn on top of the closed day', (await drawn()) === lines && lines === 0, `${lines} ${await drawn()}`);
  ok('and every word stays', (await text('.hero')) === before, `${before} ||| ${await text('.hero')}`);
} catch (e) {
  ok('the walk', false, `${e.stack ?? e} ${await text('.hero')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
