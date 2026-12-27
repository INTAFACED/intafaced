// The runner's clock stands just before midnight UTC, which is 08:00 on the reader's clock: a day changes while somebody tries it.
import { open, wait } from './lib.mjs';
const size = process.argv[2] ?? 'laptop', more = { timezoneId: 'Asia/Makassar' };
const a = await open(size, 'midnight-before', more);
let b;
const got = async (w) => /to your leader \/ \$([\d.]+)/.exec(await w.text('.steps'))?.[1];
const buy = async (w) => { await w.buyReady(); await w.main().click(); await w.until('the receipt', async () => /^Bought/.test(await w.text('.steps .pane'))); return got(w); };
const pay = (w, want) => w.until('the exact pay', async () => (await w.text('.hero .fig')).replace(/[^\d.]/g, '') === want, 40);
try {
  // One buys before midnight.
  await wait(500); await a.lead('Before eight'); const join = await a.btn('Join it as a member').isVisible(); await a.btn(join ? 'Join it as a member' : 'Member').click(); await a.p.locator('.invite h1').waitFor(); const first = await buy(a);
  await a.main().click(); await a.btn('Close today now').waitFor(); await a.shot('bought');
  // Another only makes the link before midnight.
  b = await open(size, 'midnight-after', more); await wait(500); await b.lead('After eight'); await b.shot('link-made');
  const at = new Date(); a.ok('all of it before midnight', at.getUTCHours() === 23, at.toISOString());
  await wait(86_400_000 - (Date.now() % 86_400_000) + 14_000);
  a.say('now', new Date().toISOString()); await a.shot('new-day'); await b.shot('new-day');
  const pressA = a.p.locator('.close-now button').filter({ visible: true }).first();
  a.say('its press says:', await pressA.innerText()); a.ok('who bought before midnight closes that day', !/today/.test(await pressA.innerText()), await a.text('.hero'));
  b.ok('who only made the link still reads the next step', (!join || (await b.btn('Join it as a member').isVisible())) && (await b.btn('Close today now').isVisible()), await b.text('.hero'));
  if (/the day began/.test(await b.text('.hero')) || !/link made/.test(await b.text('.hero'))) b.ok('the line shows the day that is counted next', !/link made/.test(await b.text('.hero'))); else b.say('the line still shows the day of the link');
  { const said = await a.text('.hero'), other = await b.text('.hero');
    a.say('before nine, one who sold yesterday:', said); b.say('before nine, one who only has a link:', other);
    a.ok('the words and the line name the same count, this morning', /Counted when the day closes, about 09:00(?! tomorrow)/.test(said) && /within the hour/.test(said), said);
    b.ok('and the other one tomorrow, in both', /about 09:00 tomorrow/.test(other) && !/within the hour/.test(other), other); }
  await pressA.click(); await pay(a, first); await wait(500); a.ok(`the exact pay ${first} of the day before`, /Matched/.test(await a.text('.really')), await a.text('.really')); await a.shot('closed');
  a.say('hero:', await a.text('.hero')); a.say('really:', await a.text('.really'));
  a.ok('and today can still be closed', await a.btn('Close today now').isVisible(), await a.text('.hero'));
  await b.btn('Close today now').click(); await b.p.locator('.sheet').waitFor(); b.ok('and is asked before the day is spent on nothing', /anybody bought/.test(await b.text('.sheet')));
  await b.btn('Go to the member’s side').click(); await b.p.locator('.invite h1').waitFor(); const second = await buy(b); await b.main().click(); await b.btn('Close today now').click(); await pay(b, second);
  await wait(500); b.ok(`the exact pay ${second}`, /Matched/.test(await b.text('.really')), await b.text('.really')); b.say('hero:', await b.text('.hero')); b.say('really:', await b.text('.really')); await b.shot('closed');
} catch (e) { a.ok('the walk', false, `${e.stack ?? e}\nA: ${(await a.text()).slice(0, 700)}\nB: ${b ? (await b.text()).slice(0, 700) : ''}`); await a.shot('error'); await b?.shot('error'); }
await a.end(); await b?.end();
