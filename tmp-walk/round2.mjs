import { readFileSync } from 'node:fs';
import { wait, walk } from './lib.mjs';
const size = process.argv[2] ?? 'laptop';
await walk(size, 'round2', async (w) => {
  const { p, ok, btn, shot, text, until } = w;
  await wait(900); await shot('first');
  const earn = await text('.earn');
  ok('the sum can be redone by hand', /100 × 4 × \$5,000 × 2 = \$4,000,000\./.test(earn) && /bought and sold again/.test(earn) && /\$1,000, and 60% of that is yours/.test(earn), earn);
  await p.locator('.cost .lens').first().getByText('Bitcoin').click(); await wait(400); await shot('bitcoin'); await p.locator('.cost .lens').first().getByText('You earn').click(); if (w.phone) { await p.locator('.earn').scrollIntoViewIfNeeded(); await wait(300); await shot('earn'); }
  await w.lead('Six and one');
  await btn('let six made-up people join and trade').click();
  await until('some are through', async () => /[2-4] of 6 are through/.test(await text('.close-now')), 60);
  await p.reload(); await p.locator('.live').first().waitFor(); await btn('Group').click();
  await until('the rest are offered', async () => /made-up people are in: let the other/.test(await text('.close-now')), 30); await shot('reloaded');
  w.say('after the reload', await text('.close-now'));
  await btn(/^let the other/).click();
  await until('all six', async () => /Six made-up people are in/.test(await text('.close-now')), 90); await shot('six-in');
  ok('and nobody more is offered', !(await w.has(/let (six|the other)/)));
  await btn('Member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady(); await w.main().click();
  await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')));
  await btn(/^Leader/).click(); await btn('Close today now').click();
  await until('the pay', async () => /Matched/.test(await text('.really')), 60); await wait(500); await shot('closed');
  w.say('hero', await text('.hero')); w.say('really', await text('.really')); w.say('members', await text('.members')); w.say('way', await text('.way')); w.say('posts', await text('.posts'));
  ok('six are marked, one is not', (await p.locator('.members .item.made').count()) === 6 && (await p.locator('.members .item:not(.made):not(.open-place)').count()) === 1);
  const cut = await p.evaluate(() => [...document.querySelectorAll('.members .name, .really .kv span, .really .kv b, .hero p, .earn p')].filter((e) => (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > innerWidth) && getComputedStyle(e).display !== 'inline').map((e) => e.textContent));
  ok('nothing is cut off', cut.length === 0, cut.join(' | ')); if (w.phone) { await p.locator('.members').scrollIntoViewIfNeeded(); await wait(400); await shot('members'); }
  ok('beside the sum too', /of it is from made-up people/.test(await text('.hero')) && /Of it from made-up people/.test(await text('.really')));
  const [file] = await Promise.all([p.waitForEvent('download'), btn('Save all days').click()]); const csv = readFileSync(await file.path(), 'utf8'); w.say('file', csv);
  ok('and in the file', /of_it_from_made_up_people_usdc/.test(csv) && /,\d+\.\d+,\d+\.\d+,/.test(csv), csv);
}, { timezoneId: 'Asia/Makassar' });
await walk(size, 'unsent', async (w) => {
  const { p, ok, btn, shot, text, until } = w;
  await w.lead('Never sent'); await btn('Join it as a member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady();
  let cut = 0; await p.route('**/submit', (r) => { cut += 1; return r.abort(); }); await w.main().click(); await until('the line to be cut', async () => cut > 0); await wait(500); await shot('cut');
  await btn(/^Leader/).click(); const began = Date.now(); await btn(/^Close today now/).click(); await wait(300); await w.sheet(false);
  await until('the close', async () => /Matched/.test(await text('.really')), 30); w.say('closed after', Date.now() - began, 'ms'); ok('within seconds', Date.now() - began < 10_000); await shot('closed');
}, { timezoneId: 'Asia/Makassar' });
