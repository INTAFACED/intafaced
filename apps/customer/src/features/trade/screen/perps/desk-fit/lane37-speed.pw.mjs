import { openDesk, routeOwnerSignedReview, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const ANSWER_MS = 150;
const PUSH_MS = 1_600;
const BASE = 'https://api.hyperliquid-testnet.xyz';
const LIGHT = new Set(['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus']);
const PER_20 = new Set(['recentTrades', 'historicalOrders', 'userFills', 'userFillsByTime', 'fundingHistory', 'userFunding']);
const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
const cloidOf = (n) => '0x' + String(n).padStart(32, '0');

class Venue {
  constructor({ neighbour = 0, stream = true } = {}) {
    Object.assign(this, { neighbour, stream, t0: Date.now(), spent: [], byType: {}, refused: 0, ours: {}, sockets: new Set(), fills: [], n: 910100 });
    this.position = null;
    this.orders = [this.order(910001, 'B', '56461.0', '0.1'), this.order(910002, 'A', '61167.0', '0.05')];
    this.gone = [];
  }
  now() { return DEMO_NOW + (Date.now() - this.t0); }
  order(oid, side, px, sz, extra = {}) {
    return { coin: 'BTC', side, limitPx: px, sz, oid, timestamp: DEMO_NOW - 60_000, triggerCondition: 'N/A', isTrigger: false, triggerPx: '0.0', children: [],
      isPositionTpsl: false, reduceOnly: false, orderType: 'Limit', origSz: sz, tif: 'Gtc', cloid: cloidOf(oid), ...extra };
  }
  state(dex) {
    const p = dex === '' ? this.position : null;
    const m = { accountValue: dex === '' ? '10000.0' : '0.0', totalNtlPos: p ? '588.0' : '0.0', totalRawUsd: '10000.0', totalMarginUsed: p ? '58.8' : '0.0' };
    return { marginSummary: m, crossMarginSummary: m, crossMaintenanceMarginUsed: '0.0', withdrawable: '9000.0', time: this.now(),
      assetPositions: p ? [{ type: 'oneWay', position: { coin: 'BTC', szi: p.szi, leverage: { type: 'cross', value: 10 }, entryPx: '58814.5', positionValue: '588.145',
        unrealizedPnl: '0.0', returnOnEquity: '0.0', liquidationPx: '53027.1', marginUsed: '58.8', maxLeverage: 40, cumFunding: { allTime: '0.0', sinceOpen: '0.0', sinceChange: '0.0' } } }] : [] };
  }
  answer(b) {
    switch (b.type) {
      case 'meta': return { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 40 }, { name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 25 }], marginTables: [] };
      case 'spotMeta': return { tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0, tokenId: '0x6d1e7cde53ba9467b783cb7c530ce054' }, { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1, tokenId: '0xc4bf3f870c0e9465323c0b6ed28096c2' }],
        universe: [{ tokens: [1, 0], name: 'PURR/USDC', index: 0, isCanonical: true }] };
      case 'perpDexs': return [null, { name: 'xyz', fullName: 'XYZ', assetToStreamingOiCap: [] }];
      case 'metaAndAssetCtxs': return [{ universe: [{ name: 'xyz:NVDA', szDecimals: 3, maxLeverage: 10 }], marginTables: [], collateralToken: 0 }, [{ openInterest: '10.0', funding: '0.0', markPx: '100.0', oraclePx: '100.0', prevDayPx: '100.0', dayNtlVlm: '0.0' }]];
      case 'clearinghouseState': return this.state(b.dex ?? '');
      case 'spotClearinghouseState': return { balances: [{ coin: 'USDC', token: 0, total: '100.0', hold: '0.0', entryNtl: '0.0' }] };
      case 'frontendOpenOrders': return b.dex ? [] : this.orders;
      case 'userFillsByTime': return this.fills.filter((f) => f.time >= b.startTime);
      case 'historicalOrders': return [...this.gone, ...this.orders.map((order) => ({ order, status: 'open', statusTimestamp: order.timestamp }))];
      case 'userAbstraction': return 'default';
      case 'activeAssetData': return { user: b.user, coin: b.coin, leverage: { type: 'cross', value: 10 }, maxTradeSzs: ['1.0', '1.0'], availableToTrade: ['9000.0', '9000.0'] };
      case 'userFees': return { userCrossRate: '0.00045', userAddRate: '0.00015', userSpotCrossRate: '0.0007', userSpotAddRate: '0.0004', dailyUserVlm: [] };
      case 'portfolio': return ['perpDay', 'perpWeek', 'perpMonth', 'perpAllTime'].map((k) => [k, { accountValueHistory: [], pnlHistory: [], vlm: '0.0' }]);
      case 'orderStatus': return { status: 'unknownOid' };
      default: return [];
    }
  }
  async info(route) {
    const b = route.request().postDataJSON();
    const now = Date.now();
    this.spent = this.spent.filter((s) => s.at > now - 60_000);
    const used = this.spent.reduce((a, s) => a + s.weight, 0);
    await later(ANSWER_MS / 2);
    const answer = this.answer(b);
    const weight = (LIGHT.has(b.type) ? 2 : 20) + (PER_20.has(b.type) && Array.isArray(answer) ? Math.floor(answer.length / 20) : 0);
    this.spent.push({ at: now, weight });
    (this.log ??= []);
    if (!['clearinghouseState', 'spotClearinghouseState'].includes(b.type) && this.log.length < 90) this.log.push([Date.now() - this.t0, b.type + (b.coin ?? '') + (b.dex ?? '')]);
    const row = (this.byType[b.type] ??= { requests: 0, weight: 0 });
    row.requests += 1;
    row.weight += weight;
    await later(ANSWER_MS / 2);
    const headers = { 'access-control-allow-origin': '*' };
    if (used + weight + this.neighbour > 1200) {
      this.refused += 1;
      return route.fulfill({ status: 429, headers, contentType: 'application/json', body: 'null' }).catch(() => {});
    }
    return route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(answer) }).catch(() => {});
  }
  socket(ws) {
    if (!this.stream) return ws.close({ code: 1011, reason: 'off' });
    this.opened = (this.opened ?? 0) + 1;
    const conn = { ws, subs: [] };
    this.sockets.add(conn);
    ws.onMessage((text) => {
      const m = JSON.parse(text);
      if (m.method === 'ping') return ws.send(JSON.stringify({ channel: 'pong' }));
      if (m.method === 'unsubscribe') return void (conn.subs = conn.subs.filter((s) => JSON.stringify(s) !== JSON.stringify(m.subscription)));
      if (m.method !== 'subscribe') return;
      setTimeout(() => {
        ws.send(JSON.stringify({ channel: 'subscriptionResponse', data: { method: 'subscribe', subscription: m.subscription } }));
        conn.subs.push(m.subscription);
        this.push(conn, [m.subscription], true);
      }, ANSWER_MS);
    });
    ws.onClose(() => this.sockets.delete(conn));
    conn.timer = setInterval(() => (this.sockets.has(conn) ? this.push(conn, conn.subs) : clearInterval(conn.timer)), PUSH_MS);
  }
  push(conn, subs, first = false) {
    for (const s of subs) {
      const { type, user, dex = '' } = s;
      const frame = type === 'clearinghouseState' ? { dex, user, clearinghouseState: this.state(dex) }
        : type === 'openOrders' ? { dex, user, orders: dex ? [] : this.orders }
        : type === 'spotState' ? { user, spotState: this.answer({ type: 'spotClearinghouseState' }) }
        : type === 'userFills' && first ? { isSnapshot: true, user, fills: this.fills } : null;
      if (frame) this.send(conn, type, frame);
    }
  }
  send(conn, channel, data) {
    const text = JSON.stringify({ channel, data });
    setTimeout(() => { try { conn.ws.send(text); } catch { this.sockets.delete(conn); } }, ANSWER_MS / 2);
  }
  tell(channel, dataOf) {
    for (const conn of this.sockets) for (const s of conn.subs) if (s.type === channel) this.send(conn, channel, dataOf(s.user));
  }
  fill(side, sz, dir, cloid, oid) {
    const f = { coin: 'BTC', px: '58814.5', sz, side, time: this.now(), startPosition: this.position?.szi ?? '0.0', dir, closedPnl: '0.0', hash: '0x' + String(oid).padStart(64, '0'),
      oid, crossed: true, fee: '0.26', tid: oid * 7, cloid, feeToken: 'USDC', twapId: null };
    this.fills.push(f);
    this.tell('userFills', (user) => ({ user, fills: [f] }));
  }
  ended(order, status) {
    this.orders = this.orders.filter((o) => o.oid !== order.oid);
    this.gone.unshift({ order: { ...order, sz: status === 'filled' ? '0.0' : order.sz }, status, statusTimestamp: this.now() });
    const { coin, side, limitPx, sz, oid, timestamp, origSz, cloid } = order;
    this.tell('orderUpdates', () => [{ order: { coin, side, limitPx, sz, oid, timestamp, origSz, cloid }, status, statusTimestamp: this.now() }]);
  }
  open(cloid) {
    const oid = (this.n += 1);
    const entry = this.order(oid, 'B', '59000.0', '0.01', { orderType: 'Market', tif: 'Ioc', cloid, timestamp: this.now() });
    this.fill('B', '0.01', 'Open Long', cloid, oid);
    this.position = { szi: '0.01' };
    this.ended(entry, 'filled');
    this.stopOrder = this.order((this.n += 1), 'A', '56000.0', '0.01', { isTrigger: true, triggerPx: '57000.0', triggerCondition: 'Price below 57000', orderType: 'Stop Market', reduceOnly: true, timestamp: this.now() });
    this.orders = [...this.orders, this.stopOrder];
    return oid;
  }
  stopFires() {
    const s = this.stopOrder;
    this.fill('A', '0.01', 'Close Long', s.cloid, s.oid);
    this.position = null;
    this.ended(s, 'filled');
  }
}

async function world(page, venue) {
  const prepared = new Map();
  const seen = [];
  await page.exposeBinding('lane37', (_s, name) => void seen.push([name, Date.now()]));
  await openDesk(page, 1440, 900, async () => {
    await page.clock.setSystemTime(new Date(DEMO_NOW));
    await page.clock.resume();
    venue.t0 = Date.now();
    await page.addInitScript(() => {
      const watch = {
        row: () => !!document.querySelector('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]'),
        orders: () => document.querySelectorAll('[data-testid="venue-open-orders"] tbody tr').length,
        said: () => /\S/.test(document.querySelector('[data-testid="venue-outcome"]')?.textContent ?? ''),
      };
      const was = {};
      const look = () => {
        for (const [name, read] of Object.entries(watch)) {
          const now = read();
          if (now !== was[name]) { was[name] = now; void window.lane37?.(name + ':' + now); }
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await routeOwnerSignedReview(page);
    await page.route(/\/api\/v1\/venue\//, async (route) => {
      const r = route.request();
      const path = new URL(r.url()).pathname.replace('/api/v1/venue', '');
      venue.ours[path] = (venue.ours[path] ?? 0) + 1;
      await later(ANSWER_MS / 2);
      if (path === '/preview' && r.method() === 'POST') {
        const { intent } = r.postDataJSON();
        const known = (value) => ({ known: true, value });
        await later(ANSWER_MS / 2);
        return route.fulfill({ json: { venueId: 'hyperliquid-testnet', asOf: new Date(venue.now()).toISOString(), value: { symbol: intent.symbol, kind: 'perpetual', lock: { asset: 'USDC', amount: '58.8' }, role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.26' }), builderFee: known({ asset: 'USDC', amount: '0.05' }), perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('58.8'), liquidationPrice: known('53027.1') } } } });
      }
      if (path === '/prepare') {
        const body = r.postDataJSON();
        const n = prepared.size + 1;
        const actionKey = 'TEST-action-' + n;
        prepared.set(actionKey, { intent: body.intent, cloid: cloidOf(700000 + n) });
        await later(ANSWER_MS / 2);
        return route.fulfill({ json: { actionKey, reused: false, signed: false, lastOutcome: null, prepared: { venueId: 'hyperliquid-testnet', signer: body.signer, nonce: String(n), venueClientOrderId: cloidOf(700000 + n),
          typedData: { domain: { name: 'TEST venue', version: '1', chainId: 421614 }, types: { Order: [{ name: 'action', type: 'string' }] }, primaryType: 'Order', message: { action: actionKey } }, digest: '0x' + 'ab'.repeat(32) } } });
      }
      if (path === '/submit') {
        const { actionKey } = r.postDataJSON();
        venue.log?.push([Date.now() - venue.t0, 'SUBMIT ' + actionKey + ' ' + prepared.get(actionKey)?.intent.kind]);
        const { intent, cloid } = prepared.get(actionKey);
        const outcome = { definite: true, accepted: true, venueRef: actionKey, order: null, asOf: new Date(venue.now()).toISOString() };
        seen.push(['venue', Date.now()]);
        if (intent.kind.startsWith('cancel')) {
          venue.ended(venue.orders[0], 'canceled');
        } else {
          const oid = venue.open(cloid);
          outcome.order = { venueOrderId: String(oid), venueClientOrderId: cloid, symbol: intent.symbol, side: intent.side, type: intent.type, timeInForce: intent.timeInForce, price: intent.price ?? '60000', amount: intent.amount,
            filled: intent.amount, remaining: '0', averagePrice: '58814.5', status: 'filled', locked: '0', lockedAsset: 'USDC', reduceOnly: false };
        }
        await later(ANSWER_MS / 2);
        return route.fulfill({ json: { actionKey, outcome, readBack: null } });
      }
      const told = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: venue.now() });
      await later(ANSWER_MS / 2);
      if (!told) return route.fallback();
      if (path === '/status') return route.fulfill({ status: told.status, json: { ...told.json, tradesSignedBy: 'owner_wallet', walletReads: { baseUrl: BASE, perpDexs: ['xyz'] } } }).catch(() => {});
      if (path === '/builder-fee-approval') return route.fulfill({ status: told.status, json: { ...told.json, value: '10' } }).catch(() => {});
      if (path === '/best-prices') return route.fulfill({ status: told.status, json: { ...told.json, slippageCapBps: { known: true, value: '50' } } }).catch(() => {});
      return route.fulfill({ status: told.status, json: told.json }).catch(() => {});
    });
    await page.route(/venueOrderLabels\.list/, async (route) => { await later(ANSWER_MS); return route.fulfill({ json: { result: { data: { labels: [], types: [] } } } }); });
    await page.route(BASE + '/info', (route) => venue.info(route));
    await page.routeWebSocket('wss://api.hyperliquid-testnet.xyz/ws', (ws) => venue.socket(ws));
  });
  return seen;
}

const wallet = (page) => page.getByRole('dialog', { name: 'Check before you sign' }).getByRole('button', { name: 'Continue in wallet' });
const after = (seen, name, from) => { const hit = seen.find(([n, at]) => n === name && at >= from); return hit ? hit[1] - from : null; };
const mid = (list) => { const l = list.filter((x) => x !== null).sort((a, b) => a - b); return { median: l[Math.floor(l.length / 2)] ?? null, worst: l.at(-1) ?? null, of: l.length, all: list }; };
const say = (name, value) => console.log('LANE37 ' + JSON.stringify({ name, ...value }));

test.describe.configure({ mode: 'parallel' });
for (const [name, options, rounds] of [['alone', {}, 6], ['no-stream', { stream: false }, 4], ['shared-limit', { neighbour: 650 }, 3]])
  test('speed ' + name + ': order to position, stop fired to gone, requests a minute', async ({ page }) => {
    test.setTimeout(400_000);
    const venue = new Venue(options);
    const seen = await world(page, venue);
    page.on('pageerror', (e) => console.log('PAGEERROR ' + e.message));
    const row = page.locator('[data-testid="venue-positions"] tr[data-symbol="BTC-PERP"]');
    await expect(page.getByTestId('perps-ticket')).toBeVisible({ timeout: 30_000 });
    await later(3_000);
    venue.byType = {}; venue.ours = {};
    const idleFrom = Date.now();
    await later(60_000);
    const idle = Object.values(venue.byType).reduce((a, r) => ({ requests: a.requests + r.requests, weight: a.weight + r.weight }), { requests: 0, weight: 0 });
    say(name + ' idle minute', { ms: Date.now() - idleFrom, ...idle, byType: venue.byType, ours: venue.ours, refused: venue.refused });
    const out = { pressToRow: [], fillToRow: [], pressToSaid: [], stopToGone: [], stopToSaidOrders: [] };
    venue.byType = {}; venue.ours = {};
    const tradingFrom = Date.now();
    for (let i = 0; i < rounds; i += 1) {
      const ticket = page.getByTestId('perps-ticket');
      await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
      await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 90_000 });
      const review = page.getByTestId('venue-review');
      await review.getByRole('button', { name: /^(Open|Add to) long$/ }).click({ timeout: 90_000 });
      await wallet(page).waitFor({ timeout: 90_000 });
      const from = Date.now();
      await wallet(page).click();
      await expect(row).toHaveCount(1, { timeout: 60_000 });
      await later(300);
      const venueAt = seen.findLast(([n]) => n === 'venue')[1];
      out.pressToRow.push(after(seen, 'row:true', from));
      out.fillToRow.push(after(seen, 'row:true', venueAt));
      out.pressToSaid.push(after(seen, 'said:true', from));
      await review.getByRole('button', { name: 'Back', exact: true }).click({ timeout: 10_000 }).catch(() => page.keyboard.press('Escape'));
      await later(4_000 + i * 370);
      const fired = Date.now();
      venue.stopFires();
      await expect(row).toHaveCount(0, { timeout: 60_000 });
      await later(300);
      out.stopToGone.push(after(seen, 'row:false', fired));
      await later(2_000);
    }
    const busy = Object.values(venue.byType).reduce((a, r) => ({ requests: a.requests + r.requests, weight: a.weight + r.weight }), { requests: 0, weight: 0 });
    say(name + ' trading', { ms: Date.now() - tradingFrom, orders: rounds, ...busy, byType: venue.byType, ours: venue.ours, opened: venue.opened });
    say(name + ' log', { rare: venue.log });
    say(name, { ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, mid(v)])), refused: venue.refused });
  });

for (const [name, options] of [['alone', {}], ['no-stream', { stream: false }]])
  test('speed ' + name + ': cancel to gone, elsewhere cancelled to gone', async ({ page }) => {
    test.setTimeout(200_000);
    const venue = new Venue(options);
    const seen = await world(page, venue);
    await page.getByTestId('venue-blotter').getByRole('button', { name: 'Open orders', exact: true }).click();
    const rows = page.locator('[data-testid="venue-open-orders"] tbody tr');
    await expect(rows).toHaveCount(2, { timeout: 30_000 });
    await later(20_000);
    const out = { cancelPressToGone: [], cancelVenueToGone: [], elsewhereToGone: [], elsewhereToShown: [] };
    const elsewhere = Date.now();
    venue.ended(venue.orders.find((o) => o.oid === 910002), 'canceled');
    await expect(rows).toHaveCount(1, { timeout: 60_000 });
    await later(200);
    out.elsewhereToGone.push(after(seen, 'orders:1', elsewhere));
    await later(5_000);
    const placed = Date.now();
    venue.orders = [...venue.orders, venue.order(910003, 'A', '61200.0', '0.02')];
    await expect(rows).toHaveCount(2, { timeout: 60_000 });
    await later(200);
    out.elsewhereToShown.push(after(seen, 'orders:2', placed));
    await later(3_000);
    await rows.first().getByRole('button', { name: /^Cancel/ }).first().click();
    await wallet(page).waitFor({ timeout: 20_000 });
    const from = Date.now();
    await wallet(page).click();
    await expect(rows).toHaveCount(1, { timeout: 60_000 });
    await later(200);
    out.cancelPressToGone.push(after(seen, 'orders:1', from));
    out.cancelVenueToGone.push(after(seen, 'orders:1', seen.findLast(([n]) => n === 'venue')[1]));
    say(name + ' orders', { ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, mid(v)])) });
  });
