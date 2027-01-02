import { expect } from './journey.mjs';
import { ASKS, asksFor, CHOOSE, chooseWallet, expectFront, givenBy } from './next-front.mjs';
export const button = (page, name) => page.getByRole('button', { name, exact: true });
export const coin = async (page) => {
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  await button(page.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap({ timeout: 30_000 });
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap({ timeout: 30_000 });
};

/**
 * Whether a button can be pressed, asked in one question. `isEnabled()` waits for its element: when the button changed its words after
 * `isVisible()` had seen the old ones, the walk stood still for its whole 30 seconds with the new prompt in plain sight (#17574).
 */
const ready = (one) => one.and(one.page().getByRole('button', { disabled: false })).isVisible();

const names = ASKS;
const asking = (sheet, name) => sheet.getByRole('button', { name: asksFor(name) });
export async function allow(sheet, until, asked, browserWallet) {
  const next = async () => {
    if (await ready(until)) return 'ready';
    for (const name of names) if (!asked.has(name) && (await ready(asking(sheet, name)))) return name;
    return null;
  };
  let looks = 0;
  for (let i = 0; i <= names.length; i++) {
    let choice = null;
    await expect
      .poll(async () => (choice = await next()), {
        timeout: 30_000,
        message: `Only a new permission or the final action can follow a grant. Pressed so far: ${[...asked].join(', ') || 'nothing'}`,
      })
      .not.toBeNull();
    if (choice === 'ready') return;
    const grant = asking(sheet, choice);
    let words = '';
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    const before = browserWallet?.requests.length;
    let sent = false;
    try {
      // The action bar changes in place as the sheet scrolls. Check actionability without sending a touch.
      await grant.tap({ trial: true, timeout: 5000 });
      words = await grant.innerText({ timeout: 5000 });
      sent = true;
      await grant.tap({ timeout: 5000 });
      for (const one of givenBy(choice, words)) asked.add(one);
    } catch (e) {
      // On a slow machine the sheet can take longer than one look to come to rest. While the prompt stands there and no touch was sent,
      // it is looked at again, six times in all (#17667).
      if (!/performing tap action/.test(e.message) && (await ready(grant)) && ++looks < 6) {
        i--;
        continue;
      }
      // On a slow machine what follows a prompt that is gone comes after more than one look: the page still reads. It has to come, or
      // this is the failure of the tap.
      const follows = async () => !(await grant.isVisible()) && (await next()) !== null;
      await expect
        .poll(follows, { timeout: 30_000 })
        .toBe(true)
        .catch(() => {
          throw e;
        });
      // Only a tap that was performed counts: then a second prompt for the same permission fails.
      if (!sent || !/performing tap action/.test(e.message)) continue;
      for (const one of givenBy(choice, words)) asked.add(one);
    }
    if (choice === CHOOSE) await chooseWallet(until.page(), 'tap');
    // Trading and the fee in one press are two questions to the wallet, because the exchange wants each signed by itself.
    const signs = givenBy(choice, words).length;
    if (/agree to the fee/i.test(words) && browserWallet) {
      await expect
        .poll(() => browserWallet.requests.length, { timeout: 30_000, message: 'The fee prompt reaches the wallet exactly once' })
        .toBe(before + signs);
    }
  }
  throw new Error('trading permission did not settle');
}

/**
 * Presses what opens a review. It can be pressed while the page still reads what was permitted, so a prompt may take its place before the touch
 * lands: then that prompt is answered first, each of them once (#17774). Where it takes the place right under the touch, the touch must do
 * nothing: it was meant for the review, and once it asked the wallet for the fee (#17797). A review sends no order.
 */
export async function openReview(sheet, review, asked, browserWallet) {
  const pages = review.page().getByRole('dialog');
  for (let i = 0; ; i++) {
    await allow(sheet, review, asked, browserWallet);
    const open = await pages.count(),
      before = browserWallet?.requests.length;
    try {
      await review.tap({ timeout: 5000 });
    } catch (e) {
      if (i === 5 || /performing tap action/.test(e.message)) throw e;
      continue;
    }
    let came = null;
    const next = async () => {
      if ((await pages.count()) > open) return 'the review';
      for (const name of names) if (!asked.has(name) && (await ready(asking(sheet, name)))) return name;
      return null;
    };
    await expect
      .poll(async () => (came = await next()), {
        timeout: 30_000,
        message: 'A press on "Review" opens it, or a prompt has taken its place',
      })
      .not.toBeNull();
    expect(browserWallet?.requests.length, 'A press on "Review" asks the wallet for nothing').toBe(before);
    if (came === 'the review') return;
    if (i === 5) throw new Error(`"Review" never opened; the last prompt in its place was "${came}"`);
  }
}

/** What React holds for a field: the props and states of it and of what is above it. It keeps two of each, and only one is drawn: both are said. */
const held = (el) => {
  const say = (x) => (typeof x === 'string' || x === null ? JSON.stringify(x) : typeof x);
  const one = (f) => {
    const states = [];
    for (let h = f?.memoizedState; h?.queue !== undefined && states.length < 30; h = h.next) states.push(say(h.memoizedState));
    return f ? `value ${say(f.memoizedProps?.value)}, text ${say(f.memoizedProps?.text)}, states ${states.join(' ')}` : 'none';
  };
  const out = [];
  let f = el[Object.keys(el).find((k) => k.startsWith('__reactFiber'))];
  for (let i = 0; f && i < 8; f = f.return, i++) out.push(`held ${i}: ${one(f)} | its other: ${one(f.alternate)}`);
  return out;
};

/**
 * Fills in a form that is still coming up, and holds that each entry stays. Twice an amount was gone while the prices typed after it stood
 * (#17954, and main at 6ae423bbd4), and the saved page couldn't say when it went. This says it, with what happened to the fields until then.
 * Call `heard` before the page opens. Since #20949 it went once more (#23635), so this also says what React holds for the field: the typed
 * amount in a state above an empty field means that only the drawing was lost.
 */
export async function heard(page) {
  const broke = [];
  page.on('pageerror', (e) => broke.push(`the page broke: ${e.message}`));
  await page.addInitScript(() => {
    const all = (window.__heard = []);
    const name = (e) => e?.getAttribute?.('aria-label') ?? e?.tagName ?? 'nothing';
    const put = (what) => all.push(`${Math.round(performance.now())} ${what}`) > 400 && all.shift();
    for (const k of ['focusin', 'focusout', 'input', 'change', 'click'])
      addEventListener(k, (e) => put(`${k} ${name(e.target)}${k === 'input' || k === 'change' ? ` "${e.target.value}"` : ''}`), true);
    // Once more when the page is done with it. Empty: React heard it and put the old value back at once. Typed: a later redraw emptied it. Missing: stopped.
    addEventListener('input', (e) => put(`input over ${name(e.target)} "${e.target.value}"`));
    const fields = (nodes) =>
      [...nodes].flatMap((n) => (n.nodeType === 1 ? [n, ...n.querySelectorAll('input')] : [])).filter((n) => n.matches('input'));
    new MutationObserver((changes) => {
      for (const { addedNodes, removedNodes } of changes) {
        for (const one of fields(removedNodes)) put(`gone: ${name(one)}`);
        for (const one of fields(addedNodes)) put(`came: ${name(one)}`);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  return async (entries) => {
    const stands = async (upTo) => {
      for (const [field, value] of entries.slice(0, upTo)) {
        const is = await field.inputValue();
        if (is === value) continue;
        const log = [...(await page.evaluate(() => window.__heard.slice(-60))), ...(await field.evaluate(held))];
        throw new Error(
          `After ${upTo} of ${entries.length} entries ${field} holds "${is}", not "${value}".\n${[...broke, ...log].join('\n')}`,
        );
      }
    };
    for (const [i, [field, value]] of entries.entries()) {
      await field.fill(value);
      await stands(i + 1);
    }
    await entries.at(-1)[0].blur();
    await stands(entries.length);
  };
}

/**
 * What became of an order, a close or a stop stands in a row at the foot of the phone. A press opens it in full, under the heading it has there. The very
 * first order opens that by itself.
 */
export async function inFull(page, heading, wait) {
  const title = page.getByRole('heading', typeof heading === 'string' ? { name: heading, exact: true } : { name: heading });
  const row = page.locator('.p-sent:is([data-sent="accepted"], [data-sent="refused"], [data-sent="unanswered"]) button.p-words');
  await expect(title.or(row).first()).toBeVisible(wait);
  if (!(await title.isVisible())) await row.first().click(wait);
  await expect(title).toBeVisible(wait);
}
