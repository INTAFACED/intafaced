import { expect } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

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

export async function routeTradingVenue(page) {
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
    if (size !== '0')
      venue.positions.unshift({ ...(held ?? venue.positions[0]), symbol: intent.symbol, size, side: signed > 0 ? 'long' : 'short' });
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

  const place = (intent, id) => {
    const quote = quotes[intent.symbol];
    const best = intent.side === 'buy' ? quote.ask : quote.bid;
    const crosses =
      intent.type === 'market' || (intent.side === 'buy' ? Number(intent.price) >= Number(best) : Number(intent.price) <= Number(best));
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

  const trigger = (intent, id) => {
    const order = {
      ...seeded('orders/open?owner=0x').value[0],
      venueOrderId: String(700_000 + made),
      venueClientOrderId: id,
      symbol: intent.symbol,
      side: intent.side,
      type: 'stop_loss',
      price: intent.triggerPrice,
      amount: intent.quantity,
      remaining: intent.quantity,
      reduceOnly: true,
      trigger: { price: intent.triggerPrice, source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
    };
    venue.orders.unshift(order);
    return order;
  };

  await on('status', () => ({ ...status, tradesSignedBy: 'owner_wallet' }));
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
    return { ...json, value: json.value.map((market) => ({ ...market, triggerSources: ['mark'] })) };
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
  await on('protection-agent', () => ({ agentAddress: orderId(1).slice(0, 42), agentName: 'TEST', approved: true, validUntil: null }));
  await on('preview', (r) => {
    const { intent } = r.postDataJSON();
    const worth = Number(intent.amount) * Number(intent.price ?? quotes[intent.symbol].ask);
    const usdc = (amount) => known({ asset: 'USDC', amount });
    return answer({
      symbol: intent.symbol,
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: (worth / 10).toFixed(10) },
      role: 'taker',
      venueFee: usdc((worth * 0.00045).toFixed(10)),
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
  const key = page.getByRole('dialog', { name: 'Check before you sign' }).getByRole('button', { name: 'Continue in wallet' });
  const next = async () => ((await key.isVisible()) ? 'sign' : (await done()) ? 'done' : 'wait');
  const settled = () => expect.poll(next, { timeout: 20_000 }).not.toBe('wait');
  for (await settled(); (await next()) === 'sign'; await settled()) {
    const before = venue.sent.length;
    await key.click();
    await expect.poll(() => venue.sent.length).toBeGreaterThan(before);
  }
}

export const rawDigits = (page) =>
  page.evaluate(() => {
    const raw = /\d\.\d{7,}|\d{4,}\.\d{3,}|,\d{3}\.\d{3,}/;
    const found = [];
    const seen = (el) => el.getClientRects().length > 0;
    const where = (el) => el.closest('[data-testid]')?.dataset.testid ?? el.className;
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = words.nextNode(); node; node = words.nextNode()) {
      const text = node.textContent.trim();
      if (raw.test(text) && node.parentElement && seen(node.parentElement)) found.push(`${where(node.parentElement)}: ${text}`);
    }
    for (const field of document.querySelectorAll('input'))
      if (raw.test(field.value) && seen(field)) found.push(`${where(field)} field: ${field.value}`);
    for (const named of document.querySelectorAll('[aria-label], [title]'))
      for (const name of [named.getAttribute('aria-label'), named.getAttribute('title')])
        if (name && raw.test(name) && seen(named)) found.push(`${where(named)} name: ${name}`);
    return found;
  });
