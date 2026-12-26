// Somebody stands just before Buy while the beta takes a new version underneath them. They go on without loading the page again.
import { execSync } from 'node:child_process';
import { open, wait } from './lib.mjs';
const w = await open('laptop', 'update', { timezoneId: 'Asia/Makassar' });
const { p, btn, text, until, ok } = w;
const service = () => execSync("pgrep -f '[s]vc-partner-desk/dist/index.js' || true", { encoding: 'utf8' }).trim();
try {
  await w.lead('Through It');
  await btn('Join it as a member').click();
  await p.locator('.invite h1').waitFor();
  await w.buyReady();
  const before = service();
  w.say('waits just before Buy; the service is process', before);
  await until('the new version', async () => { const now = service(); return now !== '' && now !== before; }, 1500);
  w.say('the service is a new process', service());
  // The very moment after it: somebody presses while it may still be starting.
  await w.main().click();
  await until('an answer', async () => /Bought|can’t be reached|Try again|find out|open/i.test(await text('.steps')), 60);
  w.say('says:', (await text('.steps')).slice(0, 260));
  await w.shot('just-after');
  await until('the receipt or the press again', async () => {
    if (/^Bought/.test(await text('.steps .pane'))) return true;
    if (/^Buy \d/.test(await w.mainSays()) && (await w.main().isEnabled())) await w.main().click();
    await wait(1500);
    return false;
  }, 90);
  const got = /to your leader \/ \$([\d.]+)/.exec(await text('.steps'))[1];
  await w.main().click();
  await btn('Close today now').click();
  await until('the exact pay', async () => (await text('.hero .fig')).replace(/[^\d.]/g, '') === got, 60);
  ok(`one purchase, and the exact pay $${got}, through an update of the beta and without loading the page again`, /Matched/.test(await text('.really')), await text('.really'));
  await w.shot('closed');
  await btn('Member').click();
  await wait(1500);
  ok('bought once', (await w.bought()) === 1, await text('.yours'));
} catch (e) {
  ok('the walk', false, `${e.stack ?? e}\n${await text('.hero')} | ${await text('.steps')}`);
  await w.shot('error').catch(() => 0);
}
await w.end();
