import { openDesk, openTradeDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openWindow, row, venueAnswers } from '../testing/command-window.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const shots = process.env.PERPS_FIT_SHOTS;
const picture = (page, name) => (shots ? page.screenshot({ path: `${shots}/hurt-${name}.png` }) : null);

const order = (n, more) => ({
  venueOrderId: String(n),
  venueClientOrderId: `0x${String(n).padStart(32, '0')}`,
  timeInForce: 'GTC',
  filled: '0',
  averagePrice: null,
  status: 'open',
  locked: '0',
  lockedAsset: 'USDC-PERP',
  cancelReason: null,
  origin: 'user',
  originRef: null,
  label: null,
  ...more,
});
/** A stop on the whole Bitcoin long, far behind the price at which the exchange liquidates it, and an order that would make the short bigger. */
const ORDERS = [
  order(1, {
    symbol: 'BTC-PERP',
    side: 'sell',
    type: 'market',
    price: '45000',
    amount: '0',
    remaining: '0',
    reduceOnly: true,
    trigger: { price: '50000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
  }),
  order(2, {
    symbol: 'ETH-PERP',
    side: 'sell',
    type: 'limit',
    price: '1800',
    amount: '2',
    remaining: '2',
    reduceOnly: false,
    trigger: null,
  }),
];

async function held(page, positions) {
  await venueAnswers(page);
  const answer = (value) => ({ json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value } });
  await page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => route.fulfill(answer(ORDERS)));
  if (positions) await page.route(/\/api\/v1\/venue\/positions(\?|$)/, (route) => route.fulfill(answer(positions)));
}

const LATE = 'Bitcoin long has a stop that comes too late';
const results = (page) => page.locator('.finder-dialog .finder-results');
const lines = (page) => results(page).getByRole('option');

/** Reads the answer as a person does: what is there, that it fits, and that nothing calls a late stop a good one. */
async function reads(page) {
  const all = results(page);
  await expect(all).toContainText('is closest to liquidation');
  await expect(all).toContainText('Liquidation comes before your stop at 50,000');
  await expect(all).toContainText('A waiting order can still add to your positions');
  await expect(all).toContainText('If every price');
  expect(await lines(page).count()).toBeLessThanOrEqual(8);
  const words = await page.locator('.finder-dialog').innerText();
  expect(words).not.toMatch(/\bsafe|\bcovered|at most|Every position has a stop/i);
  const cut = await all.evaluate((el) =>
    [...el.querySelectorAll('.app-row__name, .app-row__sub, .finder-fix__do, .app-row__value')]
      .filter((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline')
      .map((one) => one.textContent),
  );
  expect(cut, 'no line is cut off').toEqual([]);
}

const liquidationIn = async (line) => /(?:At|liquidation at) ([\d,.]*\d)/.exec(await line.innerText())[1];

async function fixes(page, line) {
  const liquidation = Number((await liquidationIn(line)).replaceAll(',', ''));
  await line.click();
  const trigger = page.getByTestId('protect-arm-review').locator('[data-line="trigger"]');
  await expect(trigger).toHaveAttribute('data-value', /^\d/);
  expect(Number(await trigger.getAttribute('data-value')), 'the price it offers comes before the liquidation').toBeGreaterThan(liquidation);
}

// Catches: a calm answer beside a stop that can't help, a figure that disagrees with the position's own row, and a fix that sends.
test('"what can hurt me" names the late stop, agrees with the desk, and opens the review', async ({ page }) => {
  const { input, sent } = await openWindow(page, { answers: held });
  await input.fill('what can hurt me');
  await reads(page);
  await picture(page, 'asked-1440');
  const bitcoin = lines(page).filter({ hasText: 'Bitcoin long' }).filter({ hasText: '50,000' });
  await expect(page.getByTestId('venue-blotter'), 'the desk’s own row says the same price').toContainText(await liquidationIn(bitcoin));

  await expect(page.getByTestId('venue-blotter'), 'and the row says that its stop comes too late').toContainText('past liq.');

  const strip = page.getByTestId('venue-risk-strip');
  await expect(strip, 'the account panel counts the late stop as none, as the answer does').toContainText('2 have no stop to count on');
  await expect(strip.getByTestId('venue-risk-late-stop')).toHaveText('liquidation comes before the stop on BTC-PERP');

  await input.fill('what if btc falls 5%');
  await expect(page.getByTestId('finder-say')).toContainText('If Bitcoin falls 5%: about −$');
  await expect(row(page, 'Bitcoin long')).toBeVisible();
  await input.fill('what if everything falls 10%');
  await expect(page.getByTestId('finder-say')).toContainText('If every price falls 10%: about');
  await expect(row(page, 'Bitcoin long')).toContainText('past its liquidation price');
  await expect(results(page)).not.toContainText('Stays open');
  await picture(page, 'everything-falls-1440');

  await input.fill('no stop');
  await fixes(page, row(page, LATE));
  await picture(page, 'review-1440');
  expect(sent).toEqual([]);
});

const positionsPanel = (page) => page.locator('section.pd-panel[data-type="positions"]');

/** Where every other part of the panel stands, with the button and without it. */
const besideTheButton = (page) =>
  positionsPanel(page).evaluate((panel) => {
    const key = panel.querySelector('[data-testid="perps-what-can-hurt-me"]');
    const rest = [...panel.querySelectorAll('*')].filter((el) => !key.contains(el) && !el.contains(key));
    const stand = () =>
      rest.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return `${el.tagName} ${[x, y, width, height].map(Math.round)}`;
      });
    const shown = stand();
    key.style.display = 'none';
    const hidden = stand();
    key.style.display = '';
    return { shown, hidden };
  });

// Catches: the button's words drawn over the chart above a narrow panel, or over the panel's own title and tabs.
test('in the narrow panel of the Trade layout the button stands clear of everything, or leaves, at every width', async ({ page }) => {
  await openTradeDesk(page, 1440, 900, () => held(page));
  const button = positionsPanel(page).getByTestId('perps-what-can-hurt-me');
  await expect(button).toBeVisible();
  await picture(page, 'trade-layout-1440');
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    const { shown, hidden } = await besideTheButton(page);
    expect(shown, `${width}: the panel’s own parts stand where they stood`).toEqual(hidden);
    if (await button.isHidden()) continue;
    const touched = await button.evaluate((key) => {
      const panel = key.closest('.pd-panel');
      const mine = key.getBoundingClientRect();
      const body = panel.querySelector('.pd-panel-body').getBoundingClientRect();
      const words = document.createRange();
      words.selectNodeContents(panel.querySelector('[data-panel-title]'));
      const others = [words, ...[...panel.querySelectorAll('button')].filter((one) => one !== key)].map((one) => [
        one.textContent ?? String(one),
        one.getBoundingClientRect(),
      ]);
      const meets = ([, box]) =>
        box.width > 0 && box.left < mine.right && box.right > mine.left && box.top < mine.bottom && box.bottom > mine.top;
      const inside = mine.left >= body.left && mine.right <= body.right && mine.top >= body.top && mine.bottom <= body.bottom;
      return [...others.filter(meets).map(([name]) => name), ...(inside ? [] : ['the panel’s edge'])];
    });
    expect(touched, `${width}: what the button touches`).toEqual([]);
  }
});

// Catches: a button that pushes the head's own keys aside, or stays between them when somebody drags the panel narrow.
test('on Summit the button stands beside the head’s own keys, and leaves when the panel is dragged narrow', async ({ page }) => {
  await openDesk(page, 1440, 900, () => held(page));
  const button = positionsPanel(page).getByTestId('perps-what-can-hurt-me');
  await expect(button).toBeVisible();
  const { shown, hidden } = await besideTheButton(page);
  expect(shown, 'the panel’s own parts stand where they stood').toEqual(hidden);
  await positionsPanel(page).evaluate((panel) => {
    panel.style.inlineSize = '26rem';
  });
  await expect(button).toBeHidden();
});

// Catches: a phone where the button is missing, the lines are cut off, or the fix opens nothing.
test('on a phone the button above the positions gives the same answer and the same review', async ({ page }) => {
  await openDesk(page, 390, 844, () => held(page));
  await showPart(page, 'Positions');
  const button = page.getByTestId('perps-what-can-hurt-me');
  await expect(button).toBeVisible();
  await picture(page, 'button-390');
  await button.click();
  await reads(page);
  await picture(page, 'asked-390');
  await fixes(page, lines(page).filter({ hasText: 'Bitcoin long' }).filter({ hasText: '50,000' }));
  await picture(page, 'review-390');
});

test('without positions: one plain line, and nothing to press', async ({ page }) => {
  const { input } = await openWindow(page, { answers: (on) => held(on, []) });
  await input.fill('what can hurt me');
  await expect(page.getByTestId('finder-say')).toHaveText(
    'You have no open positions, so there is nothing to liquidate and no stop missing.',
  );
  await expect(lines(page)).toHaveCount(0);
});

// Catches: the words about a late stop pushing "Close 100%" out of the row, so that the way out is cut off on the position in most danger.
test('desk at 1710x980: a stop behind the liquidation leaves every key of its row in sight', async ({ page }) => {
  await openDesk(page, 1710, 980, () => held(page));
  const late = page.getByTestId('venue-blotter').locator('tr[data-symbol="BTC-PERP"]');
  await expect(late).toContainText('past liq.');
  const over = await late.evaluate((el) => {
    const room = el.closest('table').parentElement.getBoundingClientRect();
    return [...el.querySelectorAll('button')].filter((key) => key.getBoundingClientRect().right > room.right).map((key) => key.textContent);
  });
  expect(over).toEqual([]);
});
