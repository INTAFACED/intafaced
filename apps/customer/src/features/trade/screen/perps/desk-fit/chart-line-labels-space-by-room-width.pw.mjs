import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const answerTo = (url) => demoAnswer(url, 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const LABELS = ['exit-line-stop', 'exit-line-target', 'exit-line-entry', 'exit-line-entry-actions'];

test('window 1100px, desk room under 1024px: a press anywhere in a chart-line label’s press box lands on that label (#13746)', async ({
  page,
}) => {
  await openDesk(page, 1100, 900, async () => {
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
      const value = [exit('930001', 'take_profit', 'take_profit_market', 1.1), exit('930002', 'stop_loss', 'stop_market', 0.9)];
      return route.fulfill({ json: { ...answer, value } });
    });
  });
  await page.addStyleTag({ content: '.lt-room { inline-size: 1000px !important; max-inline-size: 1000px !important; }' });
  const sizes = await page.evaluate(() => ({
    wide: matchMedia('(min-width: 1024px)').matches,
    room: document.querySelector('.lt-room').clientWidth,
  }));
  expect(sizes).toEqual({ wide: true, room: 1000 });
  for (const id of LABELS) await expect(page.getByTestId(id)).toBeVisible();
  await page.getByTestId('exit-line-entry').evaluate((entry) => entry.scrollIntoView({ block: 'center' }));

  const presses = () =>
    page.evaluate((ids) => {
      const keyOf = (id) => {
        const mark = document.querySelector(`[data-testid="${id}"]`);
        return mark.matches('button') ? mark : mark.querySelector('button');
      };
      return ids.flatMap((id) => {
        const key = keyOf(id);
        const after = getComputedStyle(key, '::after');
        const box = key.getBoundingClientRect();
        const press = after.content === 'none' ? { top: 0, bottom: 0, left: 0, right: 0 } : after;
        const top = box.top - Math.max(0, -parseFloat(press.top));
        const bottom = box.bottom + Math.max(0, -parseFloat(press.bottom));
        const left = box.left - Math.max(0, -parseFloat(press.left));
        const right = box.right + Math.max(0, -parseFloat(press.right));
        const missed = [];
        for (let y = top + 1; y < bottom; y += 3)
          for (const x of [left + 1, (left + right) / 2, right - 1]) {
            const hit = document.elementFromPoint(x, y);
            const on = ids.find((other) => keyOf(other).contains(hit));
            if (on && on !== id) missed.push(`${id} at ${Math.round(x)},${Math.round(y)} lands on ${on}`);
          }
        return [`${id} press ${Math.round(bottom - top)}px`, ...missed];
      });
    }, LABELS);
  let last = '';
  await expect
    .poll(
      async () => {
        const was = last;
        last = JSON.stringify(await presses());
        return last === was;
      },
      { intervals: [1500] },
    )
    .toBe(true);
  const found = JSON.parse(last);
  expect(
    found.filter((line) => / press /.test(line) && !/ press (4[4-9]|[5-9]\d)px/.test(line)),
    last,
  ).toEqual([]);
  expect(found.filter((line) => / lands on /.test(line))).toEqual([]);
});
