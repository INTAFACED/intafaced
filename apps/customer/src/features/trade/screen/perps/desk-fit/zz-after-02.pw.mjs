import { openDesk, publishLiveFigures, routeOwnerSignedReview, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { busyAccount, routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { routeSessionVenue, sessionWorld } from '../testing/session-venue.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

/** The desk with a trading session, and a list that can lose a position by itself. */
async function deskWithSession(page, width, height) {
  const account = busyAccount();
  let world;
  await openDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    await page.addInitScript(() => {
      window.looks = [];
      const every = window.setInterval;
      window.setInterval = (run, ms, ...rest) =>
        every(
          (...args) => {
            if (ms !== 250) return run(...args);
            if (window.lookAway) return undefined;
            window.looks.push(performance.now());
            return run(...args);
          },
          ms,
          ...rest,
        );
    });
    await routeBusyAccount(page, account);
    await routeOwnerSignedReview(page);
    world = await routeSessionVenue(page, { ...sessionWorld(), lost: 0 }, { closeSlippageBps: 50, cancelsPerAction: 10 });
    const best = { bid: '100', ask: '100.1' };
    await page.route(/\/api\/v1\/venue\/best-prices\?.*symbol=X/, (route) =>
      route.fulfill({
        json: {
          venueId: 'test',
          asOf: new Date(DEMO_NOW).toISOString(),
          value: { symbol: new URL(route.request().url()).searchParams.get('symbol'), ...best },
          slippageCapBps: { known: true, value: '50' },
        },
      }),
    );
  });
  if (width < 600) await showPart(page, 'Positions');
  const list = page.getByTestId('venue-positions');
  const row = (base) => list.locator(`tr[data-symbol="${base}-PERP"]`);
  const close = (base) => row(base).getByTestId('venue-close').getByRole('button');
  const review = page.getByTestId('venue-close-review');
  await close('BTC').click();
  await review.getByRole('button', { name: 'Start trading session', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Check before you sign', exact: true })
    .getByRole('button', { name: 'Continue in wallet', exact: true })
    .click();
  await expect(review.getByTestId('venue-session-ready')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(review).toHaveCount(0);
  // The review gave the focus back to its row, and the list stands still for whoever has the focus in it.
  const leaves = async (base) => {
    account.positions.splice(
      account.positions.findIndex((one) => one.symbol === `${base}-PERP`),
      1,
    );
    // Looks at every frame. `expect` looks once a second, and a press that comes that late is a good one again.
    await page.waitForFunction((still) => !document.querySelector(still), `[data-testid="venue-positions"] tr[data-symbol="${base}-PERP"]`);
  };
  return { world, account, list, row, close, review, leaves };
}

const middle = async (key) => {
  const { x, y, width, height } = await key.boundingBox();
  return [x + width / 2, y + height / 2];
};

test.describe('on a phone', () => {
  test.use({ isMobile: true, hasTouch: true });

  // Catches: a finger, which is nowhere until it presses, that holds the card that just moved to where it was aimed.
  for (let n = 0; n < 40; n += 1)
    test(`measure after ${n}`, async ({ page }) => {
      const { close, leaves, row } = await deskWithSession(page, 390, 844);
      await page.evaluate(() => {
        const there = () => document.querySelector('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]');
        const tick = () => {
          if (there()) requestAnimationFrame(tick);
          else window.wentAt = performance.now();
        };
        tick();
        addEventListener('scroll', () => (window.scrolledAt = window.wentAt ? window.scrolledAt : performance.now()), true);
        addEventListener(
          'pointerdown',
          (event) => {
            window.pressed = performance.now();
            const key = event.target.closest('button, label, [role="checkbox"]');
            window.hit = `${key?.textContent?.slice(0, 20) ?? event.target.tagName} in ${key?.closest('tr')?.dataset.symbol ?? 'no row'}`;
          },
          true,
        );
      });
      const finger = await page.context().newCDPSession(page);
      const touch = (type, touchPoints) => finger.send('Input.dispatchTouchEvent', { type, touchPoints });
      // Safari on an iPhone doesn't scroll along when something above goes, as this browser does.
      await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
      await row('ETH').getByTestId('venue-close').locator('input').fill('100');
      await page.evaluate(() => document.activeElement.blur());
      await close('BTC').evaluate((key) => key.scrollIntoView({ block: 'center' }));
      // The list looks four times a second where its rows stand, and has to see them here before one goes: after an answer the next is 2 s away.
      await page.waitForResponse(/\/api\/v1\/venue\/positions(\?|$)/);
      await leaves('BTC');
      const [x, y] = await middle(close('ETH'));
      await touch('touchStart', [{ x, y }]);
      const refused = page.getByTestId('list-press-refused');
      const held = page.getByTestId('venue-close-reading').or(page.getByTestId('venue-close-holding'));
      const said = await refused
        .or(held)
        .first()
        .waitFor({ timeout: 3_000 })
        .then(
          async () => ((await refused.count()) ? 'refused' : 'HELD'),
          () => 'NOTHING',
        );
      const seen = await page.evaluate(() => ({
        gap: Math.round(window.pressed - window.wentAt),
        stood: Math.round(window.wentAt - window.scrolledAt),
        looks: window.looks.filter((at) => at > window.scrolledAt && at < window.wentAt).length,
        all: window.looks.length,
        hit: window.hit,
      }));
      console.log('GAP after', said, JSON.stringify(seen));
      await touch('touchEnd', []);
    });
});
