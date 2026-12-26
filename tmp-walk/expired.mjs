import { wait, walk } from './lib.mjs';
// The order never went out, and its owner leaves it for more than a minute. After that the page must offer a way on.
await walk(process.argv[2] ?? 'laptop', 'expired', async (w) => {
  const { p, ok, shot, text, until, main, ctx } = w;
  await w.lead('Spätschicht'); await w.btn('Member').click(); await until('there', async () => (await text('.steps')).includes('Spätschicht')); await w.buyReady();
  let cut = true; await ctx.route((u) => /^\/v1\/orders\/[^/]+\/submit$/.test(u.pathname), (r) => (cut ? r.abort('internetdisconnected') : r.continue()));
  await wait(300); await main().click(); await until('it never went out', async () => /^It never went out/.test(await text('.steps .pane'))); cut = false;
  await wait(75_000); await shot('after-a-minute'); w.say('after 75 s:', (await text('.steps .pane')).slice(0, 400), '| press:', await w.mainSays());
  if (/Send it now/.test(await w.mainSays())) { await main().click(); await wait(2500); await shot('sent-late'); w.say('sent late:', (await text('.steps .pane')).slice(0, 400), '| press:', await w.mainSays()); }
  const back = w.btn('Back to the order'); if (await back.isVisible().catch(() => false)) await back.click();
  await until('a new Buy', async () => /^Buy \d/.test(await w.mainSays()), 15); ok('a new order can be made', true); ok('nothing was bought', (await w.bought()) === 0, await text('.yours'));
  await main().click(); await until('the receipt', async () => /^Bought/.test(await text('.steps .pane'))); ok('and then bought once', (await w.bought()) === 1);
});
