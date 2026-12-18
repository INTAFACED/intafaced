const uuid = (kind, n) => `${kind.repeat(8)}-${kind.repeat(4)}-4${kind.repeat(3)}-8${kind.repeat(3)}-${String(n).padStart(12, '0')}`;
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const DAY = 24 * 60;

const METHODS = [
  ['bank_transfer_id', 'Bank transfer'],
  ['dana', 'DANA'],
  ['gopay', 'GoPay'],
  ['ovo', 'OVO'],
];
const PEOPLE = [
  ['rani_p', 127, 128, 240, '16240', '31', '307', 'bank_transfer_id'],
  ['made_w', 310, 311, 180, '16255', '62', '1230', 'bank_transfer_id'],
  ['budi_s', 62, 64, 540, '16262', '16', '122', 'gopay'],
  ['sari_k', 21, 22, 720, '16280', '7', '61', 'ovo'],
  ['wayan_a', 46, 47, 360, '16295', '13', '184', 'bank_transfer_id'],
  ['dewi_l', 90, 93, 480, '16310', '31', '613', 'dana'],
  ['komang_r', 38, 39, 300, '16190', '20', '250', 'bank_transfer_id'],
];
const person = (handle) => uuid('c', PEOPLE.findIndex(([name]) => name === handle) + 1);

const offers = () =>
  PEOPLE.map(([handle, completed, , , price, minAmount, maxAmount, method], index) => ({
    id: uuid('d', index + 1),
    makerId: person(handle),
    side: handle === 'komang_r' ? 'buy' : 'sell',
    asset: 'USDC',
    fiatCurrency: 'IDR',
    priceType: 'fixed',
    price,
    minAmount,
    maxAmount,
    remainingAmount: maxAmount,
    totalAmount: maxAmount,
    filledAmount: '0',
    tradesCompleted: completed,
    methods: [method],
    nonInstantMethods: [],
    acceptsNonInstant: true,
    releaseWindowSeconds: null,
    takerRequirements: null,
    autoReply: '',
    terms: 'TEST: your name matches your bank’s.',
    status: 'active',
    pauseReason: null,
    closeReason: null,
    visibility: 'public',
    statusSince: ago(3 * DAY),
    relistedFrom: null,
    createdAt: ago(3 * DAY),
  }));

export const offerPage = (input = {}) => {
  const asked = offers().filter(
    (offer) =>
      ['side', 'asset', 'fiatCurrency', 'makerId'].every((key) => !input[key] || offer[key] === input[key]) &&
      (!input.methodId || offer.methods.includes(input.methodId)),
  );
  return { offers: input.sort === 'price_desc' ? asked.reverse() : asked, nextCursor: null };
};
export const offer = ({ offerId }) => offers().find((one) => one.id === offerId) ?? { ...offers()[0], id: offerId };

const E18 = 10n ** 18n;
const scaled = (text) => {
  const [whole, part = ''] = text.split('.');
  return BigInt(whole) * E18 + BigInt(part.padEnd(18, '0'));
};
const decimal = (value) => `${value / E18}.${String(value % E18).padStart(18, '0')}`.replace(/\.?0+$/, '');
export const quote = ({ offerId, amount, fiatAmount }) => {
  const price = scaled(offer({ offerId }).price);
  const coins = amount ? scaled(amount) : (scaled(fiatAmount) * E18) / price;
  return {
    amount: decimal(coins),
    price: decimal(price),
    fiatAmount: fiatAmount ?? decimal((coins * price) / E18),
    feeBps: 0,
    fee: '0',
    netAmount: decimal(coins),
    reservationExpiresAt: new Date(Date.now() + 45_000).toISOString(),
  };
};

const YOU = ['test_friend', 2, 3, 300];
export const reputation = ({ userId }) => {
  const [handle, completed, tradesTotal, avgReleaseSecs] = PEOPLE.find(([name]) => person(name) === userId) ?? YOU;
  const share = ((completed / tradesTotal) * 100).toFixed(2);
  return {
    tradesTotal,
    completed,
    cancelled: tradesTotal - completed,
    disputed: 0,
    disputesLost: 0,
    completionRate: completed / tradesTotal,
    avgReleaseSecs,
    badges: [],
    handle,
    memberSince: ago(300 * DAY),
    profile: { status: 'found', code: 'p2p.public_profile_found' },
    trades30d: 12,
    completionRate30d: '100.00',
    completionRateTotal: share,
    completionDefinition: {
      numerator: 'TEST: orders completed',
      denominator: 'TEST: orders taken',
      window30d: 'TEST: the last 30 days',
      noHistory: 'TEST: no orders yet',
    },
    avgPaySecs: 300,
    rating: { good: completed, bad: 0 },
    verification: { level: 'basic' },
    merchant: false,
  };
};

export const methods = () =>
  METHODS.map(([methodId, label]) => ({
    methodId,
    country: 'ID',
    label,
    fields: [],
    enabled: true,
    settlement: { instant: true },
    kind: 'transfer',
    noteRules: null,
    cashRules: null,
  }));

export const contractEscrow = () => ({
  available: true,
  blocker: null,
  reason: null,
  network: { chainId: 84532, label: 'Base Sepolia', escrow: `0x${'e5'.repeat(20)}`, judge: `0x${'d4'.repeat(20)}` },
  token: { address: `0x${'a1'.repeat(20)}`, decimals: 6 },
  mainnet: { available: false, blocker: 'audit.external' },
  audited: false,
  ledgerEscrow: { available: false, blocker: 'p2p.ledger_escrow_off' },
});

export const eligibility = () => ({
  checks: [
    { id: 'verification', state: 'met', reason: 'tier.basic', fix: null },
    { id: 'contact', state: 'met', reason: 'contact.email_confirmed', fix: null },
    { id: 'jurisdiction', state: 'met', reason: 'jurisdiction.allowed', fix: null },
    { id: 'deposit', state: 'met', reason: 'deposit.none_for_takers', fix: null },
  ],
  canTake: true,
});

export const fiat = () => [
  { code: 'IDR', name: 'Indonesian rupiah', symbol: 'Rp', minorUnits: 2 },
  { code: 'NGN', name: 'Nigerian naira', symbol: '₦', minorUnits: 2 },
];

const trade = (owner, n, { handle, buying = true, amount, price, fiatAmount, method, minutes, status, tab, displayStatus }) => ({
  id: `${ORDER_IDS[n - 1]}${uuid('f', n).slice(8)}`,
  offerId: uuid('d', n),
  sharedFrom: false,
  releaseWindowSeconds: null,
  sellerId: buying ? person(handle) : owner,
  buyerId: buying ? owner : person(handle),
  asset: 'USDC',
  amount,
  fiatCurrency: 'IDR',
  fiatAmount,
  price,
  method,
  status,
  resolution: tab === 'completed' ? 'released' : tab === 'cancelled' ? 'refunded' : null,
  deadlineAt: tab === 'in_progress' ? new Date(Date.now() + 760_000).toISOString() : null,
  createdAt: ago(minutes),
  escrowedAt: ago(minutes - 1),
  resolvedAt: tab === 'in_progress' ? null : ago(minutes - 10),
  settledAt: tab === 'in_progress' ? null : ago(minutes - 10),
  escrowKind: 'contract',
  contract: {
    chainId: 84532,
    token: `0x${'a1'.repeat(20)}`,
    units: String(Math.round(Number(amount) * 1_000_000)),
    buyerWallet: `0x${'b2'.repeat(20)}`,
    paymentWindowSeconds: 900,
    escrow: `0x${'e5'.repeat(20)}`,
    judge: `0x${'d4'.repeat(20)}`,
    dealId: `0x5e9a${'0'.repeat(56)}41c${n}`,
    sellerWallet: `0x${'b3'.repeat(20)}`,
  },
  tab,
  displayStatus,
});
const ORDER_IDS = ['7c41e9a2', '3f08b6d5', 'a95d27c1', '1be6f430'];
const orders = (owner) => [
  trade(owner, 1, {
    handle: 'rani_p',
    amount: '61.57',
    price: '16240',
    fiatAmount: '999896.8',
    method: 'bank_transfer_id',
    minutes: 6,
    status: 'fiat_sent',
    tab: 'in_progress',
    displayStatus: 'waiting_for_seller_to_release',
  }),
  trade(owner, 2, {
    handle: 'made_w',
    amount: '30.79',
    price: '16255',
    fiatAmount: '500491.45',
    method: 'bank_transfer_id',
    minutes: 9 * DAY,
    status: 'released',
    tab: 'completed',
    displayStatus: 'completed',
  }),
  trade(owner, 3, {
    handle: 'budi_s',
    buying: false,
    amount: '50',
    price: '16262',
    fiatAmount: '813100',
    method: 'gopay',
    minutes: 13 * DAY,
    status: 'released',
    tab: 'completed',
    displayStatus: 'completed',
  }),
  trade(owner, 4, {
    handle: 'sari_k',
    amount: '20',
    price: '16280',
    fiatAmount: '325600',
    method: 'ovo',
    minutes: 16 * DAY,
    status: 'cancelled',
    tab: 'cancelled',
    displayStatus: 'cancelled_by_timeout',
  }),
];
export const orderPage = (owner, { tab } = {}) => ({
  trades: orders(owner).filter((order) => !tab || order.tab === tab),
  nextCursor: null,
  counts: { in_progress: 1, in_dispute: 0, completed: 2, cancelled: 1 },
});

export const exported = (owner) => {
  const done = orders(owner).filter((order) => order.tab !== 'in_progress');
  const lines = done.map((order) => [order.id, order.createdAt, order.amount, order.asset, order.fiatAmount, order.fiatCurrency].join(','));
  return {
    csv: ['order,created,amount,asset,fiat amount,fiat', ...lines].join('\n'),
    rows: done.length,
    format: 'csv',
    totals: [{ asset: 'USDC', fiatCurrency: 'IDR', amount: '80.79', fiatAmount: '1313591.45' }],
  };
};
export const apiAccess = () => ({
  eligible: false,
  credential: 'session',
  merchantStatus: null,
  keyPlane: 'identity',
  rateLimitPlane: 'edge',
  disputeResolution: 'interactive_human_only',
});
