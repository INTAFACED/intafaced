/**
 * EXAMPLE ANSWERS, for a screen that is built before the service runs and for tests. Each one parses as the answer of its call. The people, the
 * wallets and the signatures are made up, and nothing in the product may show them.
 */
import type { Bill, Link, Lookup, Outcome, Overview, Payment, PaymentState, Person, Repeat, ToSign } from './schemas.js';

/** They are of this moment: what is to be signed says when it can be taken, and the app holds that against the clock. */
const T0 = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
const day = (n: number) => new Date(Date.parse(T0) + n * 86_400_000).toISOString();
/** A payment that is made now can be taken for this long. */
const HOUR = new Date(Date.parse(T0) + 3_600_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TOKEN = '0x0000000000000000000000000000000000005dc0';
const ME = '0x1111111111111111111111111111111111111111';
const NINA = '0x2222222222222222222222222222222222222222';
const person = (handle: string, more: Partial<Person> = {}): Person => ({ handle, handleThen: null, me: false, ...more });

export const me = person('sam', { me: true });
export const nina = person('nina');
export const kim = person('kim');
/** Paid as `lee`, and called `lee_2` today. Still the same person. */
export const lee = person('lee_2', { handleThen: 'lee' });

const transaction = (n: number) => ({ hash: `0x${String(n).padStart(64, '0')}`, url: null });
const isFinal = (state: PaymentState) => ['paid', 'stopped', 'missed', 'declined', 'withdrawn'].includes(state);
export const payment = (n: number, state: PaymentState, more: Partial<Payment> = {}): Payment => ({
  id: id(n),
  kind: 'send',
  state,
  final: isFinal(state),
  amount: '20',
  note: 'Pizza',
  from: me,
  to: nina,
  changed: null,
  waitsFor: null,
  reminders: null,
  bill: null,
  repeatId: null,
  payBefore: HOUR,
  transaction: state === 'arrived' || state === 'paid' ? transaction(n) : null,
  can: state === 'to_sign' ? ['sign'] : state === 'sending' || state === 'planned' ? ['stop'] : [],
  createdAt: T0,
  ...more,
});

export const lookups: Readonly<Record<'nobody' | 'first' | 'known' | 'noWallet' | 'renamed' | 'otherPerson', Lookup>> = {
  nobody: { found: false },
  first: { found: true, person: nina, canBePaid: true, paidBefore: false, changed: null },
  known: { found: true, person: kim, canBePaid: true, paidBefore: true, changed: null },
  noWallet: { found: true, person: nina, canBePaid: false, paidBefore: false, changed: null },
  renamed: {
    found: true,
    person: person('lee_2'),
    canBePaid: true,
    paidBefore: true,
    changed: { what: 'renamed', typed: 'lee', sawChange: 'renamed:lee:lee_2' },
  },
  otherPerson: {
    found: true,
    person: person('ari'),
    canBePaid: true,
    paidBefore: false,
    changed: { what: 'other_person', typed: 'ari', sawChange: 'other_person:ari:1' },
  },
};

/** Where Nina's money goes. */
export const paidTo = NINA;
export const toSign = (n: number): ToSign => ({
  id: id(n),
  typedData: {
    domain: { name: 'USDC', version: '2', chainId: 84532, verifyingContract: TOKEN },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: ME,
      to: NINA,
      value: '20000000',
      validAfter: '0',
      validBefore: String(Date.parse(HOUR) / 1000),
      nonce: `0x${'ab'.repeat(32)}`,
    },
  },
});

/** Every state a payment can be in. */
export const sends: readonly Payment[] = [
  payment(1, 'to_sign'),
  payment(2, 'sending'),
  payment(3, 'sending', { waitsFor: 'service' }),
  payment(4, 'arrived'),
  payment(5, 'paid', { to: lee }),
  payment(6, 'stopping'),
  payment(7, 'stopped'),
  payment(8, 'missed'),
  payment(9, 'unclear'),
];
const ask = { kind: 'ask', payBefore: day(7), note: 'Tickets', amount: '12.5' } as const;
/** What others ask of me. */
export const asksOfMe: readonly Payment[] = [payment(20, 'asked', { ...ask, from: me, to: kim, can: ['pay', 'decline'] })];
/** What I ask of others. */
export const asks: readonly Payment[] = [
  payment(21, 'asked', { ...ask, from: nina, to: me, reminders: { count: 1, nextAt: T0 }, can: ['remind', 'withdraw'] }),
  payment(22, 'asked', { ...ask, from: kim, to: me, reminders: { count: 3, nextAt: null }, can: ['withdraw'] }),
  payment(23, 'declined', { ...ask, from: kim, to: me, reminders: { count: 1, nextAt: null } }),
  payment(24, 'withdrawn', { ...ask, from: nina, to: me, reminders: { count: 0, nextAt: null } }),
  payment(25, 'paid', { ...ask, from: nina, to: me, reminders: { count: 0, nextAt: null } }),
];

const billRef = { id: id(30), title: 'Dinner' };
const share = { kind: 'share', to: me, note: '', bill: billRef, payBefore: day(7) } as const;
/** 100 among three: the unit that is left over goes to the first. */
export const bill: Bill = {
  ...billRef,
  total: '100',
  own: '33.33',
  collected: '33.34',
  collectedFinal: '0',
  shares: [
    payment(31, 'arrived', { ...share, from: nina, amount: '33.34', reminders: { count: 0, nextAt: null } }),
    payment(32, 'asked', {
      ...share,
      from: kim,
      amount: '33.33',
      reminders: { count: 1, nextAt: day(1) },
      can: ['remind', 'withdraw'],
    }),
  ],
  createdAt: T0,
};

const repeatOf = (n: number, state: Repeat['state'], states: readonly PaymentState[]): Repeat => ({
  id: id(n),
  state,
  final: state === 'stopped' || state === 'ended' || state === 'expired',
  from: me,
  to: nina,
  amount: '10',
  note: 'Piano lessons',
  every: 'week',
  times: states.length,
  payments: states.map((each, i) => ({
    time: i + 1,
    startsAt: day(7 * i),
    payment: payment(n + 1 + i, each, {
      kind: 'repeat',
      repeatId: id(n),
      amount: '10',
      note: 'Piano lessons',
      payBefore: day(7 * i + 3),
      can: [],
    }),
  })),
  can: state === 'to_sign' ? ['sign'] : state === 'active' ? ['stop'] : [],
  createdAt: T0,
});
export const repeats: readonly Repeat[] = [
  repeatOf(40, 'to_sign', ['to_sign', 'to_sign', 'to_sign']),
  repeatOf(50, 'active', ['paid', 'planned', 'planned']),
  // The first has arrived and isn't final, so it isn't over: `stopping`, and the screen says that it isn't certain yet.
  repeatOf(60, 'stopping', ['arrived', 'stopping', 'stopping']),
  repeatOf(70, 'stopped', ['paid', 'stopped', 'stopped']),
  repeatOf(80, 'ended', ['paid', 'missed', 'paid']),
];

const linkOf = (n: number, state: Link['state'], more: Partial<Link> = {}): Link => ({
  id: id(n),
  code: `example-link-code-${n}`,
  state,
  final: state === 'collected' || state === 'returned' || state === 'missed',
  goes: null,
  arrived: state === 'collected' || state === 'returned',
  amount: '20',
  note: 'For you',
  from: me,
  collectedBy: null,
  claimKey: '0x3333333333333333333333333333333333333333',
  waitsFor: null,
  openUntil: day(7),
  transaction: ['open', 'leaving', 'collected', 'returned'].includes(state) ? transaction(n) : null,
  can: state === 'to_sign' ? ['sign'] : state === 'open' ? ['take_back'] : [],
  createdAt: T0,
  ...more,
});
export const links: readonly Link[] = [
  linkOf(90, 'to_sign'),
  linkOf(91, 'sending'),
  linkOf(92, 'open'),
  linkOf(93, 'leaving', { goes: 'to_collector', collectedBy: kim }),
  linkOf(94, 'leaving', { goes: 'back' }),
  // Back in the wallet, while the network could still undo it.
  linkOf(98, 'leaving', { goes: 'back', arrived: true }),
  linkOf(95, 'collected', { collectedBy: kim, collectedAt: T0 }),
  linkOf(96, 'returned'),
];
/** As somebody else sees it who opened it. */
export const linkForMe: Link = linkOf(97, 'open', { from: nina, claimKey: null, can: ['collect'] });

/** Every answer to "what happened with this id?". */
export const outcomes: Record<
  'never_came' | 'unsigned' | 'refused' | 'on_its_way' | 'arrived' | 'paid' | 'stopped' | 'link_open',
  Outcome
> = {
  never_came: { id: id(90), what: null, answer: 'not_paid', final: false, code: null },
  unsigned: { id: id(1), what: 'payment', answer: 'not_paid', final: false, code: null },
  refused: {
    id: id(1),
    what: 'payment',
    answer: 'not_paid',
    final: false,
    code: null,
    refused: { code: 'personal_pay.over_day', words: 'That is more than can leave in 24 hours. Nothing was sent.' },
  },
  on_its_way: { id: id(2), what: 'payment', answer: 'not_certain_yet', final: false, code: null },
  arrived: { id: id(3), what: 'payment', answer: 'paid', final: false, code: null },
  paid: { id: id(4), what: 'payment', answer: 'paid', final: true, code: null },
  stopped: { id: id(5), what: 'payment', answer: 'not_paid', final: true, code: null },
  link_open: { id: id(6), what: 'link', answer: 'paid', final: false, code: 'TEST-code-of-a-link' },
};

export const overview: Overview = {
  standing: {
    coin: 'USDC',
    network: 'Base Sepolia',
    chainId: 84532,
    token: TOKEN,
    service: 'on',
    links: true,
    seesNetwork: true,
    asOf: T0,
    settlesIn: 320,
  },
  toAnswer: [...asksOfMe],
  sent: [...sends],
  received: [payment(10, 'paid', { from: kim, to: me, note: 'Thanks' })],
  asked: [...asks],
  bills: [bill],
  repeats: [...repeats],
  links: [...links],
  held: '60',
  // 100 in the wallet.
  free: '40',
  day: { limited: true, left: '940', limit: '1000', frees: [{ from: '2026-12-31T09:30:00.000Z', amount: '60' }] },
};
export const emptyOverview: Overview = {
  ...overview,
  toAnswer: [],
  sent: [],
  received: [],
  asked: [],
  bills: [],
  repeats: [],
  links: [],
  held: '0',
  free: '100',
  day: { limited: true, left: '1000', limit: '1000', frees: [] },
};
