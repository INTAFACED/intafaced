import { expect } from './journey.mjs';
import { CHOOSE, chooseWallet, expectFront } from './next-front.mjs';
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

const names = ['Open your wallet', CHOOSE, 'Allow trading', 'Agree to the fee', 'Allow stops'];
export async function allow(sheet, until, asked, browserWallet) {
  const next = async () => {
    if (await ready(until)) return 'ready';
    for (const name of names) if (!asked.has(name) && (await ready(button(sheet, name)))) return name;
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
    const grant = button(sheet, choice);
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    const before = browserWallet?.requests.length;
    let sent = false;
    try {
      // The action bar changes in place as the sheet scrolls. Check actionability without sending a touch.
      await grant.tap({ trial: true, timeout: 5000 });
      sent = true;
      await grant.tap({ timeout: 5000 });
      asked.add(choice);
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
      asked.add(choice);
    }
    if (choice === CHOOSE) await chooseWallet(until.page(), 'tap');
    if (choice === 'Agree to the fee' && browserWallet) {
      await expect
        .poll(() => browserWallet.requests.length, { timeout: 30_000, message: 'The fee prompt reaches the wallet exactly once' })
        .toBe(before + 1);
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
      for (const name of names) if (!asked.has(name) && (await ready(button(sheet, name)))) return name;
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
