import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

export const STOP_ID = `0x${'5'.repeat(32)}`;
export const FIRED_AT = new Date(DEMO_NOW - 60_000).toISOString();
const PLACED_AT = new Date(DEMO_NOW - 3 * 3_600_000).toISOString();

const answerOf = (route) => {
  const r = route.request();
  return demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
};

export async function routeStopThatFires(page, fired) {
  await page.route(/\/api\/v1\/venue\/fills(\?|$)/, (route) => {
    if (!fired()) return route.fallback();
    const { status, json } = answerOf(route);
    const stopFill = {
      fillId: 'TEST-stop',
      venueClientOrderId: STOP_ID,
      symbol: 'BTC-PERP',
      side: 'sell',
      price: '57120',
      amount: '0.1',
      role: 'taker',
      venueFee: '2.5',
      builderFee: '0.3',
      feeAsset: 'USDC',
      realisedPnl: '-51.82',
      filledAt: FIRED_AT,
      positionBefore: '0.35',
    };
    return route.fulfill({ status, json: { ...json, value: [stopFill, ...json.value] } });
  });
  await page.route(/\/api\/v1\/venue\/orders\/history(\?|$)/, (route) => {
    if (!fired()) return route.fallback();
    const { status, json } = answerOf(route);
    const [first] = json.orders;
    const trigger = { price: '57125', source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: FIRED_AT, failure: null };
    const stop = {
      ...first.order,
      venueClientOrderId: STOP_ID,
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'market',
      status: 'filled',
      reduceOnly: true,
      amount: '0.1',
      filled: '0.1',
      remaining: '0',
      averagePrice: '57120',
      origin: 'stop',
      trigger,
    };
    return route.fulfill({ status, json: { ...json, orders: [...json.orders, { order: stop, placedAt: PLACED_AT }] } });
  });
}

export const clearOfPriceScales = (notice) =>
  notice.evaluate((el) => {
    const own = el.getBoundingClientRect();
    return [...document.querySelectorAll('.tv-lightweight-charts td:last-child')].every((scale) => {
      const box = scale.getBoundingClientRect();
      return own.right <= box.left || box.right <= own.left || own.bottom <= box.top || box.bottom <= own.top;
    });
  });
