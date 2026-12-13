import { keccak256, toHex } from 'viem';

export const demoWalletKey = () => keccak256(toHex('intafaced TEST demo wallet'));

export const DEMO_GAS_ETH = 0.42;

export const DEMO_DEPOSIT_ROUTE = {
  chainId: 421614,
  token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
  tokenDecimals: 6,
  address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
  asset: 'USDC-PERP',
  minimum: '5',
  confirmations: null,
  network: 'Arbitrum Sepolia',
  warning: null,
  arrivalSeconds: 60,
};

const partnerSpace = (asOf) => ({
  id: '11111111-1111-4111-8111-111111111111',
  assetId: 'EUR',
  kind: 'primary',
  name: 'Main',
  goalTarget: null,
  lockedUntil: null,
  unlocksAt: null,
  unlockRequestedAt: null,
  billsPot: null,
  balance: '10',
  ledgerAccount: null,
  heldAt: {
    label: 'TEST partner',
    asOf,
    figure: { state: 'known', source: 'TEST partner', amount: '10', asOf, staleAfterMs: 86_400_000, reason: null },
  },
});

const payYourself = (asOf) => ({
  payIn: { unset: 'The TEST partner has no pay-in address.' },
  partnerFee: null,
  realised: { since: asOf, asOf, amount: '84.12', owner: null },
  moves: [],
  credits: [],
  rule: null,
});

const venueThatTakesDeposits = (recorded) => ({
  ...recorded,
  json: { ...recorded?.json, cancelsPerAction: 20, deposit: DEMO_DEPOSIT_ROUTE },
});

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
    const mark = p.symbol === 'ETH-PERP' ? eth : btc;
    const pnl = mul(p.side === 'long' ? mark - p.entry : p.entry - mark, p.size);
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
  const conversion = (id, side, paid, received, minsAgo) => {
    const [from, to] = side === 'buy' ? ['USDC', 'PURR'] : ['PURR', 'USDC'];
    return {
      actionKey: `convert:test:${id}`,
      kind: 'instant',
      quoteId: `test-${id}`,
      market: 'PURR-USDC',
      side,
      from,
      to,
      venueClientOrderId: `0x${String(id).padStart(32, '0')}`,
      limitPrice: side === 'buy' ? '4.6' : '4.5',
      state: 'filled',
      paid: { asset: from, amount: paid },
      received: { asset: to, amount: received },
      venueFee: { asset: to, amount: side === 'buy' ? '0.14' : '0.1904' },
      builderFee: side === 'buy' ? null : { asset: to, amount: '0.0136' },
      fills: 1,
      filledAt: at(minsAgo * 60_000),
      acceptedAt: at(minsAgo * 60_000),
    };
  };
  const conversions = [conversion(930002, 'buy', '915.9', '199.86', 60 * 22), conversion(930001, 'sell', '60', '271.848', 60 * 24 * 6)];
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
    '/api/v1/venue/withdrawal-terms': asOf({
      asset: 'USDC-PERP',
      fee: { known: false },
      networkFee: { known: true, value: '1' },
      arrivalSeconds: 300,
    }),
    '/api/bank/trpc/spaces.list': { status: 200, json: { result: { data: [partnerSpace(at(0))] } } },
    '/api/bank/trpc/payYourself.summary': { status: 200, json: { result: { data: payYourself(at(0)) } } },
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
    '/api/v1/venue/best-prices': (u) => {
      const recorded = calls[`GET /api/v1/venue/best-prices?symbol=${u.searchParams.get('symbol')}`];
      return recorded?.json ? { ...recorded, json: { ...recorded.json, slippageCapBps: { known: true, value: '50' } } } : recorded;
    },
    '/api/v1/venue/status': venueThatTakesDeposits(calls['GET /api/v1/venue/status']),
    '/api/v1/venue/convert/history': { status: 200, json: { conversions, asOf: at(0) } },
    '/api/v1/venue/session': (u) => ({
      status: 200,
      json: { venueId, owner: (u.searchParams.get('owner') ?? '').toLowerCase(), current: null, asOf: at(0) },
    }),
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

export function seededTrpc({ now }) {
  const at = (msAgo) => new Date(now - msAgo).toISOString();
  const { pnlOverTime, sale } = moneyParts(at);
  return {
    '/api/tax/trpc/pnlOverTime': pnlOverTime,
    '/api/bank/trpc/spaces.list': trpcOk([
      {
        id: 'test-partner-main',
        assetId: 'USDT',
        kind: 'primary',
        name: 'Main',
        goalTarget: null,
        lockedUntil: null,
        unlocksAt: null,
        unlockRequestedAt: null,
        billsPot: null,
        balance: '750',
        ledgerAccount: null,
        heldAt: {
          label: 'TEST partner',
          asOf: at(0),
          figure: { state: 'known', source: 'TEST partner', amount: '750', asOf: at(0), staleAfterMs: 600_000, reason: null },
        },
      },
    ]),
    '/api/bank/trpc/cards.list': trpcOk([
      {
        id: 'test-card-4821',
        assetId: 'USDT',
        settlementAssetId: 'USDT',
        issuer: 'TEST partner',
        simulated: true,
        panTail: '4821',
        status: 'active',
        cashbackBps: 0,
        perAuthorizationLimit: '500',
        dailyLimit: null,
        monthlyLimit: null,
        cashLimit: null,
        online: true,
        contactless: true,
        atm: false,
        abroad: false,
        cardType: 'virtual',
        shippingAddress: null,
        usesAllowed: null,
        designId: null,
        deliverySpeed: null,
        replacesCardId: null,
        replacedByCardId: null,
      },
    ]),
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
