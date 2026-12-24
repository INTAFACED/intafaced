// A round through the phone in WebKit with an iPhone's bars, safe areas and keyboard: it looks and writes down, and stops at nothing. Never merged.
import { appendFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { CHAIN_ID, fundOnTestChain, testChain } from './dex.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { test } from './journey.mjs';
import { restartWithSetting } from './stack.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { nextVenue, wallet, FRONT } from './next-venue.mjs';
import { CHOOSE, chooseWallet, walletPress } from './next-front.mjs';

/** The iPhone's keyboard takes the lower part of what can be SEEN only; Safari pans the page up when the field lies under it. */
const keyboard = () => {
  const real = window.visualViewport,
    t = new EventTarget(),
    st = { offsetTop: 0, on: false },
    full = () => window.innerHeight,
    k = (window.__kb = {
      log: [],
      size: () => (document.activeElement?.inputMode === 'decimal' ? 300 : 336) - (screen.height > 700 ? 0 : 76) - 50,
    });
  const v = new Proxy(t, {
    get: (o, p) =>
      p === 'height'
        ? st.on
          ? full() - k.size()
          : full()
        : p === 'offsetTop' || p === 'pageTop'
          ? st.offsetTop
          : ['width', 'scale', 'offsetLeft', 'pageLeft'].includes(p)
            ? real[p]
            : typeof o[p] === 'function'
              ? o[p].bind(o)
              : o[p],
    set: (o, p, x) => ((o[p] = x), true),
  });
  Object.defineProperty(window, 'visualViewport', { get: () => v });
  k.st = st;
  const say = () => {
      t.dispatchEvent(new Event('resize'));
      t.dispatchEvent(new Event('scroll'));
    },
    draw = () => {
      let d = document.getElementById('__kb');
      if (!st.on) return d?.remove();
      if (!d) {
        d = document.createElement('div');
        d.id = '__kb';
        document.documentElement.append(d);
      }
      d.style.cssText = `position:fixed;left:0;right:0;bottom:${-st.offsetTop}px;height:${k.size()}px;z-index:2147483647;pointer-events:none;background:repeating-linear-gradient(#3a3a3d 0 48px,#2a2a2c 48px 56px)`;
    },
    typed = (e) => e?.matches?.('input:not([type=checkbox]):not([type=radio]),textarea');
  addEventListener(
    'focusin',
    (e) => {
      if (!typed(e.target)) return;
      clearTimeout(st.timer);
      st.timer = setTimeout(() => {
        if (!typed(document.activeElement)) return;
        st.on = true;
        const r = document.activeElement.getBoundingClientRect(),
          see = full() - k.size();
        if (r.bottom > see - 6) st.offsetTop = Math.min(k.size(), Math.round(r.bottom - see + ((see - r.height) / 2) * 0.3 + 10));
        draw();
        say();
      }, 260);
    },
    true,
  );
  addEventListener(
    'focusout',
    () => {
      clearTimeout(st.timer);
      st.timer = setTimeout(() => {
        if (typed(document.activeElement)) return;
        st.on = false;
        st.offsetTop = 0;
        draw();
        say();
      }, 120);
    },
    true,
  );
};

/** What a person would trip over on what is on top now. */
const audit = () => {
  const out = [],
    st = window.__kb?.st ?? { on: false, offsetTop: 0 },
    top = st.offsetTop,
    foot = st.on ? top + innerHeight - window.__kb.size() : innerHeight,
    on =
      [...document.querySelectorAll('[role=dialog]')]
        .filter((e) => e.offsetWidth && !e.closest('[inert]') && !e.classList.contains('under'))
        .at(-1) ??
      document.querySelector('.ph .scene') ??
      document.body,
    name = (e) => (e.getAttribute('aria-label') || e.innerText || e.className || e.tagName).toString().replace(/\s+/g, ' ').slice(0, 50),
    seen = (e) => {
      const r = e.getBoundingClientRect(),
        c = getComputedStyle(e);
      return r.width > 0 && r.height > 0 && c.visibility !== 'hidden' && Number(c.opacity) > 0.05 && r.bottom > top && r.top < foot;
    };
  for (const i of document.querySelectorAll('input,textarea,select'))
    if (i.offsetWidth && !['checkbox', 'radio'].includes(i.type) && parseFloat(getComputedStyle(i).fontSize) < 16)
      out.push(`ZOOMS ${name(i)} ${getComputedStyle(i).fontSize}`);
  const a = document.activeElement;
  if (st.on && a?.matches('input,textarea')) {
    const r = a.getBoundingClientRect(),
      at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (r.top < top || r.bottom > foot)
      out.push(`FIELD HIDDEN ${name(a)} ${Math.round(r.top)}-${Math.round(r.bottom)} of ${Math.round(top)}-${Math.round(foot)}`);
    else if (at !== a && !at?.closest('label')?.contains(a) && !a.contains(at))
      out.push(`FIELD COVERED ${name(a)} by ${at ? name(at) : 'nothing'}`);
  }
  for (const b of on.querySelectorAll('.go,.hold,button[type=submit],.f-go button')) {
    if (!b.offsetWidth) continue;
    const r = b.getBoundingClientRect();
    if (r.top < top || r.bottom > foot + 1)
      out.push(`BUTTON OUT OF SIGHT ${name(b)} ${Math.round(r.top)}-${Math.round(r.bottom)} of ${Math.round(top)}-${Math.round(foot)}`);
  }
  for (const b of on.querySelectorAll('button,a,[role=button],[role=tab],[role=checkbox],input[type=checkbox]')) {
    if (!seen(b)) continue;
    const r = b.getBoundingClientRect();
    if (r.width < 30 || r.height < 28) out.push(`SMALL ${name(b)} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  const walk = document.createTreeWalker(on, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const e = n.parentElement;
    if (!n.data.trim() || !e || !seen(e) || e.closest('svg,.sr,[aria-hidden=true]')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 2) continue;
    if (r.right > innerWidth + 1 || r.left < -1) {
      let p = e,
        scrolls = false;
      for (; p && p !== on; p = p.parentElement)
        if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) scrolls = true;
      if (!scrolls) out.push(`OFF THE EDGE "${n.data.trim().slice(0, 40)}" ${Math.round(r.left)}-${Math.round(r.right)}`);
      continue;
    }
    for (let p = e; p && p !== on; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (c.overflowX === 'visible') continue;
      const b = p.getBoundingClientRect();
      if (r.right > b.right + 1.5 || r.left < b.left - 1.5) {
        if (!/auto|scroll/.test(c.overflowX))
          out.push(
            `CUT "${n.data.trim().slice(0, 40)}" in .${String(p.className).slice(0, 30)}${c.textOverflow === 'ellipsis' ? ' (…)' : ''}`,
          );
        break;
      }
    }
  }
  const hold = on.querySelector('.hold,.hold-box');
  if (hold) {
    const picks = [hold, ...hold.querySelectorAll('*')].filter((e) => getComputedStyle(e).webkitUserSelect !== 'none');
    if (picks.length) out.push(`A HOLD CAN SELECT ${picks.length}`);
  }
  if (scrollX || scrollY) out.push(`PAGE SCROLLED ${scrollX},${scrollY}`);
  if (getSelection()?.toString()) out.push(`SELECTED "${getSelection().toString().slice(0, 40)}"`);
  if (document.documentElement.scrollWidth > innerWidth) out.push(`WIDER THAN THE GLASS ${document.documentElement.scrollWidth}`);
  return [...new Set(out)];
};

/** Keeps every answer the page gets from here on, without headers, cookies or anything named token, so that the same page can be opened again without a stack. */
function recorder(page) {
  const t0 = Date.now(),
    all = { t0, http: {}, ws: [] },
    jobs = [];
  const clean = (x) => x.replace(/("(?:access|refresh|session|device)?_?token"\s*:\s*")[^"]+/gi, '$1gone');
  const heard = (r) => {
    const q = r.request(),
      u = new URL(r.url());
    if (!/^http/.test(u.protocol) || r.status() === 304) return;
    const job = r
      .body()
      .then((b) => {
        const type = r.headers()['content-type'] ?? '',
          text = /json|text|javascript|css|svg/.test(type),
          at = { status: r.status(), type, ...(text ? { text: clean(b.toString('utf8')) } : { b64: b.toString('base64') }) },
          key = `${q.method()} ${u.port}${u.pathname}${u.search}`;
        const body = q.method() === 'GET' ? '' : ` ${(q.postData() ?? '').slice(0, 2000)}`;
        all.http[`${key}${body}`] = at;
      })
      .catch(() => {});
    jobs.push(job);
  };
  page.on('response', heard);
  page.on('websocket', (w) => {
    const one = { url: w.url(), frames: [] };
    all.ws.push(one);
    const put = (way) => (f) => one.frames.length < 4000 && one.frames.push([Date.now() - t0, way, clean(String(f.payload))]);
    w.on('framesent', put('out'));
    w.on('framereceived', put('in'));
  });
  return async () => {
    await Promise.race([Promise.allSettled(jobs), new Promise((f) => setTimeout(f, 8000))]);
    return JSON.stringify(all);
  };
}

export function lookRound(size, only = null) {
  const [w, h, sw, sh] = size,
    run = nextVenue(`look-${w}`);
  test(`the phone at ${w} × ${h}, looked at all the way`, async ({ page }, info) => {
    test.setTimeout(900_000);
    page.setDefaultTimeout(12_000);
    const say = (...x) => {
      const line = `LOOK ${w} ${x.join(' ')}`;
      appendFileSync(info.outputPath('look.txt'), `${line}\n`);
      console.log(line);
    };
    page.on('pageerror', (e) => say('PAGEERROR', String(e.message).slice(0, 200)));
    await page.addInitScript(keyboard);
    await page.route(/\.css(\?|$)/, async (route) => {
      const a = await route.fetch().catch(() => null);
      if (!a) return route.abort();
      const body = (await a.text()).replace(/env\(safe-area-inset-(top|bottom|left|right)(?:\s*,\s*[^)]*)?\)/g, 'var(--sim-$1, 0px)');
      return route.fulfill({ response: a, body });
    });
    const safe = (top, bottom) =>
      page.evaluate(
        ([t, b]) => {
          document.documentElement.style.setProperty('--sim-top', `${t}px`);
          document.documentElement.style.setProperty('--sim-bottom', `${b}px`);
        },
        [top, bottom],
      );
    let n = 0;
    const W = (ms) => page.waitForTimeout(ms),
      pic = async (name) => {
        await page
          .screenshot({ path: info.outputPath(`${String(++n).padStart(2, '0')}-${name.replace(/[^\w-]+/g, '-')}.png`) })
          .catch((e) => say('no picture', name, String(e).slice(0, 80)));
        const found = await page.evaluate(audit).catch((e) => [`no audit ${String(e).slice(0, 120)}`]);
        for (const x of found) say(`[${name}]`, x);
      },
      /** The same screen as an app from the home screen: the whole glass, with the notch and the home bar. */
      whole = async (name) => {
        await page.setViewportSize({ width: sw, height: sh });
        await safe(sh > 700 ? 59 : 20, sh > 700 ? 34 : 0);
        await W(1500);
        await pic(`${name}-whole`);
        await page.setViewportSize({ width: w, height: h });
        await safe(0, 0);
        await W(300);
      },
      step = async (name, f) => {
        if (only ? !only.includes(name) : name === 'record') return;
        const t = Date.now();
        try {
          await f();
          say('step', name, `${Date.now() - t} ms`);
        } catch (e) {
          say('FAILED', name, String(e.message).replace(/\s+/g, ' ').slice(0, 260));
          await pic(`failed-${name}`);
        }
      },
      button = (at, name) => at.getByRole('button', { name, exact: typeof name === 'string' }),
      top = () => page.locator('.sh.on:not(.under)').last(),
      home = async (path = '/home') => {
        await page.goto('about:blank');
        await page.goto(path);
        await page.locator('.ph .rooms').waitFor({ timeout: 40_000 });
        await W(1500);
      },
      fields = async (name) => {
        const all = top().locator('input:not([type=checkbox])');
        for (let i = 0; i < (await all.count()); i++) {
          await all.nth(i).tap();
          await W(700);
          await pic(`${name}-keys-${i + 1}`);
        }
        await all.first().evaluate(() => document.activeElement?.blur());
        await W(500);
      },
      allow = async (until) => {
        const names = ['Open your wallet', CHOOSE, 'Allow trading', 'Agree to the fee', 'Allow stops'];
        for (let i = 0; i < 60; i++) {
          if (await until.isEnabled({ timeout: 300 }).catch(() => false)) return;
          for (const x of names) {
            const b = button(top(), x);
            if (await b.isEnabled({ timeout: 200 }).catch(() => false)) {
              await b.tap({ timeout: 4000 }).catch(() => {});
              if (x === CHOOSE) await chooseWallet(page, 'tap').catch(() => {});
            }
          }
          await W(500);
        }
        throw new Error('nothing to hold came');
      },
      hold = async (b, name) => {
        await b.scrollIntoViewIfNeeded();
        const r = await b.boundingBox();
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
        await page.mouse.down();
        await W(300);
        await pic(`${name}-held`);
        await W(900);
        await page.mouse.up();
      };

    const { privateKey, owner } = await wallet('BTC-PERP');
    fundOnTestChain(owner, 'venue');
    await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
    restartWithSetting('identity', FRONT, 'everyone');
    const { listed } = run.read();

    await step('door', async () => {
      await page.goto('/login?redirect=/home');
      await page.locator('.dr input').first().waitFor({ timeout: 40_000 });
      await W(1200);
      await pic('door');
      await whole('door');
      await page.locator('.dr input').first().tap();
      await W(700);
      await pic('door-keys');
      await page.evaluate(() => document.activeElement?.blur());
      for (const x of ['Create an account', 'Can’t get in?']) {
        await step(`door ${x}`, async () => {
          await button(page, x)
            .or(page.getByRole('link', { name: x }))
            .first()
            .tap();
          await W(1500);
          await pic(`door-${x.slice(0, 6)}`);
          const f = page.locator('.dr input:visible').first();
          if (await f.count()) {
            await f.tap();
            await W(700);
            await pic(`door-${x.slice(0, 6)}-keys`);
          }
          await page.goto('/login?redirect=/home');
          await page.locator('.dr input').first().waitFor();
          await W(800);
        });
      }
      await button(page, 'Password').tap();
      await W(900);
      await pic('door-password');
      await page.getByLabel('Email, phone or handle').tap();
      await page.keyboard.type(listed.email);
      await W(600);
      await pic('door-password-keys-1');
      await page.getByLabel('Password', { exact: true }).tap();
      await page.keyboard.type(listed.password);
      await W(600);
      await pic('door-password-keys-2');
      await button(page, 'Sign in').tap();
      await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 40_000 });
    });
    await step('home', async () => {
      await page.locator('.ph .rooms').waitFor({ timeout: 40_000 });
      await W(3000);
      await pic('home');
      await whole('home');
      const p = walletPress(page);
      await p.waitFor({ timeout: 20_000 });
      const asks = /Choose/.test(await p.innerText());
      await p.tap();
      await W(1200);
      await pic('wallet-card');
      if (asks) await chooseWallet(page, 'tap');
      await W(3000);
      await pic('home-open');
    });
    const coin = async () => {
      await button(page.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap();
      await W(1200);
      await page
        .getByRole('region', { name: 'Markets', exact: true })
        .getByRole('button', { name: /^(Bitcoin|BTC)\b/ })
        .first()
        .tap({ timeout: 30_000 });
      await top().locator('.c-bar').waitFor();
      await W(1500);
    };
    await step('buy a coin', async () => {
      await coin();
      await pic('coin');
      await whole('coin');
      await button(top(), 'Buy').tap();
      await W(1000);
      await pic('buy');
      await top().locator('input').first().tap();
      await page.keyboard.type('100');
      await W(900);
      await pic('buy-keys');
      await page.evaluate(() => document.activeElement?.blur());
      const review = button(top(), 'Review');
      await allow(review);
      await W(600);
      await pic('buy-ready');
      await whole('buy-ready');
      await review.tap();
      const h = top().locator('.hold');
      await W(1200);
      await allow(h);
      await W(800);
      await pic('buy-review');
      await whole('buy-review');
      await hold(h, 'buy');
      await W(5000);
      await pic('buy-receipt');
    });
    await step('long with a stop', async () => {
      await home();
      await coin();
      await button(top(), 'Long').tap();
      await W(1200);
      await pic('long');
      await fields('long');
      const box = (x) => top().getByRole('textbox', { name: x });
      await box(/^Worth/).fill('200');
      await box('Stop, a price').tap();
      const price = Number((await top().innerText()).match(/\b(\d{2},\d{3})(?:\.\d)?\b/)?.[1].replace(',', '') ?? 60000);
      await page.keyboard.type(String(Math.round(price * 0.95)));
      say('typed over the offered stop', Math.round(price * 0.95), 'it says', await box('Stop, a price').inputValue());
      await W(700);
      await pic('long-stop-keys');
      await box('Target, a price').fill(String(Math.round(price * 1.1)));
      await page.evaluate(() => document.activeElement?.blur());
      const review = button(top(), 'Review');
      await allow(review);
      await W(600);
      await pic('long-ready');
      say(
        'before the review the stop says',
        await box('Stop, a price').inputValue(),
        'the target',
        await box('Target, a price').inputValue(),
      );
      await whole('long-ready');
      await review.tap();
      const h = top().locator('.hold');
      await W(1200);
      await allow(h);
      await W(800);
      await pic('long-review');
      await whole('long-review');
      await hold(h, 'long');
      await W(6000);
      await pic('long-receipt');
      await whole('long-receipt');
    });
    await step('the trade on home, a price touched, and close', async () => {
      await home();
      await W(2500);
      await pic('home-trade');
      await whole('home-trade');
      await coin();
      await pic('coin-trade');
      const f = top().getByRole('button', { name: 'Futures', exact: true });
      if (await f.count()) await f.first().tap();
      await W(800);
      await pic('coin-trade-futures');
      await button(top(), 'Close').tap();
      const h = top().locator('.hold');
      await W(1200);
      await allow(h);
      await W(600);
      await pic('close-review');
      await hold(h, 'close');
      await W(5000);
      await pic('close-receipt');
      await home();
      await W(2500);
      await pic('home-after-close');
    });
    await step('send', async () => {
      await home('/money');
      await pic('money');
      await whole('money');
      await button(page, 'Send').first().tap();
      await W(1200);
      await pic('send');
      const to = page.getByRole('textbox', { name: 'To', exact: true });
      await to.tap();
      await W(600);
      await pic('send-to-keys');
      await to.fill(privateKeyToAccount(testWalletKey()).address.toLowerCase());
      await to.press('Enter');
      await W(1500);
      const amount = page.getByRole('textbox', { name: /^Amount/ });
      await amount.tap();
      await page.keyboard.type('4.27');
      await W(800);
      await pic('send-amount-keys');
      await amount.blur();
      await W(800);
      await pic('send-ready');
      await button(page, 'Review').tap();
      await top().locator('.hold').waitFor();
      await W(1000);
      await pic('send-review');
      const four = top().getByRole('textbox', { name: /last four|last 4/i });
      await four.scrollIntoViewIfNeeded();
      await four.tap();
      await W(800);
      await pic('send-four-keys');
      const stands = () =>
        page.evaluate(() =>
          [...document.querySelectorAll('.ph,.ph .scene,.ph .sh,.ph .sh-in,.ph .sh-body')]
            .filter((e) => e.scrollTop || e.scrollLeft)
            .map((e) => `${e.className}:${e.scrollLeft},${e.scrollTop}`)
            .concat(
              `sheet at ${Math.round([...document.querySelectorAll('.sh.on')].at(-1).getBoundingClientRect().top)}`,
              `window ${scrollX},${scrollY}`,
            )
            .join(' '),
        );
      say('while the four are typed', await stands());
      await page.evaluate(() => document.activeElement?.blur());
      for (const ms of [500, 1000, 1500]) {
        await W(ms);
        say('after the keyboard', ms, await stands());
      }
      await pic('send-review-after');
    });
    await step('the search line', async () => {
      await home();
      const f = page.getByRole('combobox', { name: 'Search or say what to do' });
      await f.tap();
      await W(900);
      await pic('search-keys');
      await page.keyboard.type('long btc $200 stop 2%');
      await W(1500);
      await pic('search-typed');
      const x = await button(page, 'Clear').boundingBox();
      await page.touchscreen.tap(x.x + x.width / 2, x.y + x.height / 2);
      await W(500);
      say(
        'after Clear the field is still typed in:',
        await page.evaluate(() => document.activeElement?.tagName === 'INPUT'),
        'and says',
        JSON.stringify(await f.inputValue()),
      );
      await pic('search-cleared');
      await page.keyboard.type('long btc $200 stop 2%');
      await W(1200);
      await page.keyboard.press('Enter');
      await W(2500);
      await pic('search-review');
      await page.goBack();
      await W(1500);
      await pic('search-review-back');
    });
    await step('a trade by link', async () => {
      await home();
      const price = await page.evaluate(() =>
        Number((document.body.innerText.match(/Bitcoin\s+(?:BTC\s+)?([\d,]{5,})/)?.[1] ?? '60000').replace(/,/g, '')),
      );
      const r = (x) => String(Math.round(price * x));
      await home(`/home#take=i1~BTC-PERP~long~${r(1)}~${r(0.95)}~${r(1.1)}`);
      await page.locator('.sh[data-page="taken"]').last().waitFor({ timeout: 20_000 });
      await W(2500);
      await pic('link');
      await whole('link');
      await fields('link');
      await page.goBack();
      await W(1200);
      await pic('link-back');
    });
    await step('the account', async () => {
      await home();
      await page.locator('.ph .me > button:not(.me-eye)').first().tap();
      await W(2000);
      await pic('account');
      const all = await top().getByRole('button').allInnerTexts();
      say('account has', JSON.stringify(all.map((x) => x.replace(/\s+/g, ' ').slice(0, 40))));
      for (const x of [/^Password/, /^Email/, /^Support|^Ask/]) {
        const b = top().getByRole('button', { name: x }).first();
        if (!(await b.count())) continue;
        await b.tap();
        await W(1500);
        await pic(`account-${String(x).replace(/\W/g, '')}`);
        await fields(`account-${String(x).replace(/\W/g, '')}`);
        await page.goBack();
        await W(1000);
      }
    });
    await step('activity', async () => {
      await home();
      await button(page.getByRole('navigation', { name: 'Rooms' }), 'Activity').tap();
      await W(2000);
      await pic('activity');
      await whole('activity');
    });
    await step('record', async () => {
      const done = recorder(page),
        rooms = (x) => button(page.getByRole('navigation', { name: 'Rooms' }), x).tap(),
        look = (name, f) => step(name, f).catch(() => {});
      only.push('r home', 'r coin', 'r forms', 'r money', 'r send', 'r activity', 'r account', 'r link');
      await look('r home', async () => {
        await home();
        await W(4000);
        for (const x of ['Markets', 'Money', 'Activity', 'Home']) {
          await rooms(x);
          await W(2500);
        }
      });
      await look('r coin', async () => {
        await coin();
        await W(3000);
      });
      for (const x of ['Long', 'Short', 'Buy', 'Close'])
        await look('r forms', async () => {
          await home();
          await coin();
          await button(top(), x).first().tap();
          await W(2500);
        });
      await look('r send', async () => {
        await home('/money');
        await button(page, 'Send').first().tap();
        await W(1500);
        const to = page.getByRole('textbox', { name: 'To', exact: true });
        await to.fill(privateKeyToAccount(testWalletKey()).address.toLowerCase());
        await to.press('Enter');
        await W(1500);
        await page.getByRole('textbox', { name: /^Amount/ }).fill('4.27');
        await W(1200);
        await button(page, 'Review').tap();
        await W(3000);
      });
      await look('r account', async () => {
        await home();
        await page.locator('.ph .me > button:not(.me-eye)').first().tap();
        await W(2500);
        const names = await top().getByRole('button').allInnerTexts();
        for (const x of names.slice(0, 14)) {
          const b = top()
            .getByRole('button', { name: x.split('\n')[0], exact: false })
            .first();
          if (!x || /out|delete|remove/i.test(x) || !(await b.count())) continue;
          await b.tap({ timeout: 3000 }).catch(() => {});
          await W(900);
          await home();
          await page.locator('.ph .me > button:not(.me-eye)').first().tap();
          await W(900);
        }
      });
      await look('r link', async () => {
        await home('/home#take=i1~BTC-PERP~long~60000~57000~66000');
        await W(3000);
      });
      // The door, as somebody sees it who is signed in nowhere.
      const other = await page
          .context()
          .browser()
          .newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true }),
        door = await other.newPage(),
        seen = recorder(door);
      await door.goto(`${new URL(page.url()).origin}/login?redirect=/home`);
      await door.locator('.dr input').first().waitFor({ timeout: 40_000 });
      await W(2500);
      for (const x of ['Password', 'Create an account', 'Can’t get in?']) {
        await door
          .getByRole('button', { name: x })
          .or(door.getByRole('link', { name: x }))
          .first()
          .tap({ timeout: 6000 })
          .catch(() => {});
        await W(1500);
        await door.goto(`${new URL(page.url()).origin}/login?redirect=/home`);
        await W(1500);
      }
      const outside = JSON.parse(await seen()).http;
      await other.close();
      const local = await page.evaluate(() =>
        JSON.stringify(
          Object.fromEntries(Object.entries(localStorage).filter(([k, v]) => !/token|session|secret/i.test(k + v.slice(0, 400)))),
        ),
      );
      const out = JSON.parse(await done());
      out.local = local.replace(/"[^"]*token[^"]*"\s*:\s*"[^"]*",?/gi, '');
      out.origin = new URL(page.url()).origin;
      out.door = outside;
      const z = gzipSync(JSON.stringify(out));
      writeFileSync(info.outputPath('recorded.json.gz'), z);
      say('recorded', Object.keys(out.http).length, 'answers', out.ws.length, 'streams', z.length, 'bytes');
    });
  });
}
