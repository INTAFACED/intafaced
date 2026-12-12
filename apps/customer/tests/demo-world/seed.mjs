import { keccak256, toHex } from 'viem';

export const demoWalletKey = () => keccak256(toHex('intafaced TEST demo wallet'));

const SCALE = 10n ** 8n;
const big = (s) => {
  const [w, f = ''] = String(s).split('.');
  const neg = w.startsWith('-');
  const v = BigInt(w.replace('-', '') || '0') * SCALE + BigInt((f + '00000000').slice(0, 8));
  return neg ? -v : v;
};
const dec = (v, places = 8) => {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const f = (a % SCALE).toString().padStart(8, '0').slice(0, places).replace(/0+$/, '');
  return `${neg ? '-' : ''}${a / SCALE}${f ? `.${f}` : ''}`;
};
const mul = (a, b) => (a * b) / SCALE;

function recordedMid(calls, symbol) {
  const best = calls[`GET /api/v1/venue/best-prices?symbol=${symbol}`]?.json?.value;
  if (!best?.bid || !best?.ask) return null;
  return (big(best.bid) + big(best.ask)) / 2n;
}

function accountOnSecondTier(recorded) {
  const schedule = recorded?.json?.value?.schedule;
  const tier = schedule?.tiers?.[1];
  if (!tier) return recorded ? { '/api/v1/venue/fee-tier': recorded } : {};
  const account = {
    tierName: tier.name,
    volume: { known: true, value: dec((big(tier.fromVolume) * 148n) / 100n + big('148210.4'), 2) },
    spot: tier.spot,
    perpetual: tier.perpetual,
    tierUpdatedAt: recorded.json.asOf,
    stakingDiscount: null,
  };
  return { '/api/v1/venue/fee-tier': { ...recorded, json: { ...recorded.json, value: { ...recorded.json.value, account } } } };
}

const PROGRAMME_BLANK = {
  tier: 'regular',
  scheduleVersion: 'local-test',
  program: null,
  volume: null,
  next: null,
  snapshotsRunning: false,
  nextSnapshotAt: null,
  lastSnapshot: null,
  snapshots: [],
  excluded: [],
};

const ownBookOff = (recorded) =>
  recorded?.json ? { '/api/v1/fees/published': { ...recorded, json: { ...recorded.json, ownBook: false } } } : {};

export function seededAccount(calls, { now, venueId }) {
  const at = (msAgo) => new Date(now - msAgo).toISOString();
  const asOf = (value) => ({ status: 200, json: { venueId, value, asOf: at(0), reportedAt: at(0), test: true } });
  const btc = recordedMid(calls, 'BTC-PERP') ?? big('58000');
  const eth = recordedMid(calls, 'ETH-PERP') ?? big('1650');
  const positions = [
    { symbol: 'BTC-PERP', side: 'long', size: big('0.25'), entry: (btc * 98n) / 100n, lev: 10n },
    { symbol: 'ETH-PERP', side: 'short', size: big('3'), entry: (eth * 103n) / 100n, lev: 5n },
  ].map((p) => {
    const pnl = mul(p.side === 'long' ? btc - p.entry : p.entry - (p.symbol === 'ETH-PERP' ? eth : btc), p.size);
    const mark = p.symbol === 'ETH-PERP' ? eth : btc;
    const margin = mul(p.entry, p.size) / p.lev;
    const liq = p.side === 'long' ? (p.entry * (100n - 100n / p.lev + 2n)) / 100n : (p.entry * (100n + 100n / p.lev - 2n)) / 100n;
    return {
      symbol: p.symbol,
      side: p.side,
      size: dec(p.size),
      entryPrice: dec(p.entry, 1),
      markPrice: dec(mark, 1),
      unrealisedPnl: dec(pnl, 2),
      marginMode: 'cross',
      margin: dec(margin, 2),
      leverageBps: Number(p.lev) * 10_000,
      liquidationPrice: { known: true, value: dec(liq, 1) },
      maintenanceMargin: { known: true, value: dec(margin / 4n, 2) },
      _pnl: pnl,
      _margin: margin,
    };
  });
  const usedMargin = positions.reduce((s, p) => s + p._margin, 0n);
  const upnl = positions.reduce((s, p) => s + p._pnl, 0n);
  const collateral = big('25000');
  const equity = collateral + upnl;
  const order = (id, symbol, side, amount, price, minsAgo, extra = {}) => ({
    venueOrderId: String(id),
    venueClientOrderId: `0x${String(id).padStart(32, '0')}`,
    symbol,
    side,
    type: 'limit',
    timeInForce: 'GTC',
    price: dec(price, 2),
    amount,
    filled: '0',
    remaining: amount,
    averagePrice: null,
    status: 'open',
    locked: '0',
    lockedAsset: 'USDC-PERP',
    reduceOnly: false,
    trigger: null,
    cancelReason: null,
    origin: 'user',
    originRef: null,
    label: null,
    _placedAt: at(minsAgo * 60_000),
    ...extra,
  });
  const open = [
    order(910001, 'BTC-PERP', 'buy', '0.1', (btc * 96n) / 100n, 42),
    order(910002, 'BTC-PERP', 'sell', '0.05', (btc * 104n) / 100n, 18),
    order(910003, 'ETH-PERP', 'buy', '1.5', (eth * 97n) / 100n, 7),
  ];
  const fill = (id, symbol, side, amount, price, minsAgo, role, pnl = null) => ({
    fillId: String(id),
    venueClientOrderId: `0x${String(id).padStart(32, '0')}`,
    symbol,
    side,
    price: dec(price, 1),
    amount,
    role,
    venueFee: dec(mul(mul(price, big(amount)), big('0.00035')), 4),
    builderFee: '0',
    feeAsset: 'USDC',
    realisedPnl: pnl,
    filledAt: at(minsAgo * 60_000),
  });
  const fills = [
    fill(920005, 'ETH-PERP', 'sell', '3', (eth * 103n) / 100n, 95, 'taker'),
    fill(920004, 'BTC-PERP', 'buy', '0.15', (btc * 98n) / 100n, 160, 'maker'),
    fill(920003, 'BTC-PERP', 'buy', '0.1', (btc * 98n) / 100n, 170, 'taker'),
    fill(920002, 'BTC-PERP', 'sell', '0.2', (btc * 99n) / 100n, 60 * 26, 'taker', '84.12'),
    fill(920001, 'BTC-PERP', 'buy', '0.2', (btc * 97n) / 100n, 60 * 30, 'maker'),
  ];
  const monthOfSmallerTrades = [3, 4, 5, 6, 8, 9, 11, 13, 14, 16, 17, 19, 21, 22, 24, 25, 27, 28].map((day, i) => {
    const price = (btc * BigInt(96 + (i % 5))) / 100n;
    const amount = ['0.06', '0.11', '0.04', '0.15', '0.08', '0.12', '0.05', '0.1', '0.07'][i >> 1];
    return {
      ...fill(919900 - i, 'BTC-PERP', i % 2 ? 'buy' : 'sell', amount, price, 60 * 24 * day + 40 * i, i % 3 ? 'taker' : 'maker'),
      builderFee: dec(mul(mul(price, big(amount)), big('0.00005')), 4),
    };
  });
  const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
  const filled = fills.map((f) => ({
    order: strip(
      order(f.fillId, f.symbol, f.side, f.amount, big(f.price), 0, {
        type: f.role === 'maker' ? 'limit' : 'market',
        filled: f.amount,
        remaining: '0',
        averagePrice: f.price,
        status: 'filled',
      }),
    ),
    placedAt: f.filledAt,
  }));
  return {
    '/api/v1/venue/balances': asOf([
      { asset: 'USDC', free: '8250.5', locked: '0', total: '8250.5' },
      { asset: 'PURR', free: '1200', locked: '0', total: '1200' },
      {
        asset: 'USDC-PERP',
        free: dec(equity - usedMargin, 2),
        locked: dec(usedMargin, 2),
        total: dec(equity, 2),
        lockedBy: { inOrders: '0', margin: dec(usedMargin, 2), staked: '0' },
      },
    ]),
    '/api/v1/venue/positions': asOf(positions.map(strip)),
    '/api/v1/venue/orders/open': asOf(open.map(strip)),
    '/api/v1/venue/fills': (u) => {
      const since = Date.parse(u.searchParams.get('since') ?? '') || 0;
      return asOf([...fills, ...monthOfSmallerTrades].filter((f) => Date.parse(f.filledAt) >= since));
    },
    '/api/v1/venue/orders/history': {
      status: 200,
      json: {
        venueId,
        orders: [...open.map((o) => ({ order: strip(o), placedAt: o._placedAt })), ...filled],
        next: null,
        asOf: at(0),
      },
    },
    '/api/v1/venue/leverage': (u) => {
      const symbol = u.searchParams.get('symbol');
      const held = positions.find((p) => p.symbol === symbol);
      return asOf(symbol ? { symbol, leverageBps: held?.leverageBps ?? 100_000, marginMode: 'cross' } : null);
    },
    '/api/v1/venue/account-mode': asOf({ mode: 'standard', spot: null, perps: null, actions: null }),
    '/api/v1/venue/builder-fee-approval': asOf('0.01'),
    ...accountOnSecondTier(calls['GET /api/v1/venue/fee-tier']),
    ...ownBookOff(calls['GET /api/v1/fees/published']),
    '/api/v1/account/fee-tier': { status: 200, json: PROGRAMME_BLANK },
    '/api/v1/venue/convert/history': { status: 200, json: { conversions: [], asOf: at(0) } },
    '/api/v1/venue/session': (u) => ({
      status: 200,
      json: { venueId, owner: (u.searchParams.get('owner') ?? '').toLowerCase(), current: null, asOf: at(0) },
    }),
    ...moneySeeds({ at, venueId }),
    '/api/v1/venue/account-summary': asOf({
      asset: 'USDC-PERP',
      equity: dec(equity, 2),
      free: dec(equity - usedMargin, 2),
      usedMargin: dec(usedMargin, 2),
      maintenanceMargin: dec(usedMargin / 4n, 2),
      marginRatio: { known: true, value: dec((usedMargin * SCALE) / 4n / equity, 4) },
      cross: null,
    }),
  };
}

const DAY = 86_400_000;
const hash = (n) => `0x${n.toString(16).padStart(64, '0')}`;
const trpcOk = (data) => ({ status: 200, json: { result: { data } } });

function moneyParts(at) {
  const dayCents = [
    4210, -1620, 3105, 880, -2390, 5120, 1460, -730, 2240, 0, 3890, -1150, 960, 2780, -3310, 1870, 4420, -560, 1290, 3360, -2040, 770, 2650,
    1510, -1880, 3940, 610, 2280, -990, 4790,
  ];
  const cents = (c) => `${c < 0 ? '-' : ''}${Math.trunc(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, '0')}`;
  const pnlOverTime = (u) => {
    const input = JSON.parse(u.searchParams.get('input') ?? '{}');
    const from = Date.parse(input.from ?? at(30 * DAY));
    const offset = Number.isInteger(input.utcOffsetMinutes) ? input.utcOffsetMinutes : 0;
    const to = input.to ? Date.parse(input.to) : Date.parse(at(0));
    const days = to > from ? Math.max(1, Math.min(dayCents.length, Math.ceil((to - from) / DAY))) : dayCents.length;
    const byDay = Array.from({ length: days }, (_, i) => ({
      key: new Date(from + i * DAY + offset * 60_000).toISOString().slice(0, 10),
      usd: cents(dayCents[i % dayCents.length]),
    }));
    const total = byDay.reduce((sum, d, i) => sum + dayCents[i % dayCents.length], 0);
    return trpcOk({
      indicator: 'indicator_not_tax_advice',
      from: input.from ?? new Date(from).toISOString(),
      to: input.to ?? new Date(to).toISOString(),
      interval: '1d',
      includeTransfers: false,
      points: [],
      periodUsd: cents(total),
      feesUsd: '41.20',
      byAsset: [],
      byMarket: [],
      byDay,
      utcOffsetMinutes: offset,
      residuals: [],
    });
  };
  const sale = (txId, assetId, market, daysAgo, qty, proceeds, cost, realized) => ({
    kind: 'sale',
    counted: 'all',
    market,
    method: 'FIFO',
    methodSource: 'default',
    pickedLotId: null,
    assetId,
    txId,
    disposedAt: at(daysAgo * DAY),
    qty,
    unmatchedQty: '0',
    proceedsUsd: proceeds,
    costUsd: cost,
    realizedUsd: realized,
    matches: [],
  });
  return { pnlOverTime, sale };
}

function moneySeeds({ at, venueId }) {
  return {
    '/api/v1/venue/deposits': {
      status: 200,
      json: {
        venueId,
        asOf: at(0),
        value: [
          {
            depositRef: 'test-dep-2',
            txHash: hash(0xd2),
            asset: 'USDC',
            amount: '2000',
            status: 'credited',
            confirmations: 12,
            required: 12,
            reason: null,
            seenAt: at(2 * 3_600_000),
            explorerUrl: null,
          },
          {
            depositRef: 'test-dep-1',
            txHash: hash(0xd1),
            asset: 'USDC',
            amount: '25000',
            status: 'credited',
            confirmations: 12,
            required: 12,
            reason: null,
            seenAt: at(9 * DAY),
            explorerUrl: null,
          },
        ],
      },
    },
    '/api/v1/venue/withdrawals': {
      status: 200,
      json: {
        venueId,
        asOf: at(0),
        value: [
          {
            nonce: '7',
            asset: 'USDC',
            amount: '250',
            destination: '0x41d0aa00000000000000000000000000000c7e2c',
            status: 'done',
            fee: { known: true, value: '1' },
            networkFee: { known: false },
            txHash: hash(0xe7),
            requestedAt: at(4 * DAY),
            askedAt: at(4 * DAY),
          },
        ],
      },
    },
  };
}

export function seededTrpc({ now }) {
  const at = (msAgo) => new Date(now - msAgo).toISOString();
  const { pnlOverTime, sale } = moneyParts(at);
  return {
    '/api/tax/trpc/pnlOverTime': pnlOverTime,
    '/api/tax/trpc/lotBook': (u) => {
      const method = JSON.parse(u.searchParams.get('input') ?? '{}')?.method ?? 'FIFO';
      return trpcOk({
        method,
        preview: false,
        choices: { status: 'unwired', code: 'tax.basis_store_unwired' },
        indicator: 'indicator_not_tax_advice',
        assets: [],
        sales: [
          sale('test-sale-sol', 'SOL', 'SOL/USDC', 10, '12', '1178.40', '860.00', '318.40'),
          sale('test-sale-eth', 'ETH', 'ETH/USDC', 15, '0.5', '725.10', '872.00', '-146.90'),
        ],
        lots: [],
        realizedUsd: '171.50',
        includeTransfers: false,
        feesUsd: '12.40',
        termRule: { status: 'unset', code: 'tax.term_rule_unset' },
        residuals: [],
      });
    },
  };
}
