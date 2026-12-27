// Mistakes put in on purpose, one at a time, to see that a restless session finds them. They live in the browser of the session, or in the
// exchange of this throwaway stack (windows-practice-stack.mjs asks for them with RESTLESS_PLANT). Never in the app.
const script = (fn, given) => async (ctx) => void (await ctx.addInitScript(fn, given));

export const PLANTS = {
  'a dead button': {
    finds: 'a press without an answer',
    page: script(() => {
      for (const kind of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend'])
        window.addEventListener(
          kind,
          (e) => {
            const b = e.target?.closest?.('button, a');
            if (b && /^(money|markets|buy)$/i.test(b.textContent.trim())) {
              e.stopImmediatePropagation();
              e.preventDefault();
            }
          },
          { capture: true, passive: false },
        );
    }),
  },
  'a covered button': {
    finds: 'a control is covered',
    page: script(() => {
      setInterval(() => {
        if (!document.body || document.getElementById('planted')) return;
        const at = document.querySelector('nav button, nav a, header button, header a')?.getBoundingClientRect();
        if (!at?.width) return;
        const over = document.createElement('div');
        over.id = 'planted';
        over.style.cssText = `position:fixed;z-index:2147483000;background:#222;left:${at.left - 6}px;top:${at.top - 6}px;width:${at.width + 12}px;height:${at.height + 12}px`;
        document.body.append(over);
      }, 300);
    }),
  },
  'not a number': {
    finds: 'odd words',
    page: script(() => {
      setInterval(() => {
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode())
          if (/^\$[\d,]{3,}/.test(t.nodeValue) && t.parentElement?.checkVisibility() && t.parentElement.getClientRects().length) {
            t.nodeValue = '$NaN';
            return;
          }
      }, 60);
    }),
  },
  'a figure cut short': {
    finds: 'a figure is cut short',
    page: script(() => {
      setInterval(() => {
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode())
          if (/^\$[\d,]{3,}/.test(t.nodeValue) && t.parentElement?.checkVisibility() && t.parentElement.getClientRects().length) {
            t.parentElement.style.cssText =
              'display:inline-block;max-width:2.2em;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
            return;
          }
      }, 60);
    }),
  },
  'one text over another': {
    finds: 'text on text',
    page: script(() => {
      setInterval(() => {
        if (document.querySelector('.planted')) return;
        const lies = [...document.querySelectorAll('data[value], h1, h2, h3, b')].find((e) => {
          const r = e.getBoundingClientRect();
          return (
            r.width > 30 &&
            r.left >= 0 &&
            r.right < innerWidth &&
            r.top > 60 &&
            r.bottom < innerHeight * 0.6 &&
            e.textContent.trim().length > 3
          );
        });
        const home = lies?.closest('section, main');
        if (!home) return;
        const r = lies.getBoundingClientRect();
        const one = document.createElement('span');
        one.className = 'planted';
        one.textContent = '0.050640';
        one.style.cssText = `position:fixed;z-index:auto;color:#fff;font:500 14px sans-serif;pointer-events:none;left:${r.left + 4}px;top:${r.top + 2}px`;
        lies.after(one);
      }, 300);
    }),
  },
  'a wait without an end': {
    finds: 'a wait without an end',
    page: script(() => {
      setInterval(() => {
        const at = document.querySelector('section, main');
        if (!at || document.getElementById('planted')) return;
        const one = document.createElement('p');
        one.id = 'planted';
        one.textContent = 'Reading your trades…';
        one.style.cssText = 'position:relative;z-index:9';
        at.prepend(one);
      }, 300);
    }),
  },
  'a page that stops': {
    finds: 'an error in the page',
    page: script(() => {
      const real = Array.prototype.map;
      Array.prototype.map = function (...a) {
        if (/^\/(money|trade)\b/.test(location.pathname) && this.length > 3 && document.body?.innerText.length > 200)
          throw new Error('planted');
        return real.apply(this, a);
      };
    }),
  },
  'a blank page after back': {
    finds: 'a blank page',
    page: script(() => window.addEventListener('popstate', () => setTimeout(() => document.body.replaceChildren(), 50))),
  },
  'a page that freezes': {
    finds: 'the page stands still',
    page: script(() => {
      let presses = 0;
      window.addEventListener('click', () => {
        if (++presses === 6) for (const until = Date.now() + 40_000; Date.now() < until;);
      });
    }),
  },
  'the page shows another worth': {
    finds: 'the page and the exchange differ',
    page: script(() => {
      setInterval(() => {
        const one = document.querySelector('section.wallet strong data[value]');
        if (one && !one.value.endsWith('77')) one.value = `${(Number(one.value) + 1).toFixed(2)}77`;
        const all = document.createTreeWalker(document.body ?? document, NodeFilter.SHOW_TEXT);
        for (let t = all.nextNode(); t; t = all.nextNode()) if (/^\$\d{1,3}(,\d{3})+$/.test(t.nodeValue)) t.nodeValue = '$7,777';
      }, 50);
    }),
  },
  'an order goes twice': {
    finds: 'one press sent the same order twice',
    venue({ PracticeVenue }) {
      const real = PracticeVenue.prototype.placeOrderDirect;
      PracticeVenue.prototype.placeOrderDirect = function (tx, intent, short) {
        const got = real.call(this, tx, intent, short);
        if (!intent.trigger && !intent.reduceOnly)
          try {
            tx.attempt(() => real.call(this, tx, { ...intent, clientOrderKey: `${intent.clientOrderKey}:again` }, short));
          } catch {}
        return got;
      };
    },
  },
  'a cent is lost': {
    finds: 'the money does not add up',
    venue({ PracticeVenue }) {
      const cent = 10n ** 16n;
      const [balances, summary] = [PracticeVenue.prototype.balances, PracticeVenue.prototype.accountSummary];
      PracticeVenue.prototype.balances = async function (...a) {
        const got = await balances.apply(this, a);
        return { ...got, value: got.value.map((b, i) => (i === 0 && b.total > cent ? { ...b, total: b.total - cent } : b)) };
      };
      PracticeVenue.prototype.accountSummary = async function (...a) {
        const got = await summary.apply(this, a);
        return { ...got, value: { ...got.value, equity: got.value.equity - cent } };
      };
    },
  },
  // Not a mistake: somebody whose trades can be borrowed, made up like everybody here. The made-up market has no people of its own.
  'an account to lend': {
    ends: true,
    async venue() {
      const { AddressReader } = await import('../../packages/address-reader/dist/index.js');
      const { parseAmount: a, mul } = await import('../../packages/ledger-client/dist/money.js');
      const PUBLIC = `0x${'c0'.repeat(20)}`;
      const [zero, now] = [a('0'), { BTC: '60000', ETH: '3000', SOL: '150' }];
      const open = [
        ['BTC', '0.2', '58000', 1n],
        ['ETH', '3', '2900', 1n],
        ['SOL', '-40', '155', -1n],
      ].map(([coin, size, from]) => {
        const held = a(size.replace('-', ''));
        const [value, cost] = [mul(held, a(now[coin])), mul(held, a(from))];
        const short = size.startsWith('-');
        const profit = short ? cost - value : value - cost;
        return { coin, size: a(size), value: short ? -value : value, profit, margin: zero, isolated: false, leverage: 5 };
      });
      const stop = (id, coin, side, size, trigger, price) => ({
        id,
        coin,
        side,
        kind: 'stop',
        limit: false,
        price: a(price),
        trigger: a(trigger),
        size: a(size),
        wholePosition: false,
        closesOnly: true,
        placedAtMs: Date.now() - 86_400_000,
        behind: null,
      });
      const account = () => ({
        money: 'together',
        lists: [{ list: '', token: 0, worth: zero, positions: open }],
        coins: [{ token: 0, name: 'USDC', total: a('20000') + open.reduce((sum, p) => sum + p.profit, zero) }],
        orders: [stop('1', 'BTC', 'sell', '0.2', '52000', '46800'), stop('2', 'ETH', 'sell', '3', '2500', '2250')],
        sliced: [],
        leverage: new Map(),
        atMs: Date.now(),
        steady: true,
      });
      Object.assign(AddressReader.prototype, {
        coins: async () => ({ prices: new Map([[0, a('1')]]), pairs: new Map(), named: new Map([['USDC', 0]]) }),
        traders: async () => [PUBLIC],
        account: async () => account(),
        volume: async () => new Map(),
        role: async () => ({ is: 'never used' }),
        others: async () => [],
        fills: async () => ({ fromMs: null, lines: [] }),
        funding: async () => [],
        moves: async () => ({ fromMs: null, lines: [] }),
        // Thirty days, each a little better than the last. What was made counts up to now, so it ends at zero.
        record: async () => {
          const worth = a('20000') + open.reduce((sum, p) => sum + p.profit, zero);
          const points = Array.from({ length: 31 }, (_, i) => {
            const made = -a('40') * BigInt(30 - i);
            return { atMs: Date.now() - (30 - i) * 86_400_000, worth: worth + made, made };
          });
          return { now: { worth, futures: a('1200') }, points, futures: points.map(({ atMs, made }) => ({ atMs, made })) };
        },
      });
    },
    /** Signed out: borrow, the desk, "close everything", and an account from there. What does the new account hold? */
    async tour({ page, step, wait, see, makeAccount, dir, shot }) {
      const borrow = page.getByRole('button', { name: /Borrow a public account/ }).first();
      await borrow.waitFor({ timeout: 120_000 });
      await shot('1-home');
      step('borrows a public account');
      await borrow.click();
      await wait(8000);
      await see();
      await shot('2-borrowed');
      step('press', { name: 'Desk' });
      await page.getByRole('button', { name: 'Open the desk', exact: true }).first().click();
      await wait(6000);
      await see();
      await shot('3-desk');
      step('search', { text: 'close everything' });
      await page.keyboard.press('Control+k');
      await wait(700);
      await page.keyboard.type('close everything', { delay: 25 });
      await wait(2500);
      await shot('4-close-everything');
      step('key', { key: 'Enter' });
      await page.keyboard.press('Enter');
      await wait(3000);
      await shot('5-the-door');
      await makeAccount(true);
      await wait(5000);
      await shot('6-the-new-account');
      await wait(15_000);
      await see();
      await shot('7-twenty-seconds-later');
      const { writeFileSync } = await import('node:fs');
      const said = [];
      for (const room of ['/home', '/trade/futures']) {
        await page.goto(new URL(room, page.url()).href);
        await wait(7000);
        said.push(`${room}: ${(await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 1800)}`);
        await shot(`8-${room.replace(/\//g, '-')}`);
      }
      writeFileSync(`${dir}/rooms.txt`, said.join('\n\n'));
    },
  },
  'a list that comes and goes': {
    finds: 'the page never comes to rest',
    page: script(() => {
      const turn = new MessageChannel();
      let list = null;
      turn.port1.onmessage = () => {
        const box = document.querySelector('main, nav');
        if (list) list.remove();
        else box?.append((list = document.createElement('div')));
        if (list && !list.isConnected) list = null;
        setTimeout(() => turn.port2.postMessage(0), box ? 0 : 200);
      };
      turn.port2.postMessage(0);
    }),
  },
  /** A computer whose clock runs 45 seconds ahead, as many do. What takes ten seconds is then due before it began. */
  'a clock that runs ahead': {
    page: script(() => {
      const AHEAD = 45_000;
      const Real = Date;
      const now = () => Real.now() + AHEAD;
      globalThis.Date = new Proxy(Real, {
        construct: (of, args) => (args.length ? Reflect.construct(of, args) : new of(now())),
        apply: () => new Real(now()).toString(),
        get: (of, key) => (key === 'now' ? now : Reflect.get(of, key)),
      });
    }),
    tour: (given) => PLANTS['the bar on Money'].tour(given),
  },
  /** The narrow strip under the phone's bar: what the page hears of a finger there, at rest and right after a page was closed. */
  'the strip under the bar': {
    async tour({ page, wait, deed, makeAccount, dir }) {
      const { writeFileSync } = await import('node:fs');
      await page.addInitScript(() => {
        const heard = (window.__heard = []);
        const name = (e) => {
          const b = e?.closest?.('button, input, a, section') ?? e;
          return b?.tagName ? `${b.tagName.toLowerCase()}.${b.className} ${(b.innerText ?? '').replace(/\s+/g, ' ').slice(0, 24)}` : 'page';
        };
        for (const kind of ['touchstart', 'touchend', 'touchcancel', 'pointerdown', 'pointercancel', 'contextmenu', 'selectstart', 'click'])
          addEventListener(kind, (e) => heard.push(`${Math.round(performance.now())} ${kind} ${name(e.target)}`), true);
      });
      await makeAccount();
      await deed('trade');
      const base = new URL(page.url()).origin;
      const said = [];
      const tap = async (what, x, y) => {
        const there = await page.evaluate(
          ([a, b]) => {
            window.__heard.length = 0;
            const e = document.elementFromPoint(a, b)?.closest('button, section');
            return `${e?.className} ${(e?.innerText ?? '').replace(/\s+/g, ' ').slice(0, 24)}`;
          },
          [x, y],
        );
        const from = new URL(page.url()).pathname;
        await page.touchscreen.tap(x, y);
        await wait(1500);
        const now = await page.evaluate(() => ({ heard: window.__heard.splice(0), chosen: getSelection().type }));
        said.push({ what, at: [x, y], there, from, to: new URL(page.url()).pathname, ...now });
      };
      const home = async () => {
        await page.goto(`${base}/home`, { waitUntil: 'domcontentloaded' });
        await wait(3500);
      };
      for (const x of [69, 150, 195, 240, 330]) {
        await home();
        await tap('at rest', x, 839);
      }
      for (const [x, y] of [
        [69, 839],
        [69, 839],
        [195, 839],
        [90, 420],
        [90, 420],
      ]) {
        await page.goto(`${base}/coin/XRP`, { waitUntil: 'domcontentloaded' });
        await wait(3500);
        await page.mouse.dblclick(195, 420);
        await wait(400);
        await page.getByRole('button', { name: 'Close this page' }).last().tap();
        await wait(600);
        await tap('after closing a page', x, y);
      }
      writeFileSync(`${dir}/strip.json`, JSON.stringify(said, null, 1));
    },
  },
  /** Every page in every window somebody can have, in steps: which sizes cut something off. The number decides who looks. */
  'every window': {
    async tour({ page, ask, wait, step, deed, makeAccount, dir, seed }) {
      const { writeFileSync } = await import('node:fs');
      const { look, frame, unframe } = await import('./restless-eyes.mjs');
      const who = ['a visitor', 'an account without a trade', 'an account with trades'][seed % 3];
      const WIDE = [768, 820, 900, 960, 1024, 1100, 1180, 1280, 1366, 1440, 1512, 1536, 1600, 1680, 1728, 1800, 1920];
      const HIGH = [570, 593, 613, 641, 660, 680, 697, 715, 730, 750, 768, 789, 820, 860, 913, 950, 980];
      if (who !== 'a visitor') await makeAccount();
      if (who === 'an account with trades') for (const what of ['trade', 'a coin to own', 'an order that waits', 'trade']) await deed(what);
      const rooms = ['/home', '/trade', '/coin/BTC', '/trade/futures'];
      if (who !== 'a visitor') rooms.push('/money', '/money/activity', '/uc/account');
      const met = new Map();
      const base = new URL(page.url()).origin;
      for (const room of rooms) {
        step('address', { to: room });
        await page.goto(base + room, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await wait(4000);
        const sizes = WIDE.flatMap((w) => HIGH.map((h) => [w, h]));
        // Not one after the other: what a page keeps of the window before is a fault too. The same order every time.
        for (let i = sizes.length - 1, s = 7; i > 0; i--) {
          s = (s * 48271) % 2147483647;
          const j = s % (i + 1);
          [sizes[i], sizes[j]] = [sizes[j], sizes[i]];
        }
        for (const [width, height] of sizes) {
          await page.setViewportSize({ width, height });
          await wait(230);
          let one = await ask(look);
          if (!one?.found.length) continue;
          await wait(900);
          one = await ask(look);
          for (const f of one?.found ?? []) {
            const key = `${room} | ${f.kind} | ${f.where} | ${f.same}`;
            const had = met.get(key) ?? { room, kind: f.kind, where: f.where, words: f.words, more: f.more ?? '', sizes: [] };
            if (!met.has(key) && met.size < 40) {
              had.picture = `w${String(met.size).padStart(2, '0')}-${width}x${height}.jpg`;
              if (f.rect) await ask(frame, [f.rect]);
              await page.screenshot({ path: `${dir}/${had.picture}`, type: 'jpeg', quality: 80 }).catch(() => {});
              await ask(unframe);
            }
            had.sizes.push(`${width}x${height}`);
            met.set(key, had);
          }
        }
        writeFileSync(`${dir}/windows.json`, JSON.stringify({ who, looked: sizes.length, met: [...met.values()] }, null, 1));
      }
    },
  },
  /** Session 7114 stood still for good after two presses on "Your wallet", three seconds after money had left. Every window, once and twice. */
  'the bar on Money': {
    async tour({ page, step, wait, see, trade, makeAccount, dir, press, ask, handles }) {
      const { writeFileSync } = await import('node:fs');
      const eyes = await page.context().newCDPSession(page);
      await eyes.send('Debugger.enable');
      const said = [];
      const alive = async (what) => {
        const answers = await Promise.race([page.evaluate(() => true).catch(() => false), wait(7000).then(() => false)]);
        if (answers) return true;
        const stacks = [];
        for (let i = 0; i < 6; i++) {
          const paused = new Promise((ok) => eyes.once('Debugger.paused', (p) => ok(p.callFrames ?? [])));
          await Promise.race([eyes.send('Debugger.pause').catch(() => {}), wait(1500)]);
          const frames = await Promise.race([paused, wait(4000).then(() => [])]);
          stacks.push(
            frames
              .slice(0, 25)
              .map((x) => `${x.functionName || '?'} ${x.url.split('/').pop()}:${x.location.lineNumber + 1}:${x.location.columnNumber}`)
              .join('\n   '),
          );
          await Promise.race([eyes.send('Debugger.resume').catch(() => {}), wait(500)]);
          await wait(200);
        }
        writeFileSync(`${dir}/frozen.txt`, `${what}\n\n${stacks.join('\n\n')}\n\n${said.join('\n')}`);
        return false;
      };
      await makeAccount();
      const went = trade().catch(() => {});
      await Promise.race([went, wait(100_000)]);
      if (!(await alive('right after the money left'))) return;
      for (let round = 0; round < 3; round++) {
        for (const [width, height] of [
          [1366, 641],
          [1366, 768],
          [1536, 730],
          [1280, 593],
          [1180, 720],
          [1710, 981],
          [960, 913],
          [1440, 789],
        ])
          for (const times of [2, 1]) {
            await page.setViewportSize({ width, height });
            await wait(500);
            const key = page.locator('.m-keys button', { hasText: 'Your wallet' }).first();
            const box = await key.boundingBox({ timeout: 3000 }).catch(() => null);
            if (!box) {
              said.push(`${round} ${width}x${height}: no "Your wallet"`);
              continue;
            }
            step('press', { name: `Your wallet, ${times}, at ${width}x${height}` });
            // On a page that stands still a press never comes back.
            await Promise.race([
              page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { clickCount: times }).catch(() => {}),
              wait(4000),
            ]);
            await wait(700);
            if (!(await alive(`${round} ${width}x${height} pressed ${times} time(s)`))) return;
            const rows = await page.evaluate(() => {
              const b = document.querySelector('.m-hand .columns .body');
              return b ? `${b.clientHeight} of ${b.scrollHeight}, ${b.querySelectorAll('.row').length} rows` : 'no list';
            });
            said.push(`${round} ${width}x${height} ${times}: ${rows}`);
            await page
              .locator('.m-back')
              .first()
              .click({ timeout: 2000 })
              .catch(() => {});
            await wait(300);
          }
        writeFileSync(`${dir}/bar.txt`, said.join('\n'));
        await page.setViewportSize({ width: 1366, height: 641 });
        if (round === 0)
          await page
            .getByRole('button', { name: 'Hide my amounts' })
            .first()
            .click({ timeout: 3000 })
            .catch(() => {});
        await trade();
      }
      writeFileSync(`${dir}/bar.txt`, said.join('\n'));
      await see();
    },
  },
  probe: {
    ends: true,
    async tour({ page, ready, trade, makeAccount, wait, dir }) {
      const { writeFileSync } = await import('node:fs');
      await trade();
      const dump = () =>
        [...document.querySelectorAll('data[value]')]
          .filter((e) => e.getClientRects().length)
          .map((e) => {
            let q = '';
            for (let one = e, i = 0; one && i < 5; one = one.parentElement, i++)
              q = `${one.tagName.toLowerCase()}${typeof one.className === 'string' && one.className ? `.${one.className.trim().split(/\s+/).join('.')}` : ''}>${q}`;
            return `${e.value} "${e.textContent}" ${q} «${e.parentElement.innerText.replace(/\s+/g, ' ').slice(0, 60)}»`;
          });
      for (const room of ['/trade/futures', '/home', '/money', '/money/pnl', '/money/activity']) {
        await page.goto(ready.customerUrl + room);
        await wait(5000);
        const words = await page.evaluate(() => document.body.innerText);
        writeFileSync(
          `${dir}/room${room.replace(/\//g, '-')}.txt`,
          `${(await page.evaluate(dump)).join('\n')}\n--- ${words.replace(/\s+/g, ' ').slice(0, 1500)}\n`,
        );
        await page.screenshot({ path: `${dir}/room${room.replace(/\//g, '-')}.jpg`, type: 'jpeg', quality: 70 });
      }
    },
  },
};
