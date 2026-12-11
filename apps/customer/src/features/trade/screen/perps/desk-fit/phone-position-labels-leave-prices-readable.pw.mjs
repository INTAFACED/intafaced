import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const answerTo = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW }).json;

// The demo world's BTC-PERP long with a take profit 3% above its entry and a stop loss 3% below, with its
// liquidation price on the chart and without one, which draws the three prices further apart.
for (const liquidation of [true, false])
  test(`desk at 390x844, liquidation price ${liquidation ? 'known' : 'unknown'}: no label or key on a position's chart covers another`, async ({
    page,
  }) => {
    await openDesk(page, 390, 844, async () => {
      // A TEST taker fee, which the recording leaves unpublished: the labels carry their result and R, as wide as live ones.
      await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
        const answer = answerTo(route.request().url());
        return route.fulfill({
          json: { ...answer, value: answer.value.map((m) => ({ ...m, takerFeeBps: { known: true, value: '4.5' } })) },
        });
      });
      await page.route(/\/api\/v1\/venue\/positions(\?|$)/, (route) => {
        const answer = answerTo(route.request().url());
        const unknown = { known: false, reason: 'TEST: none published' };
        const value = answer.value.map((p) => (liquidation ? p : { ...p, liquidationPrice: unknown }));
        return route.fulfill({ json: { ...answer, value } });
      });
      await page.route(/\/api\/v1\/venue\/orders\/open(\?|$)/, (route) => {
        const url = route.request().url();
        const answer = answerTo(url);
        const held = answerTo(url.replace('/orders/open', '/positions')).value.find((p) => p.symbol === 'BTC-PERP');
        const exit = (id, role, type, share) => {
          const price = (Number(held.entryPrice) * share).toFixed(0);
          return {
            ...answer.value.find((o) => o.symbol === 'BTC-PERP' && o.side === 'sell'),
            venueOrderId: id,
            venueClientOrderId: `0x${id.padStart(32, '0')}`,
            type,
            amount: held.size,
            remaining: held.size,
            price,
            reduceOnly: true,
            trigger: { price, role, source: 'mark', state: 'waiting', triggeredAt: null, failure: null },
          };
        };
        const value = [exit('930001', 'take_profit', 'take_profit_market', 1.03), exit('930002', 'stop_loss', 'stop_market', 0.97)];
        return route.fulfill({ json: { ...answer, value } });
      });
    });

    const marks = [
      ...['exit-line-stop', 'exit-line-target', 'exit-line-entry', 'exit-line-entry-actions', 'price-bell'].map(
        (id) => `[data-testid="${id}"]`,
      ),
      '#tv-attr-logo',
    ];
    for (const mark of marks) await expect(page.locator(mark)).toBeVisible();
    await expect(page.getByTestId('exit-line-stop')).toContainText(/Stop [\d,]+ · -[\d,.]+ USDC · -1\.00R/);
    const boxes = () =>
      page.evaluate(
        (ids) =>
          ids.map((id) => {
            const { left, right, top, bottom } = document.querySelector(id).getBoundingClientRect();
            return { id, left, right, top, bottom };
          }),
        marks,
      );
    // The marks follow the price scale, which is read once a second: they have settled once two reads further apart agree.
    let last = '';
    await expect
      .poll(
        async () => {
          const was = last;
          last = JSON.stringify(await boxes());
          return last === was;
        },
        { intervals: [1500] },
      )
      .toBe(true);
    const drawn = await boxes();
    const covered = drawn.flatMap((a, i) =>
      drawn
        .slice(i + 1)
        .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
        .map((b) => `${a.id} and ${b.id}`),
    );
    expect(covered, last).toEqual([]);
  });
