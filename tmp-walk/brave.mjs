import { wait, walk } from './lib.mjs';
// Brave says that it has a wallet also when none was ever set up, and that one never answers. The other way in is a tab that was left open too long.
for (const size of ['laptop', 'phone'].filter((x) => !process.argv[2] || x === process.argv[2]))
  await walk(size, 'brave', async (w) => {
    const { p, ctx, ok, btn, shot, text, until, main } = w;
    await ctx.addInitScript(() => { window.ethereum = { isBraveWallet: true, request: () => new Promise(() => {}), on: () => 0 }; });
    await p.reload(); await p.getByLabel('Name of your group').waitFor(); await wait(500); await shot('first');
    await p.getByLabel('Name of your group').fill("Nino's group"); await p.getByLabel('Your name or handle').fill('@nightshift'); await p.getByLabel('Your name or handle').press('Enter');
    await until('the group', async () => { await w.sheet(); return (await text('.hero h1')).startsWith("Nino's"); }); ok('Enter in the second field makes the link', true);
    await btn('Join it as a member').click(); await p.locator('.invite h1').waitFor(); await wait(400); await shot('invited');
    await w.buyReady(); await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); ok('bought with the page’s own wallet', true);
    await btn('Another trade').click(); await until('Buy again', async () => /^Buy \d/.test(await w.mainSays()));
    // The door shuts: every question is sent to somebody else's page.
    await ctx.route('**/v1/**', (r) => r.fulfill({ status: 302, headers: { location: 'https://door.example/login' } }));
    await main().click(); await until('what helps', async () => /Load the page again/.test(await text('.steps'))); await wait(900); await shot('shut'); const no = await p.locator('.steps .no').boundingBox(), foot = w.phone ? await p.locator('.dock').boundingBox() : null; ok('and all of it can be read', no && (!foot || no.y + no.height <= foot.y), JSON.stringify([no, foot])); ok('it says to load the page again', true); ok('nothing says that it was bought', !/^Bought/.test(await text('.steps .pane')), await text('.steps'));
    await ctx.unroute('**/v1/**'); await p.reload(); await until('Buy again', async () => /^Buy \d/.test(await w.mainSays()), 30); ok('after loading again they go on, with one trade', (await w.bought()) === 1, await w.bought());
  }, { timezoneId: 'Asia/Makassar' });
