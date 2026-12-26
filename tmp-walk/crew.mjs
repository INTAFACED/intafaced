import { wait, walk } from './lib.mjs';
for (const size of ['laptop', 'phone'].filter((x) => !process.argv[2] || x === process.argv[2]))
  await walk(size, 'crew', async (w) => {
    const { p, ok, btn, shot, text, until } = w;
    await w.lead('Night Shift'); await until('the group', async () => (await text('.hero h1')).startsWith('Night Shift'));
    await btn('let six made-up people join and trade').waitFor(); await wait(2700); await shot('offered'); const began = Date.now();
    await btn('let six made-up people join and trade').click(); await until('some are through', async () => /[2-4] of 6 are through/.test(await text('.close-now')), 60); await shot('on-their-way');
    await until('all of them', async () => /Six made-up people are in/.test(await text('.close-now')), 90); w.say('they took', Date.now() - began, 'ms'); await shot('in');
    const pressed = Date.now(); await btn('Close today now').click(); await until('the pay', async () => /Matched/.test(await text('.really')), 90); w.say('closing took', Date.now() - pressed, 'ms'); await wait(400); await shot('full');
    ok('six joined, five signed, five trade', /6 \/ joined/.test(await text('.way')) && /5 \/ signed the fee/.test(await text('.way')) && /5 \/ trade/.test(await text('.way')), await text('.way'));
    ok('more than $15 for the leader', Number((await text('.hero .fig')).replace(/[^\d.]/g, '')) > 15, await text('.hero')); w.say('members', await text('.members')); w.say('hero', await text('.hero'));
    ok('it is offered once', !(await btn('let six made-up people join and trade').isVisible()));
    await btn('Member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady(); ok('one can still join and trade oneself', /^Buy/.test(await w.mainSays()), await w.mainSays());
  }, { timezoneId: 'Asia/Makassar' });
