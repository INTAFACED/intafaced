import { wait, walk } from './lib.mjs';
// The line dies around the press that buys. `lost`: the question never arrives. `late`: it arrives, and the answer is lost.
const size = process.argv[2] ?? 'laptop';
for (const step of ['prepare', 'submit'].filter((x) => !process.argv[3] || x === process.argv[3]))
  for (const how of ['lost', 'late'])
    for (const reload of [false, true])
      await walk(size, `line-${step}-${how}${reload ? '-reload' : ''}`, async (w) => {
        const { p, ok, shot, text, until, main, ctx } = w;
        await w.lead('Équipe de nuit'); await w.btn('Member').click(); await p.locator('.invite h1').waitFor(); await w.buyReady();
        let dead = false;
        const cut = (u) => (step === 'prepare' ? u.pathname === '/v1/orders/prepare' : /^\/v1\/orders\/[^/]+\/submit$/.test(u.pathname));
        // From the press on nothing gets through, except that a `late` one still arrives.
        await ctx.route((u) => u.pathname.startsWith('/v1/'), async (r) => {
          const u = new URL(r.request().url());
          if (!dead && !(armed && cut(u))) return r.continue();
          if (cut(u) && !dead) { dead = true; if (how === 'late') await r.fetch().catch(() => 0); }
          await r.abort('internetdisconnected').catch(() => 0);
        });
        let armed = true;
        await wait(300); await main().click(); await until('the line is dead', async () => dead); await wait(2500); await shot('dead');
        const offered = /^Buy/.test(await w.mainSays()) && (await main().isEnabled());
        w.say('dead:', (await text('.steps .pane')).slice(0, 260), '| press:', await w.mainSays());
        if (step === 'submit') ok('no Buy while nobody knows', !offered, await w.mainSays());
        if (reload) { dead = false; armed = false; await p.reload(); await wait(1500); } else { dead = false; armed = false; }
        await until('an end or a way on', async () => /^(Bought|It never went out|Your (first|next) trade)/.test(await text('.steps .pane')), 25); await wait(500); await shot('back');
        let now = await text('.steps .pane'); w.say('back:', now.slice(0, 300), '| press:', await w.mainSays());
        if (step === 'submit' && how === 'late') {
          ok('it says what became of it', /^Bought/.test(now) && /got lost/.test(now), now); ok('bought once', (await w.bought()) === 1, await text('.yours'));
          await w.btn('Another trade').click(); await until('the next order', async () => /^Your next trade/.test(await text('.steps .pane'))); ok('still once', (await w.bought()) === 1, await text('.yours'));
          return;
        }
        if (step === 'submit' && !/^Bought/.test(now)) ok('it says that it never went out', /^It never went out/.test(now), now);
        if (!/^Bought/.test(now)) { await wait(3000); await until('a press', async () => /^(Buy \d|Send it now)/.test(await w.mainSays())); await main().click(); }
        await until('the receipt', async () => /^Bought/.test(await text('.steps .pane')), 25); await wait(400); await shot('bought');
        ok('bought once', (await w.bought()) === 1, await text('.yours'));
      });
