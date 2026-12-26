import { wait, walk } from './lib.mjs';
const size = process.argv[2] ?? 'laptop';
await walk(size, 'both', async (w) => {
  const { p, ok, btn, shot, text, until, main, phone } = w;
  const leader = () => btn(phone ? 'Leader’s side' : 'Leader'), group = (n) => until(`the group ${n}`, async () => (await text('.group-room .hero h1')).startsWith(n)), invited = (n) => until(`the invitation of ${n}`, async () => (await text('.steps')).includes(n) && !(await p.locator('.group-room').isVisible().catch(() => false)));
  await w.lead('Erste Gruppe'); await btn('Member').click(); await invited('Erste Gruppe'); await w.buyReady();
  for (let k = 0; k < 2; k++) { await leader().click(); await group('Erste Gruppe'); await btn('Member').click(); await invited('Erste Gruppe'); await until('the order', async () => /^Buy \d/.test(await w.mainSays())); }
  await wait(900); ok('the member’s side stays', /^Buy \d/.test(await w.mainSays()), await w.mainSays()); ok('back and forth without a question', w.net.filter((x) => x.endsWith('/v1/session')).length === 2, w.net);
  await p.reload(); await wait(1200); await until('the order after a reload', async () => /^Buy \d/.test(await w.mainSays())); ok('the member is still in after a reload', true);
  await leader().click(); await group('Erste Gruppe'); ok('and the leader still leads', true); await shot('leader-after-reload');
  // A second group of the same leader: its member is no dead end.
  await btn(phone ? 'Compare' : 'Compare').or(btn('Beside')).first().click(); await w.lead('Zweite Gruppe'); await btn('Member').click(); await invited('Zweite Gruppe'); await shot('second-invitation');
  ok('the second group can be joined', /Join/.test(await w.mainSays()), await text('.steps')); await w.buyReady(); await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')));
  await leader().click(); await group('Zweite Gruppe'); ok('back in the second group', true);
  // Words for a person
  await btn('Member').click(); await until('there', async () => /Another trade|Buy/.test(await text('.steps'))); if (await btn('Another trade').isVisible()) await btn('Another trade').click();
  await until('the order', async () => /^Buy/.test(await w.mainSays())); await p.getByLabel('Amount in dollars').fill('5'); await wait(400); await main().click(); await wait(900); await shot('five-dollars');
  const no = await text('.steps .no'); ok('five dollars is a sentence', /from \$10/.test(no) && !/asset|=/.test(no), no);
  await leader().click(); await group('Zweite Gruppe'); await btn('Compare').or(btn('Beside')).first().click();
  for (const [name, address, words] of [['Zweite Gruppe', '', /already/i], ['=1+1', '', /name/i], ['Neu', '0x12', /address/i], ['  ', '', /name/i]]) {
    await p.getByLabel('Name of your group').fill(name); await p.getByLabel('Payout address').first().fill(address); await btn('Make the link').click(); await wait(1500);
    const said = await text('.link-make .no'); ok(`refused in words: “${said}”`, words.test(said) && !/recipients|\.\d|_|regex/.test(said), said || (await text('.link-make')));
  }
  await shot('refused');
});
