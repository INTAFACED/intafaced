import { open, wait } from './lib.mjs';
// Two people: the leader on a laptop makes the link, and somebody else opens it for the first time, on a phone, through whatever stands in front.
const [a, b] = (process.env.SEATS ?? ',').split(','), L = await open('laptop', 'link', { seat: a, timezoneId: 'Asia/Makassar' });
let M;
try {
  await L.p.waitForTimeout(600); if (await L.p.getByLabel('Your name or handle').isVisible()) await L.p.getByLabel('Your name or handle').fill('@nightshift');
  await L.lead('Two People'); await L.until('the link', async () => /#invite=/.test(await L.text('.bar'))); const hash = /#invite=[\w-]+/.exec((await L.text('.bar')).replace(/\s|\//g, ''))[0];
  M = await open('phone', 'link', { seat: b, hash, timezoneId: 'Asia/Makassar' });
  await M.until('the invitation', async () => /Two People/.test(await M.text('.invite h1')), 30); await M.shot('invitation'); M.ok('the link opens the invitation at the first visit', true);
  await M.buyReady(); await M.main().click(); await M.until('the receipt', async () => /^Bought/.test(await M.text('.steps .pane')), 40); const got = /to your leader \/ \$([\d.]+)/.exec(await M.text('.steps'))?.[1]; M.ok('bought', Boolean(got)); await wait(300); await M.shot('bought');
  await L.btn('Close today now').click(); await wait(600); if (await L.p.locator('.sheet').isVisible()) await L.btn('Close it now').click();
  const t = Date.now(); await L.until('the pay', async () => (await L.text('.hero .fig')).replace(/[^\d.]/g, '') === got, 60); await wait(400); await L.shot('paid'); L.ok(`the leader reads ${got} after ${Date.now() - t} ms`, /Matched/.test(await L.text('.really')), await L.text('.really'));
  L.ok('Member 1 stands there', /Member 1/.test(await L.text('.members')), await L.text('.members'));
} catch (e) { L.ok('the walk', false, String(e.stack ?? e)); await L.shot('error'); await M?.shot('error'); }
await L.end(); await M?.end();
