const USER = '00000000-0000-4000-8000-000000000001';
export const BTC_MARKET = '0f7bf12e-3e49-4ad6-920f-25dc5c39e860';
const ETH_MARKET = '5a0c9b1e-7d44-4c0b-9d1f-2f6a3c1b8e77';

export const markets = [
  { id: BTC_MARKET, symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, paper: false },
  { id: ETH_MARKET, symbol: 'ETH/USDT', base: 'ETH', quote: 'USDT', spot: true, paper: false },
];

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

export const fill = (n, minutes, readAt = null) => ({
  id: uuid(100 + n),
  userId: USER,
  kind: 'trade.fill',
  titleKey: 'notify.trade.fill.title',
  bodyKey: 'notify.trade.fill.body',
  title: 'Order filled',
  body: `buy 0.00015 on ${BTC_MARKET} at 64733.35.`,
  params: { qty: '0.00015', side: 'buy', price: '64733.35', fillId: uuid(300 + n), orderId: uuid(200 + n), marketId: BTC_MARKET },
  href: `/trade/orders/${uuid(200 + n)}`,
  severity: 'info',
  readAt,
  sourceSubject: 'intafaced.trade.fill.settled',
  sourceIdempotencyKey: uuid(300 + n),
  createdAt: ago(minutes),
});

export const cancelled = (n, minutes, readAt = null) => ({
  id: uuid(400 + n),
  userId: USER,
  kind: 'trade.order.terminal',
  titleKey: 'notify.trade.order.terminal.title',
  bodyKey: 'notify.trade.order.terminal.body',
  title: 'Order cancelled',
  body: `buy 0.00017 on ${BTC_MARKET} is cancelled.`,
  params: {
    ts: ago(minutes),
    qty: '0.00017',
    side: 'buy',
    type: 'limit',
    price: '30000',
    status: 'cancelled',
    orderId: uuid(500 + n),
    marketId: BTC_MARKET,
    filledQty: '0',
    clientOrderId: `desk:${uuid(600 + n)}`,
  },
  href: `/trade/orders/${uuid(500 + n)}`,
  severity: 'info',
  readAt,
  sourceSubject: 'intafaced.trade.order.updated',
  sourceIdempotencyKey: `${uuid(500 + n)}:cancelled`,
  createdAt: ago(minutes),
});

const verified = (minutes, readAt = null) => ({
  id: uuid(700),
  userId: USER,
  kind: 'identity.kyc.approved',
  titleKey: 'notify.identity.kyc.approved.title',
  bodyKey: 'notify.identity.kyc.approved.body',
  title: 'Verification approved',
  body: 'Your verification was approved.',
  params: { tier: 'basic', jurisdiction: 'XX' },
  href: '/settings/verification',
  severity: 'action',
  readAt,
  sourceSubject: 'intafaced.identity.kyc.approved',
  sourceIdempotencyKey: `${USER}:basic`,
  createdAt: ago(minutes),
});

export function inbox() {
  return [
    fill(1, 2),
    cancelled(1, 18),
    fill(2, 95),
    verified(60 * 30, ago(60 * 29)),
    ...Array.from({ length: 8 }, (_, i) => (i % 2 ? cancelled(10 + i, 60 * 40 + i * 30, ago(1)) : fill(10 + i, 60 * 40 + i * 30, ago(1)))),
  ];
}

export const channelsOff = [
  { channel: 'inapp', configured: true, available: true, reason: null, requires: [], socket: null },
  { channel: 'email', configured: false, available: false, reason: 'channel.not_configured', requires: [], socket: 'socket.notify-email' },
  { channel: 'push', configured: false, available: false, reason: 'channel.not_configured', requires: [], socket: 'socket.notify-push' },
  { channel: 'sms', configured: false, available: false, reason: 'channel.not_configured', requires: [], socket: 'socket.notify-sms' },
];
export const channelsEmail = channelsOff.map((row) =>
  row.channel === 'email' ? { ...row, configured: true, available: true, reason: null } : row,
);

export const channelsEmailSms = channelsEmail.map((row) =>
  row.channel === 'sms' ? { ...row, configured: true, available: true, reason: null } : row,
);

export const inboxPolicy = {
  pageSize: 20,
  pageSizeUnsetCode: null,
  unreadCap: 99,
  unreadCapUnsetCode: null,
  retentionDays: null,
  retention: 'keeps_every_row',
  inventsLimits: false,
};

export const mutePrefs = [
  { channel: 'email', muted: false },
  { channel: 'push', muted: false },
  { channel: 'sms', muted: false },
];

export const targetsEmail = () => [
  { channel: 'email', address: 'test-friend@local.test', locale: 'en', verifiedAt: new Date(Date.now() - 86_400_000).toISOString() },
];

const ON = {
  security: [1, 1, 0, 0],
  orders: [1, 0, 0, 0],
  price_alerts: [1, 0, 0, null],
  promotions: [1, 0, 0, null],
  news: [1, 1, 0, null],
  status: [1, 1, 0, null],
};
export const categoryPrefsEmail = () =>
  Object.entries(ON).flatMap(([category, cells]) =>
    ['in_app', 'email', 'push', 'sms'].flatMap((channel, i) =>
      cells[i] === null
        ? []
        : [
            {
              category,
              channel,
              enabled: cells[i] === 1,
              locked: category === 'security' && channel === 'in_app',
              configured: channel !== 'push',
              notConnected: null,
            },
          ],
    ),
  );

export const deliveriesEmail = () => [
  {
    channel: 'inapp',
    status: 'accepted',
    attempts: 1,
    attemptedAt: null,
    acceptedAt: new Date(Date.now() - 120_000).toISOString(),
    refusalCode: null,
  },
  {
    channel: 'email',
    status: 'accepted',
    attempts: 1,
    attemptedAt: new Date(Date.now() - 119_000).toISOString(),
    acceptedAt: new Date(Date.now() - 118_000).toISOString(),
    refusalCode: null,
  },
];
