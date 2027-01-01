// The answers below belong to the public speed recording. Check the main chart, never a matching side chart.
import { press, targetOf } from './screens.mjs';

const charts = {
  'another market': ['ETH', '1h'],
  'back to BTC': ['BTC', '1h'],
  '15 minutes': ['BTC', '15m'],
  'the desk': ['BTC', '1h'],
};
function candleFor(recording, name) {
  if (!charts[name]) return undefined;
  const [coin, interval] = charts[name];
  const key = `GET /api/v1/venue/candles?interval=${interval}&limit=240&symbol=${coin}-PERP`;
  const row = recording.answers[key]?.body?.value?.at(-1);
  if (!row) return null;
  const prices = ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]);
  return prices.every((p) => typeof p === 'string' && /^\d+(?:\.\d+)?$/.test(p)) ? { coin, interval, prices } : null;
}

// Installed before the app. Only the first real input starts the clock. A tick, a paint or a long event proves nothing.
export function observePress() {
  let pending;
  // Bench only: what the browser itself says of the first picture after each event of the press.
  const told = [];
  const eyes = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (/^(pointerdown|mousedown|pointerup|mouseup|click|keydown|keyup)$/.test(e.name)) told.push([e.name, e.startTime, e.duration, e.processingEnd - e.processingStart]);
  });
  eyes.observe({ type: 'event', durationThreshold: 16, buffered: true });
  window.__picture = (at) => {
    const mine = told.filter(([, start]) => start >= at - 1);
    const most = mine.toSorted((a, b) => b[2] - a[2])[0];
    return most ? [Math.round(most[2]), most[0], Math.round(mine.reduce((n, e) => n + e[3], 0))] : [16, 'none', 0];
  };
  const visible = (el) =>
    el && !el.closest('[inert],[aria-hidden="true"]') && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const first = (css, root = document) => [...root.querySelectorAll(css)].find(visible);
  const text = (el) => el?.innerText?.replace(/\s+/g, ' ').trim() ?? '';
  const selected = (css, label) => [...document.querySelectorAll(css)].some((el) => visible(el) && text(el).startsWith(label));
  const reachable = (el) => {
    if (!el || el.disabled) return false;
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  };
  const digits = (s) =>
    s
      .replaceAll(',', '')
      .replace(/(\.\d*?)0+$/, '$1')
      .replace(/\.$/, '');
  const state = ({ name, desk, phone, candle }) => {
    const path = location.pathname;
    const sheet = first('dialog[open], [role=dialog]');
    const search = first('input[role=combobox]:focus');
    const typing = search && (search.hasAttribute('data-open') || !!sheet);
    const home = () =>
      path === '/home' &&
      !sheet &&
      !typing &&
      /Everything you have \$[\d,]+/.test(text(document.body)) &&
      selected('button:not(:disabled)', 'Buy');
    const form = first('form.orderForm');
    if (candle) {
      const { coin, interval, prices } = candle;
      const chart = first('.chart.panel');
      const canvas = chart && first('canvas[role=application]', chart);
      const identity = canvas?.getAttribute('aria-label')?.startsWith(`${coin} chart, ${interval}.`);
      const button = chart && first('.intervals [aria-pressed=true]', chart);
      const answered = name === '15 minutes' ? text(button) === interval : name === 'the desk' ? !!canvas : identity;
      if (!answered || !identity || text(button) !== interval || form?.getAttribute('aria-label') !== `Order for ${coin}-PERP`)
        return [answered, false];
      const values = [...chart.querySelectorAll('.ohlc b')].filter(visible);
      return [
        true,
        canvas.width > 0 &&
          canvas.height > 0 &&
          prices.every((price, i) => digits(text(values[i])) === digits(price)) &&
          reachable(first('.side button:enabled', form)),
      ];
    }
    if (['Markets', 'Activity', 'Money', 'Home'].includes(name)) {
      const on = selected(phone ? 'button[aria-current=page]' : '[role=tab][aria-selected=true]', name);
      if (!on) return [false, false];
      if (name === 'Money') {
        if (path !== '/money') return [true, false];
        const room = phone ? document.body : first('.money');
        const words = text(room);
        if (phone) return [true, /You can spend \$[\d,]+/.test(words) && !/Reading what trading can add/.test(words)];
        if (!room || !/Can leave now \$[\d,]+/.test(words) || !/behind your trades|margin in use/i.test(words)) return [true, false];
        // The totals can stand behind a transition while the form is still opening.
        const tabs = [...room.querySelectorAll('.m-hand button[role=tab]')].filter(visible);
        return [
          true,
          [/^(Withdraw|Move)$/, /^(Send|People)$/].every((label) => tabs.some((tab) => label.test(text(tab)) && reachable(tab))),
        ];
      }
      const content = text(document.body);
      if (name === 'Markets') return [true, path === '/trade' && /Bitcoin\s*BTC/.test(content) && /Ethereum\s*ETH/.test(content)];
      if (name === 'Activity') return [true, path === '/money/activity' && (/SOL bought/.test(content) || /Win rate/.test(content) || /LINK bought/.test(content))];
      const markets = [...document.querySelectorAll(phone ? 'button' : '[role=tab]')].find((el) => visible(el) && text(el) === 'Markets');
      return [true, home() && reachable(markets) && /Open positions/.test(content) && /BTC\s*(?:\d+×\s*)?Long/.test(content)];
    }
    if (name === 'Open orders' || name === 'Positions') {
      const on = selected('.ledger [role=tab][aria-selected=true]', name);
      return [on, on && !!first(name === 'Positions' ? '.ledger [aria-label^="Close half of"]' : '.ledger [aria-label^="Cancel "]')];
    }
    if (desk && (name === 'Buy' || name === 'Sell')) {
      const on = selected('form.orderForm .side [aria-pressed=true]', name === 'Buy' ? 'Buy / Long' : 'Sell / Short');
      return [on, on && !!first('form.orderForm [data-label="Size"] input:enabled') && !sheet];
    }
    if (name === 'an amount') {
      const input = first('form.orderForm [data-label="Size"] input');
      return [
        input?.value === '50',
        input?.value === '50' && input === document.activeElement && !input.disabled && input.getAttribute('aria-invalid') !== 'true',
      ];
    }
    if (name === 'Search')
      return [
        !!typing,
        !!typing &&
          (desk
            ? !!first('.cmdPanel [role=option],.cmdPanel button')
            : phone
              ? /how far to liquidation/i.test(text(document.body))
              : !!first('.fline')),
      ];
    if (name === 'Close Search') return [!typing, !typing && (desk ? !sheet && !!form : home())];
    const queries = { 'the first letter': desk ? 's' : 'b', 'two more letters': 'btc', 'a question': 'btc am i safe', 'Clear Search': '' };
    if (Object.hasOwn(queries, name)) {
      const typed = typing && search.value === queries[name];
      if (!typed) return [false, false];
      const words = text(document.body);
      if (name === 'a question') return [true, /stop losses would cost/.test(words) && /from its entry/i.test(words)];
      if (name === 'Clear Search') return [true, /Buy a coin/.test(text(first('.fline')))];
      if (desk) return [true, /S crypto future/.test(text(first('.cmdPanel')))];
      return [
        true,
        /Bitcoin/.test(text(first(phone ? '.fr.on' : '.fline.on'))) && (name !== 'two more letters' || /Yours BTC long/.test(words)),
      ];
    }
    if (name.startsWith('Close ')) {
      const top = sheet?.getBoundingClientRect().top;
      // Whoever closes it at once meets it still coming up. So it leaves from the highest it got, and not from where it was before the press.
      if (phone && top < pending.top) pending.top = top;
      return [
        // The phone's sheet slides away: it answers once it is seen leaving, and the page behind stands once it is gone.
        !sheet || (phone && top > pending.top + 8),
        !sheet && (desk ? !!form && !!first('[aria-label^="Close half of"]') : home()),
      ];
    }
    const dialogs = {
      'a coin': window.__full ? ['Bitcoin', /One candle/] : ['Buy BTC', /Type how much/],
      Buy: ['Buy a coin', /Bitcoin/],
      Add: ['Add money', /Send USDC/],
      'a trade': ['Bitcoin', /Close half/],
      'half of a trade': ['Review · Close half', /Allow trading/],
    };
    if (!dialogs[name]) throw Error('No expectation for ' + name);
    const [label, words] = dialogs[name];
    const open = sheet?.getAttribute('aria-label') === label;
    return [open, open && words.test(text(sheet)) && !!first('button:enabled,input:enabled', sheet)];
  };
  window.__arm = (spec) => {
    const top = first('dialog[open],[role=dialog]')?.getBoundingClientRect().top;
    const one = (pending = { spec, top, at: null, answered: null, stands: null, error: null });
    if (state(spec)[0]) one.error = 'already true';
    const expected = {
      'Close the review': 'Review · Close half',
      'Close the coin': window.__full ? 'Bitcoin' : 'Buy BTC',
      'Close Buy': 'Buy a coin',
      'Close Add': 'Add money',
      'Close the trade': 'Bitcoin',
    };
    if (expected[spec.name] && !one.error && first('dialog[open],[role=dialog]')?.getAttribute('aria-label') !== expected[spec.name])
      one.error = 'wrong dialog';
    return one.error;
  };
  window.__result = () => pending;
  const begin = (event) => {
    const one = pending;
    if (!one || one.error || !event.isTrusted) return;
    // Several letters in a row are several presses: what counts is how long the last one waits for its answer.
    if (one.at !== null && one.spec.letters && event.type === 'keydown' && one.answered === null) one.at = event.timeStamp;
    if (one.at !== null) return;
    one.at = event.timeStamp;
    if (one.spec.pointer && !event.type.startsWith('pointer')) {
      one.error = 'no pointer input';
      return;
    }
    if (one.spec.live) one.price = window.__priceAtPress();
    if (state(one.spec)[0]) {
      one.error = 'already true';
      return;
    }
    const frame = () => {
      if (pending !== one || one.error) return;
      const [answer, ready] = state(one.spec);
      // Sample after the rendering opportunity. A transient response alone never earns a ready time.
      setTimeout(() => {
        if (one !== pending || one.error) return;
        const ms = performance.now() - one.at;
        if (answer) one.answered ??= ms;
        // A busy frame can hold this callback past the deadline, even when it finally paints the right screen.
        if (ms >= 5000) one.error = one.answered === null ? 'ignored' : 'never ready';
        else if (answer && ready && state(one.spec).every(Boolean)) one.stands = ms;
        else requestAnimationFrame(frame);
      }, 0);
    };
    requestAnimationFrame(frame);
  };
  for (const kind of ['pointerdown', 'keydown']) addEventListener(kind, begin, true);
}

export async function measure(page, step, spec, live) {
  const target = targetOf(page, step);
  if (
    target &&
    !(await target.waitFor({ state: 'visible', timeout: spec.first ? 45000 : 5000 }).then(
      () => true,
      () => false,
    ))
  )
    return { error: 'input absent' };
  const error = await page.evaluate((spec) => window.__arm(spec), { ...spec, pointer: !!target });
  if (error) return { error };

  try {
    if (!(await press(page, step, spec.phone ? 'phone' : 'laptop'))) return { error: 'input absent' };

    const result = await page.evaluate(async () => {
      const one = window.__result();
      if (one.at === null) return { error: 'no input' };
      while (!one.error && one.stands === null && performance.now() - one.at < 5500) await new Promise((done) => setTimeout(done, 25));
      if (one.stands === null) one.error ??= one.answered === null ? 'ignored' : 'never ready';
      await one.price;
      await new Promise((done) => setTimeout(done, 120));
      return { answered: one.answered, stands: one.stands, error: one.error, picture: window.__picture(one.at) };
    });
    if (live && !live()) result.error ??= 'live prices unavailable';
    return result;
  } catch (error) {
    if (error.name === 'TimeoutError') return { error: 'input unavailable' };
    throw error;
  }
}

export async function presses(page, prices, screen, size, recording, mode) {
  const all = [];
  const tick = () => ['marks', 'book', 'trades'].reduce((n, ch) => n + prices.next(ch), 0);
  let ticks = 0;
  if (mode === 'live')
    await page.exposeFunction('__priceAtPress', () => {
      ticks += tick();
    });
  if (mode !== 'first-visible') await page.waitForFunction(() => performance.now() - window.__stands >= 3000, undefined, { polling: 100 });
  for (const step of screen.presses) {
    const name = step[0],
      candle = candleFor(recording, name);
    if (candle === null) {
      all.push({ error: 'candle fixture unavailable' });
      continue;
    }
    if (mode === 'settled') {
      tick();
      // Quiet before a settled comparison only. Mutations never establish an answer.
      await page.evaluate(
        () =>
          new Promise((done) => {
            const from = performance.now();
            let changed = from;
            const observer = new MutationObserver(() => {
              changed = performance.now();
            });
            observer.observe(document, { childList: true, characterData: true, subtree: true });
            const frame = () => {
              if (performance.now() - changed < 400 && performance.now() - from < 3000) return requestAnimationFrame(frame);
              observer.disconnect();
              done();
            };
            requestAnimationFrame(frame);
          }),
      );
    }
    // The bench only: as long as the calm case waits, but with no look at whether the page is quiet.
    if (process.env.HAND_MS && !step[1].type) await new Promise((done) => setTimeout(done, Number(process.env.HAND_MS)));
    ticks = 0;
    const spec = {
      name,
      first: all.length === 0,
      live: mode === 'live',
      desk: screen.name === 'desk',
      phone: size === 'phone',
      letters: !!step[1].type,
      candle,
    };
    all.push(await measure(page, step, spec, mode === 'live' ? () => ticks : null));
  }
  return all;
}
