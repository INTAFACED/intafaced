import { expect } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures } from './desk-fit.test-util.mjs';

const AT = new Date(DEMO_NOW).toISOString();
const known = (value) => ({ known: true, value });
const seeded = (path) =>
  structuredClone(demoAnswer(`http://demo/api/v1/venue/${path}`, 'GET', null, { signedIn: true, now: DEMO_NOW }).json);
const orderId = (n) => `0x${String(n).padStart(32, '0')}`;
const MANY_DECIMALS = '.6354430387';

const manyDecimals = (position) => ({
  ...position,
  entryPrice: position.entryPrice.split('.')[0] + MANY_DECIMALS,
  liquidationPrice: known(position.liquidationPrice.value.split('.')[0] + MANY_DECIMALS),
  unrealisedPnl: position.unrealisedPnl + '4430387',
  margin: position.margin + '4430387',
});

async function routeTradingVenue(page) {
  const status = seeded('status');
  const quotes = Object.fromEntries(['BTC-PERP', 'ETH-PERP'].map((symbol) => [symbol, seeded(`best-prices?symbol=${symbol}`).value]));
  const venue = {
    positions: seeded('positions?owner=0x').value.map(manyDecimals),
    orders: seeded('orders/open?owner=0x').value,
    fills: seeded('fills?owner=0x').value,
    sent: [],
  };
  const prepared = new Map();
  let made = 0;
  const answer = (value) => ({ venueId: status.venue.id, asOf: AT, reportedAt: AT, test: true, value });
  const on = (path, reply) =>
    page.route(new RegExp(`/api/v1/venue/${path}(\\?|$)`), async (route) => {
      const said = await reply(route.request());
      return said === null ? route.fallback() : route.fulfill(said.status ? said : { json: said });
    });

  const typed = (intent, signer) => {
    made += 1;
    const actionKey = `TEST-action-${made}`;
    const id = orderId(700_000 + made);
    prepared.set(actionKey, { intent, id });
    return {
      actionKey,
      prepared: {
        venueId: status.venue.id,
        signer,
        nonce: String(made),
        venueClientOrderId: id,
        typedData: {
          domain: { name: 'TEST venue', version: '1', chainId: status.chainId },
          types: { Order: [{ name: 'action', type: 'string' }] },
          primaryType: 'Order',
          message: { action: actionKey },
        },
        digest: `0x${'ab'.repeat(32)}`,
      },
      reused: false,
      signed: false,
      lastOutcome: null,
    };
  };

  const fill = (intent, id, price) => {
    const held = venue.positions.find((one) => one.symbol === intent.symbol);
    const signed =
      (held ? Number(held.size) * (held.side === 'long' ? 1 : -1) : 0) + Number(intent.amount) * (intent.side === 'buy' ? 1 : -1);
    const size = String(Number(Math.abs(signed).toFixed(5)));
    venue.positions = venue.positions.filter((one) => one !== held);
    if (size === '0') venue.orders = venue.orders.filter((one) => one.symbol !== intent.symbol || !one.trigger);
    else venue.positions.unshift({ ...(held ?? venue.positions[0]), symbol: intent.symbol, size, side: signed > 0 ? 'long' : 'short' });
    venue.fills.unshift({
      ...venue.fills[0],
      fillId: String(990_000 + made),
      venueClientOrderId: id,
      symbol: intent.symbol,
      side: intent.side,
      price,
      amount: intent.amount,
      filledAt: AT,
      realisedPnl: null,
    });
  };

  const bestFor = ({ symbol, side }) => (side === 'buy' ? quotes[symbol].ask : quotes[symbol].bid);
  const crossesNow = (intent) =>
    intent.type === 'market' ||
    (intent.side === 'buy' ? Number(intent.price) >= Number(bestFor(intent)) : Number(intent.price) <= Number(bestFor(intent)));

  const place = (intent, id) => {
    const best = bestFor(intent);
    const crosses = crossesNow(intent);
    const order = {
      ...seeded('orders/open?owner=0x').value[0],
      venueOrderId: String(700_000 + made),
      venueClientOrderId: id,
      symbol: intent.symbol,
      side: intent.side,
      type: intent.type,
      timeInForce: intent.timeInForce,
      price: intent.price ?? best,
      amount: intent.amount,
      filled: crosses ? intent.amount : '0',
      remaining: crosses ? '0' : intent.amount,
      averagePrice: crosses ? best : null,
      status: crosses ? 'filled' : 'open',
      reduceOnly: intent.reduceOnly ?? false,
    };
    if (crosses) fill(intent, id, best);
    else venue.orders.unshift(order);
    return order;
  };

  const trigger = (intent, id, role = 'stop_loss') => {
    const order = {
      ...seeded('orders/open?owner=0x').value[0],
      venueOrderId: String(700_000 + made),
      venueClientOrderId: id,
      symbol: intent.symbol,
      side: intent.side,
      type: role,
      price: intent.triggerPrice,
      amount: intent.quantity,
      remaining: intent.quantity,
      reduceOnly: true,
      trigger: { price: intent.triggerPrice, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
    };
    venue.orders.unshift(order);
    return order;
  };

  await on('status', () => ({ ...status, tradesSignedBy: 'owner_wallet', exitsWithEntry: true, closeSlippageBps: 500 }));
  await on('builder-fee-approval', () => answer(status.builder?.feeBps ?? '0'));
  await on('positions', () => answer(venue.positions));
  await on('orders/open', () => answer(venue.orders));
  await on('fills', () => answer(venue.fills));
  await on('orders/by-client-id', (r) => {
    const id = new URL(r.url()).searchParams.get('clientOrderId');
    return answer(venue.orders.find((one) => one.venueClientOrderId === id) ?? null);
  });
  await on('markets', (r) => {
    const { json } = demoAnswer(r.url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const marked = ({ symbol, mark }) => (quotes[symbol] ? known(quotes[symbol].bid) : mark);
    return { ...json, value: json.value.map((market) => ({ ...market, triggerSources: ['mark'], mark: marked(market) })) };
  });
  await on('protections', async (r) => {
    if (r.method() === 'GET') return { protections: [] };
    const asked = r.postDataJSON();
    const {
      actionKey,
      prepared: step,
      reused,
    } = typed({ ...asked, kind: 'stop' }, asked.signer ?? { role: 'owner', address: asked.owner });
    return { restsOn: 'venue', actionKey, prepared: step, reused };
  });
  await on('protections/breakeven', async (r) => {
    const { owner, symbol } = r.postDataJSON();
    const held = venue.positions.find((one) => one.symbol === symbol);
    const paid = held.side === 'long' ? 1.0009 : 0.9991;
    const { actionKey, prepared: step, reused } = typed({ kind: 'stop' }, { role: 'owner', address: owner });
    return {
      symbol,
      side: held.side === 'long' ? 'sell' : 'buy',
      quantity: held.size,
      entryPrice: held.entryPrice,
      openingFees: '6.6',
      closeFeeBps: '4.5',
      exactPrice: held.entryPrice,
      triggerPrice: String(Math.round(Number(held.entryPrice) * paid)),
      steps: [{ does: 'place_stop', actionKey, prepared: step, reused }],
      replaces: [],
      next: 'call_again',
    };
  });
  await on('protection-agent', () => ({ agentAddress: orderId(1).slice(0, 42), agentName: 'TEST', approved: true, validUntil: null }));
  await on('preview', (r) => {
    const { intent } = r.postDataJSON();
    const worth = Number(intent.amount) * Number(intent.price ?? quotes[intent.symbol].ask);
    const makes = !crossesNow(intent);
    const usdc = (amount) => known({ asset: 'USDC', amount });
    return answer({
      symbol: intent.symbol,
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: (worth / 10).toFixed(10) },
      role: makes ? 'maker' : 'taker',
      venueFee: usdc((worth * (makes ? 0.00012 : 0.00045)).toFixed(10)),
      builderFee: usdc((worth * 0.00005).toFixed(10)),
      perpetual: {
        leverageBps: 100000,
        marginMode: 'cross',
        initialMargin: known((worth / 10).toFixed(10)),
        liquidationPrice: known((intent.side === 'sell' ? '64700' : '53500') + MANY_DECIMALS),
      },
    });
  });
  await on('prepare', (r) => {
    const { intent, signer } = r.postDataJSON();
    return typed(intent, signer);
  });
  await on('submit', (r) => {
    const { actionKey } = r.postDataJSON();
    const { intent, id } = prepared.get(actionKey);
    venue.sent.push(intent);
    const accepted = (order, more = {}) => ({
      actionKey,
      outcome: { definite: true, accepted: true, venueRef: actionKey, order, asOf: AT, ...more },
      readBack: null,
    });
    if (intent.kind === 'place_order') return accepted(place(intent, id));
    if (intent.kind === 'place_orders') {
      const legs = intent.orders.map((one, leg) => {
        const legId = orderId(800_000 + made * 10 + leg);
        const order = one.trigger
          ? trigger({ symbol: one.symbol, side: one.side, triggerPrice: one.trigger.price, quantity: one.amount }, legId, one.trigger.role)
          : place(one, legId);
        return { definite: true, accepted: true, venueRef: actionKey, order, asOf: AT };
      });
      return accepted(null, { legs });
    }
    if (intent.kind === 'stop') return accepted(trigger(intent, id));
    if (intent.kind === 'cancel_orders') {
      const gone = new Set(intent.orders.map((one) => one.venueClientOrderId));
      venue.orders = venue.orders.filter((one) => !gone.has(one.venueClientOrderId));
      return accepted(null, {
        legs: intent.orders.map(() => ({ definite: true, accepted: true, venueRef: actionKey, order: null, asOf: AT })),
      });
    }
    if (intent.kind === 'cancel_order')
      venue.orders = venue.orders.filter((one) => one.symbol !== intent.symbol || one.venueClientOrderId !== intent.clientOrderKey);
    return accepted(null);
  });
  return venue;
}

export async function signInWallet(page, venue, done) {
  const sheet = page.getByRole('dialog', { name: 'Check before you sign' });
  const key = sheet.getByRole('button', { name: 'Continue in wallet' });
  const next = async () => ((await key.isVisible()) ? 'sign' : (await done()) ? 'done' : 'wait');
  const settled = () => expect.poll(next, { timeout: 20_000 }).not.toBe('wait');
  for (await settled(); (await next()) === 'sign'; await settled()) {
    const before = venue.sent.length;
    await key.click();
    await expect.poll(() => venue.sent.length).toBeGreaterThan(before);
  }
  await expect(sheet).toHaveCount(0);
}

export const rawDigits = (page) =>
  page.evaluate(() => {
    const raw = { test: (text) => /\d\.\d{7,}|\.6354/.test(text) || /(\d{4,}|,\d{3})\.\d{3,}(?! ?USDC|\d)/.test(text) };
    const found = [];
    const VENUE_EXACT = '[data-testid="venue-positions"] [data-cell]';
    const SIGNED = ['lock', 'venue-fee', 'builder-fee', 'liquidation'].map((line) => `[data-testid="venue-review"] [data-line="${line}"]`);
    const EXACT = [`${VENUE_EXACT}[data-cell="margin"]`, ...SIGNED].join(', ');
    const seen = (el) => el.getClientRects().length > 0;
    const where = (el) => el.closest('[data-testid]')?.dataset.testid ?? el.className;
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      const text = node.textContent.trim();
      if (node.parentElement?.closest(EXACT)) continue;
      if (raw.test(text) && node.parentElement && seen(node.parentElement)) found.push(`${where(node.parentElement)}: ${text}`);
    }
    for (const field of document.querySelectorAll('input'))
      if (raw.test(field.value) && seen(field)) found.push(`${where(field)} field: ${field.value}`);
    for (const named of document.querySelectorAll('[aria-label], [title]'))
      for (const name of [named.getAttribute('aria-label'), named.closest(VENUE_EXACT) ? null : named.getAttribute('title')])
        if (name && raw.test(name) && seen(named)) found.push(`${where(named)} name: ${name}`);
    return found;
  });

export async function openTradingDesk(page, width, height, path) {
  let venue;
  await openDesk(
    page,
    width,
    height,
    async () => {
      await publishLiveFigures(page);
      venue = await routeTradingVenue(page);
    },
    path,
  );
  await expect(page.getByTestId('venue-positions').first()).toBeVisible({ timeout: 30_000 });
  const ticket = page.getByTestId('perps-ticket').first();
  return {
    venue,
    ticket,
    size: ticket.getByRole('textbox', { name: /^Size/ }),
    stop: ticket.getByRole('textbox', { name: /stop loss/i }).first(),
    btc: page.getByTestId('venue-positions').first().locator('tr[data-symbol="BTC-PERP"]'),
    review: page.getByTestId('venue-review'),
    confirm: page.getByTestId('venue-review').getByRole('button', { name: /^(Add to|Open|Make) / }),
    blotter: page.getByTestId('venue-blotter').first(),
    modal: page.locator('dialog:modal'),
  };
}

export const keysUnderANotice = (page) =>
  page.evaluate(async () => {
    const ends = document.getAnimations().filter((one) => one.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.all(ends.map((one) => one.finished.catch(() => null)));
    const seen = (el) => {
      let { left, top, right, bottom } = el.getBoundingClientRect();
      for (let up = el.parentElement; up; up = up.parentElement) {
        if (getComputedStyle(up).overflow === 'visible') continue;
        const edge = up.getBoundingClientRect();
        [left, top, right, bottom] = [
          Math.max(left, edge.left),
          Math.max(top, edge.top),
          Math.min(right, edge.right),
          Math.min(bottom, edge.bottom),
        ];
      }
      return el.checkVisibility() && right - left > 1 && bottom - top > 1 ? { left, top, right, bottom } : null;
    };
    const notices = [...document.querySelectorAll('[data-slot="toast"], .bmq-strip')].map(seen).filter(Boolean);
    const top = [...document.querySelectorAll('dialog')].findLast((one) => one.matches(':modal'));
    const within = top
      ? [top]
      : document.querySelectorAll('[data-testid="perps-ticket"], [data-testid="venue-blotter"], [data-testid="venue-flatten"]');
    const keys = [...within].flatMap((one) => [...one.querySelectorAll('button, a[href], input, select, textarea')]);
    return keys
      .filter((key) => !key.closest('[data-slot="toast"], .bmq-strip'))
      .map((key) => ({ name: key.getAttribute('aria-label') ?? (key.textContent || key.tagName), box: seen(key) }))
      .filter(({ box }) =>
        box ? notices.some((one) => one.left < box.right && box.left < one.right && one.top < box.bottom && box.top < one.bottom) : false,
      )
      .map(({ name }) => name);
  });
