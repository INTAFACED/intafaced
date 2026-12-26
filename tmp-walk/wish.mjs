import { wait, walk } from './lib.mjs';
for (const size of ['laptop', 'phone'].filter((x) => !process.argv[2] || x === process.argv[2]))
  await walk(size, 'wish', async (w) => {
    const { p, ok, btn, shot, text, until, main } = w;
    const began = Date.now();
    await wait(900); await shot('first'); const named = await p.getByLabel('Your name or handle').isVisible(); if (named) await p.getByLabel('Your name or handle').fill('@nightshift');
    await w.lead("Nino's group");
    await wait(500); await shot('leader-new');
    ok('a name with an apostrophe', (await text('.hero h1')).startsWith("Nino's group"), await text('.hero'));
    await btn('Close today now').click(); await p.locator('.sheet').waitFor(); await shot('asked');
    await btn('Go to the member’s side').click(); await p.locator('.invite h1').waitFor(); await wait(500); await shot('invited'); if (named) ok('the invitation names the leader', /@nightshift/.test(await text('.invite')), await text('.invite'));
    await w.buyReady(); await wait(300); await shot('order'); const before = await text('.steps');
    await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); await wait(400); await shot('bought');
    const receipt = await text('.steps'), leaderGot = /to your leader \/ \$([\d.]+)/.exec(receipt)?.[1];
    w.say('before:', before.slice(0, 330)); w.say('receipt:', receipt.slice(0, 330));
    ok('the way to the leader’s side stands under the receipt', /on the leader’s side/.test(await w.mainSays()), await w.mainSays());
    await main().click(); await btn('Close today now').waitFor(); await btn('Close today now').click();
    const pressed = Date.now(); await until('the exact pay', async () => (await text('.hero .fig')).replace(/[^\d.]/g, '') === leaderGot, 60); await wait(400); await shot('closed');
    ok(`the exact pay ${leaderGot} stands there after ${((Date.now() - pressed) / 1000).toFixed(1)} s, all in ${((Date.now() - began) / 1000).toFixed(0)} s`, true);
    ok('it matches', /Matched/.test(await text('.really')), await text('.really'));
    ok('the member stands there', /1 joined|1 \/ joined/.test(await text('.way')) && /Member 1/.test(await text('.members')), await text('.way'));
    ok('the press is gone, once a day', !(await btn('Close today now').isVisible()), await text('.hero'));
    w.say('hero:', await text('.hero')); w.say('really:', await text('.really'));
    // Later trades are still counted tonight: the member goes on, and the leader's number stays.
    await btn('Member').click(); await until('another trade', async () => /Buy|Another trade/.test(await text('.steps')));
    await wait(1200); ok('the member’s side stays', /Buy|Another trade/.test(await text('.steps')) && !(await p.locator('.group-room').isVisible())); await shot('member-again');
  }, { timezoneId: 'Asia/Makassar' });
