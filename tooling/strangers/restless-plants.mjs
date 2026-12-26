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
