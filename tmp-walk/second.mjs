import { wait, walk } from './lib.mjs';
for (const size of ['phone', 'laptop'].filter((x) => !process.argv[2] || x === process.argv[2]))
  await walk(size, 'second', async (w) => {
    const { p, ok, btn, shot, text, until, phone } = w;
    ok('the first room is called Compare', await btn('Compare').isVisible()); ok('it says what the money is', /Not real money/.test(await text('.bar')), await text('.bar')); await shot('first');
    for (const [name, address, words] of [['INTAFACED', '', /name of your own/], ['Hyperliquid Support', '', /name of your own/], ['Neu', '0x' + '0'.repeat(40), /Nobody has the key/]]) {
      await p.getByLabel('Name of your group').fill(name); await p.getByLabel('Payout address').first().fill(address); await btn('Make the link').click(); await until('words', async () => { await w.sheet(); return await text('.link-make .no'); });
      const said = await text('.link-make .no'); ok(`${name}: “${said}”`, words.test(said), said);
    }
    await p.getByLabel('Payout address').first().fill(''); await w.lead('Night Shift'); await btn('Member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady(); await shot('order');
    const order = await text('.steps .pane'), n = (re) => Number(re.exec(order)?.[1]); const fee = n(/App fee, 0\.025% \/ \$([\d.]+)/), part = n(/of it to your leader \/ \$([\d.]+)/);
    ok(`before the trade ${part} is 60% of ${fee}`, Math.abs(part - fee * 0.6) < 1e-7 && fee > 0, order);
    // Leaving asks first
    await btn('Leave Night Shift').click(); await p.locator('.sheet').waitFor(); await shot('leave-asked'); const calls = w.net.length; await btn('Stay').click(); await wait(600);
    ok('Stay means nothing happened', w.net.length === calls && /^Buy/.test(await w.mainSays()), w.net.slice(calls));
    // Back: member → group → compare, and a question closes first
    await btn(phone ? 'Leader’s side' : 'Leader').click(); await until('the group', async () => (await text('.group-room .hero h1')).startsWith('Night Shift'));
    await p.goBack(); await until('the member', async () => /Night Shift/.test(await text('.steps'))); ok('Back from the group leads to the member', true);
    await p.goForward(); await until('the group', async () => (await text('.group-room .hero h1')).startsWith('Night Shift')); ok('and forward again', true);
    await btn('Close today now').click(); await p.locator('.sheet').waitFor(); await p.goBack(); await wait(500);
    ok('Back closes the question and stays', !(await p.locator('.sheet').isVisible()) && (await p.locator('.group-room').isVisible()), p.url());
    await p.goBack(); await until('the member', async () => /Night Shift/.test(await text('.steps')));
    let left = 0; for (; left < 6; left++) { await p.goBack().catch(() => 0); await wait(500); if (/Go back once more/.test(await text('.toast'))) break; if (!p.url().startsWith('http')) break; }
    ok('the last one says so before it leads out', /Go back once more/.test(await text('.toast')) && p.url().startsWith('http'), `${left} ${p.url()}`); await shot('back-at-the-start');
    // Leaving for real, and Not now at the signature
    await btn('Member').click(); await w.until('the order', async () => /^Buy/.test(await w.mainSays())); await btn('Leave Night Shift').click(); await p.locator('.sheet').waitFor(); await btn('Leave').click(); await until('the signature', async () => /end the fee/.test(await text('.sheet'))); await btn('Not now').click(); await wait(1200); await shot('left-not-signed');
    ok('it says truly that they left', /You left the group/.test(await text('.steps')), await text('.steps'));
  }, { timezoneId: 'Asia/Makassar' });
