import { readOf } from '@/lib/desk-read';
import type { Column, DeskSpec, DeskSection, OpsDeskId, ReadSpec, Unavailable } from './types';
import {
  BANK_OPS_CUSTOMER_BALANCES,
  BANK_OPS_CUSTOMER_BALANCE_ENTRIES,
  BANK_OPS_SHOP_ALARMS,
  BANK_OPS_SHOP_DAYS,
  BANK_OPS_SHOP_MONEY,
  BANK_OPS_SHOP_RAIL,
  BANK_OPS_TRANSFER_DETAIL,
} from '@intafaced/contracts/bank-ops-procedures';
import { BANK_HEALTH } from '@intafaced/contracts/bank-health-procedures';
import { BANK_EARN_POOLS } from '@intafaced/contracts/bank-earn-procedures';

const FORBID_BANK = 'svc-bank did not accept your founder session for this read (it needs bank:read).';
export const FORBID_BANK_OPS = 'svc-bank did not accept your founder session for this read (it needs the operator permission admin:read).';

const col = (key: string, label: string, kind: Column['kind'], extra: Partial<Column> = {}): Column => ({ key, label, kind, ...extra });
const text = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'text', extra);
const int = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'int', extra);
const bool = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'bool', extra);
const time = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'time', extra);
const bps = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'bps', extra);
const amount = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'amount', extra);

const un = (id: string, label: string, reason: string, need: number | null): Unavailable => ({ id, label, reason, need });

const bankHealth: ReadSpec = {
  id: 'bank.health',
  title: 'Service health',
  note: 'Whether svc-bank answers. Process liveness only; it says nothing about the rails behind it.',
  ...readOf(BANK_HEALTH),
  shape: 'record',
  columns: [bool('ok', 'Answering'), text('service', 'Service')],
  emptyText: '',
  forbiddenText: FORBID_BANK,
};

export const SHOP_SECTION = 'shops';
export const SHOP_ALARMS: ReadSpec = {
  id: 'bank.shop-alarms',
  title: 'Alarms',
  note: 'What still holds comes first. Without an end it is still so. Most end by themselves. A partner that wasn’t paid, or a shop that was paid twice, ends when somebody here opens it and says that it is settled. So does a refund that the partner says nothing about: look in its statement first.',
  ...readOf(BANK_OPS_SHOP_ALARMS),
  shape: 'list',
  idKey: 'id',
  page: 50,
  rowAction: 'bank.shop_alarm.settle',
  cards: true,
  columns: [
    text('says', 'What happened'),
    text('payment', 'Payment id', { nullable: true, under: 'says' }),
    text('todo', 'What to do', { nullable: true }),
    time('at', 'Since'),
    time('endedAt', 'Over since', { nullable: true }),
    text('settledWhy', 'Settled because', { nullable: true }),
    text('settledByName', 'Settled by', { nullable: true, detail: true }),
    text('settledBy', 'Settled by (account id)', { nullable: true, under: 'settledByName' }),
    text('againWhy', 'Not settled after all, because', { nullable: true, detail: true }),
    text('againByName', 'Taken back by', { nullable: true, detail: true }),
    text('againBy', 'Taken back by (account id)', { nullable: true, under: 'againByName' }),
    text('ends', 'Who ends it', {
      unseen: true,
      words: { settle: 'Somebody here', answer: 'Somebody here', open: 'Settled by somebody here', none: 'Itself' },
    }),
  ],
  emptyText: 'No alarm about paying shops has been raised.',
  forbiddenText: FORBID_BANK_OPS,
};

const bankSections: readonly DeskSection[] = [
  {
    id: 'service',
    title: 'Service',
    intro: 'Is the neo-bank service up.',
    reads: [bankHealth],
    unavailable: [],
    disabledActions: [],
    links: [
      {
        href: '/tools',
        label: 'Bank ops jobs (Operator tools)',
        why: 'Run due transfers, accrue interest, risk sweep, resume or abandon pending loans, reconcile the loan reserve. They run as treasury jobs and already have their own forms.',
      },
    ],
  },
  {
    id: SHOP_SECTION,
    title: 'Paying shops',
    intro: 'The rupiah that lie ready at the partner that pays shops, and everything about it that needs a look.',
    reads: [
      {
        id: 'bank.shop-rail',
        title: 'Rupiah for shops',
        note: 'What the partner last said, at most half a minute old while it answers. Ready is what no payment under way has set aside. A payment that needs more is refused before any dollars move.',
        ...readOf(BANK_OPS_SHOP_RAIL),
        shape: 'record',
        columns: [
          amount('balance', 'Rupiah there', { nullable: true }),
          amount('free', 'Rupiah ready', { nullable: true }),
          bool('low', 'Running low', { nullable: true }),
          time('readAt', 'Said at', { nullable: true }),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK_OPS,
      },
      SHOP_ALARMS,
      {
        id: 'bank.shop-days',
        title: 'Days beside the partner’s statement',
        note: 'Every line is matched by its number: the dollars, our book, the partner’s statement and its rupiah. A day in Jakarta begins at 01:00 in Bali. It stays open while a single rupiah is unexplained, and the alarms name which. Waiting is a reversal that our book takes over within a few minutes.',
        ...readOf(BANK_OPS_SHOP_DAYS),
        shape: 'list',
        idKey: 'day',
        page: 31,
        columns: [
          text('day', 'Day'),
          text('state', 'State'),
          amount('unexplained', 'Rupiah unexplained'),
          amount('waiting', 'Rupiah waiting'),
          int('payments', 'Payments'),
          amount('paid', 'Rupiah paid'),
          amount('refunded', 'Rupiah given back'),
          amount('reversed', 'Rupiah reversed'),
          amount('balance', 'Rupiah left'),
          time('checkedAt', 'Checked', { detail: true }),
          time('closedAt', 'Closed', { nullable: true, detail: true }),
        ],
        emptyText: 'The partner has sent no statement yet.',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.shop-money',
        title: 'Who has what of each payment',
        note: 'What went back is below zero. Our dollars lie at the bank that holds Spending, and our rupiah, half of what a shop gives for a new guest, at the partner that pays shops. Each part of ours stands in the ledger under the same number. A payment that doesn’t add up raises an alarm and keeps its day open.',
        ...readOf(BANK_OPS_SHOP_MONEY),
        shape: 'list',
        idKey: 'id',
        page: 50,
        columns: [
          time('at', 'When'),
          text('what', 'What'),
          amount('guest', 'Guest paid, USD'),
          amount('shop', 'Shop got, IDR'),
          amount('partner', 'Partner’s price, USD'),
          amount('ours', 'Ours, USD'),
          amount('oursRupiah', 'Ours, IDR'),
          time('bookedAt', 'In the ledger', { nullable: true }),
          amount('asked', 'Shop still has to give back, USD', { detail: true }),
          text('payment', 'Payment', { detail: true }),
        ],
        emptyText: 'Nobody has paid at a shop yet.',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [],
    disabledActions: [],
    links: [],
  },
  {
    id: 'pools',
    title: 'Earn pools',
    intro: 'The pool catalogue: rate and minimum for each pool. This is the product on offer, not the money held in it.',
    reads: [
      {
        id: 'bank.pools',
        title: 'Earn pools offered',
        note: 'The rate and minimum deposit of each pool, as svc-bank publishes them. APR is the pool rate; no balances are read.',
        ...readOf(BANK_EARN_POOLS),
        input: { limit: 200 },
        shape: 'list',
        idKey: 'id',
        page: 200,
        columns: [
          text('name', 'Pool'),
          text('assetId', 'Asset'),
          text('kind', 'Kind'),
          bps('aprBps', 'APR'),
          int('termDays', 'Term (days)', { nullable: true }),
          amount('minDeposit', 'Minimum deposit'),
          text('id', 'Pool id', { detail: true }),
        ],
        emptyText: 'svc-bank lists no earn pools. That means none are configured, not that Earn is healthy.',
        forbiddenText: FORBID_BANK,
      },
    ],
    unavailable: [],
    disabledActions: [],
    links: [],
  },
  {
    id: 'cards',
    title: 'Cards',
    intro: 'Freeze one card or lift its freeze. A second founder must approve.',
    reads: [],
    unavailable: [],
    disabledActions: [],
    sectionAction: 'bank.card.status',
    links: [],
  },
  {
    id: 'customer-balances',
    title: 'Customer balances',
    intro:
      'One customer’s balance per coin and the entries behind it, for the finance-treasury desk. The balances need the operator read permission (admin:read) or the treasury permission; the entries behind them need the treasury permission. A session without them is refused in words.',
    reads: [],
    unavailable: [],
    disabledActions: [],
    sectionAction: 'bank.customer.balances',
    links: [],
  },
  {
    id: 'freezes',
    title: 'Freezes',
    intro: 'Stopping a person or a business from using the bank.',
    reads: [],
    unavailable: [
      un(
        'bank.frozen-list',
        'List of frozen or restricted accounts',
        'Identity records every restriction in its control history, but has no read that lists the restricted accounts. You can inspect one account by id.',
        18,
      ),
    ],
    disabledActions: [],
    links: [
      {
        href: '/accounts',
        label: 'Account controls',
        why: 'Inspect one account, read its control history, restrict or restore it with a reason.',
      },
      { href: '/ledger', label: 'Ledger freeze', why: 'Stops all value movement platform-wide (two founders).' },
    ],
  },
];

const FORBID_PAY_COMPLIANCE =
  'svc-bank did not accept your founder session for this read (it needs the operator permission admin:compliance on an interactive sign-in; admin:read alone is refused).';

const TRANSFER_REFUSALS: Readonly<Record<string, string>> = {
  'bank.ops_transfer_not_found':
    'svc-bank has no transfer with this id. It gives the same answer for an id that is not in its format, so this does not say which.',
};

export const PAY_TRANSFER_DETAIL: ReadSpec = {
  id: 'pay.transfer-detail',
  title: 'Transfer record',
  note: 'One standing-order execution or one one-off send. A dash means svc-bank holds no value for that field for this kind of transfer: a one-off send has no schedule, occurrence, rejection code or settle time, and an unsettled transfer has no settle time or ledger transaction.',
  plainName: 'the transfer record',
  ...readOf(BANK_OPS_TRANSFER_DETAIL),
  shape: 'record',
  columns: [
    text('kind', 'Kind'),
    text('status', 'Status'),
    amount('amount', 'Amount'),
    text('assetId', 'Asset'),
    time('attemptedAt', 'Attempted (created, for a one-off send)'),
    time('settledAt', 'Settled', { nullable: true }),
    text('reason', 'Why it was rejected', { nullable: true }),
    text('rejectionCode', 'Rejection code (in words)', { nullable: true }),
    text('senderUserId', 'Sender (account id)'),
    text('receiverUserId', 'Receiver (account id)'),
    text('ledgerTxId', 'Ledger transaction', { nullable: true }),
    text('scheduleId', 'Standing order (schedule id)', { nullable: true }),
    int('occurrence', 'Occurrence number', { nullable: true }),
    text('id', 'Transfer id'),
  ],
  emptyText: '',
  forbiddenText: FORBID_PAY_COMPLIANCE,
  refusals: TRANSFER_REFUSALS,
};

const FORBID_BANK_TREASURY =
  'svc-bank did not accept your founder session for this read (it needs the treasury permission admin:treasury, with a verified second factor).';

const CUSTOMER_BALANCE_REFUSALS: Readonly<Record<string, string>> = {
  'bank.ops_audit_unavailable':
    'svc-bank could not record that you asked, so it read nothing. It writes that record before it reads any figure, and refuses when it cannot.',
  'portfolio.entries_do_not_sum':
    'svc-bank read the customer’s entries and they do not add up to the balance it holds now. It refuses to show entries that disagree with the balance. Asking again can pass if a posting was landing at the same moment.',
  'bank.activity_lookup_bounded':
    'This customer’s history for this coin is longer than svc-bank will add up in one read, so it shows no entries rather than a partial list.',
};

export const BANK_CUSTOMER_BALANCES: ReadSpec = {
  id: 'bank.customer-balances',
  title: 'Customer balances',
  note: 'The customer’s balance per coin as the ledger holds it: the total, what is available, and what is locked by each kind of lock. Nothing here is summed or converted by this console.',
  plainName: 'the customer’s balances',
  ...readOf(BANK_OPS_CUSTOMER_BALANCES),
  shape: 'list',
  rowsKey: 'assets',
  idKey: 'assetId',
  columns: [
    text('assetId', 'Coin'),
    amount('total', 'Total'),
    amount('available', 'Available'),
    amount('hold', 'On hold'),
    amount('escrow', 'In escrow'),
    amount('stake', 'Staked'),
    amount('collateral', 'Collateral'),
  ],
  emptyText: 'The ledger holds no balance for this customer. That means no coin has ever been posted to them, not that the id is right.',
  forbiddenText:
    'svc-bank did not accept your founder session for this read (it needs the operator permission admin:read or the treasury permission admin:treasury).',
  refusals: CUSTOMER_BALANCE_REFUSALS,
};

export const BANK_CUSTOMER_ENTRIES: ReadSpec = {
  id: 'bank.customer-entries',
  title: 'Entries behind the balance',
  note: 'Every posting that makes up the available balance of one coin, newest first. A debit counts as plus and a credit as minus, the way the ledger signs them.',
  plainName: 'the customer’s entries',
  ...readOf(BANK_OPS_CUSTOMER_BALANCE_ENTRIES),
  shape: 'list',
  rowsKey: 'entries',
  anonymousRows: true,
  cursorKey: 'nextCursor',
  columns: [
    time('postedAt', 'Posted'),
    text('direction', 'Debit or credit'),
    amount('amount', 'Amount'),
    text('reason', 'Reason'),
    text('txId', 'Ledger transaction'),
    text('accountId', 'Account', { detail: true }),
    text('entryId', 'Entry id', { nullable: true, detail: true }),
  ],
  emptyText: 'The ledger holds no entry behind this coin for this customer.',
  forbiddenText: FORBID_BANK_TREASURY,
  refusals: CUSTOMER_BALANCE_REFUSALS,
};

export const BANK_CUSTOMER_ENTRIES_CHECK: ReadSpec = {
  id: 'bank.customer-entries-check',
  title: 'Do the entries add up to the balance',
  note: 'svc-bank adds the entries it holds and compares the sum with the balance it holds now. It only answers when the two agree.',
  plainName: 'the entries check',
  ...readOf(BANK_OPS_CUSTOMER_BALANCE_ENTRIES),
  shape: 'record',
  columns: [
    bool('sumCheck.ok', 'Entries add up to the balance', { mustBe: true }),
    amount('sumCheck.entriesSum', 'Sum of all entries'),
    amount('sumCheck.balance', 'Balance now'),
    int('sumCheck.entryCount', 'Entries counted'),
  ],
  emptyText: '',
  forbiddenText: FORBID_BANK_TREASURY,
  refusals: CUSTOMER_BALANCE_REFUSALS,
};

export const DESKS: Readonly<Record<OpsDeskId, DeskSpec>> = {
  bank: {
    id: 'bank',
    module: 'bank-ops',
    endpoint: '/api/bank-ops',
    title: 'Bank operations',
    intro:
      'The earn pools and one customer’s balances, as svc-bank reports them. A card freeze needs a second founder; a shop alarm that is sorted out one person settles alone.',
    sections: bankSections,
    commonSet: 'bank',
  },
};

export function allReads(desk: DeskSpec): ReadSpec[] {
  return desk.sections.flatMap((s) => [...s.reads]);
}

const FILTER_VALUE = /^[A-Za-z0-9:_-]{1,120}$/;

export function narrowDesk(desk: DeskSpec, params: Readonly<Record<string, string | string[] | undefined>>): DeskSpec {
  const filter: Record<string, string> = {};
  const sections = desk.sections.map((section) => ({
    ...section,
    reads: section.reads.map((spec) => {
      const key = Object.keys(spec.filters ?? {}).find((k) => typeof params[k] === 'string' && FILTER_VALUE.test(params[k]));
      if (key === undefined) return spec;
      const value = params[key] as string;
      const f = spec.filters![key]!;
      filter[key] = value;
      return { ...spec, input: { ...spec.input, [key]: value }, emptyText: f.emptyText, narrowed: { key, value, label: f.label } };
    }),
  }));
  return Object.keys(filter).length === 0 ? desk : { ...desk, sections, filter };
}

export function readSpecFor(deskId: OpsDeskId, readId: string): ReadSpec | undefined {
  return allReads(DESKS[deskId]).find((r) => r.id === readId);
}
