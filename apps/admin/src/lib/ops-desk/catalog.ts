import { P2P_FIAT_LIST, P2P_HEALTH } from '@intafaced/contracts/p2p-procedures';
import { readOf } from '@/lib/desk-read';
import type { Column, DeskSpec, DeskSection, OpsDeskId, ReadSpec, Unavailable } from './types';
import {
  P2P_OPS_OFFERS,
  P2P_OPS_TRADES,
  P2P_OPS_LATE_SETTLEMENTS,
  P2P_OPS_COUNTS,
  P2P_OPS_DISPUTE_RATE24H,
} from '@intafaced/contracts/p2p-ops-procedures';
import { P2P_DISPUTES_BACKLOG, P2P_DISPUTES_LIST } from '@intafaced/contracts/p2p-disputes-procedures';
import { BANK_OPS_CUSTOMER_BALANCES, BANK_OPS_CUSTOMER_BALANCE_ENTRIES } from '@intafaced/contracts/bank-ops-procedures';
import { BANK_OPS_TRANSFER_DETAIL } from '@intafaced/contracts/bank-ops-2-procedures';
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
const list = (key: string, label: string, extra?: Partial<Column>) => col(key, label, 'list', extra);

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

const FORBID_P2P_MOD =
  'svc-p2p did not accept your founder session for this read. Disputes are for moderators: your account must be on P2P_MODERATOR_USER_IDS or hold admin:compliance.';
const FORBID_P2P_COMPLIANCE = 'svc-p2p did not accept your founder session for this read (it needs admin:compliance).';

type OpsOfferStatus = 'active' | 'paused' | 'closed';
type OpsTradeStatus = 'created' | 'escrowed' | 'fiat_sent' | 'released' | 'cancelled' | 'disputed';

function p2pOffers(status: OpsOfferStatus, title: string, note: string): ReadSpec {
  return {
    id: `p2p.offers-${status}`,
    title,
    note: `${note} The 50 newest; the page may be full, so this is not a total (the counts above are).`,
    plainName: `${title.toLowerCase()}`,
    ...readOf(P2P_OPS_OFFERS),
    input: { status, limit: 50 },
    shape: 'list',
    rowsKey: 'offers',
    idKey: 'id',
    page: 50,
    columns: [
      text('side', 'Side'),
      text('asset', 'Asset'),
      text('fiatCurrency', 'Currency'),
      amount('price', 'Price'),
      amount('remainingAmount', 'Left to trade'),
      amount('minAmount', 'Minimum'),
      amount('maxAmount', 'Maximum'),
      time('createdAt', 'Created'),
      amount('totalAmount', 'Total offered', { detail: true }),
      list('methodIds', 'Payment methods (ids)', { detail: true }),
      text('makerId', 'Maker (account id)', { detail: true }),
      text('id', 'Offer id', { detail: true }),
    ],
    emptyText: `svc-p2p lists no ${status} offers. That means there are none, not that P2P is healthy.`,
    forbiddenText: FORBID_P2P_COMPLIANCE,
  };
}

function p2pTrades(status: OpsTradeStatus, title: string, note: string): ReadSpec {
  return {
    id: `p2p.trades-${status}`,
    title,
    note: `${note} The 50 newest; the page may be full, so this is not a total (the counts above are).`,
    plainName: title.toLowerCase(),
    ...readOf(P2P_OPS_TRADES),
    input: { status, limit: 50 },
    shape: 'list',
    rowsKey: 'trades',
    idKey: 'id',
    page: 50,
    columns: [
      text('asset', 'Asset'),
      amount('amount', 'Amount'),
      text('fiatCurrency', 'Currency'),
      amount('fiatAmount', 'Fiat amount'),
      amount('price', 'Price'),
      text('method', 'Payment method'),
      text('resolution', 'Outcome', { nullable: true }),
      time('createdAt', 'Created'),
      text('buyerId', 'Buyer (account id)', { detail: true }),
      text('sellerId', 'Seller (account id)', { detail: true }),
      text('makerId', 'Maker (account id)', { detail: true }),
      text('takerId', 'Taker (account id)', { detail: true }),
      int('feeBps', 'Fee (basis points)', { detail: true }),
      text('offerId', 'Offer id', { detail: true }),
      text('status', 'Status', { detail: true }),
      text('id', 'Trade id', { detail: true }),
    ],
    emptyText: `svc-p2p lists no ${status.replace('_', ' ')} trades. That means there are none right now.`,
    forbiddenText: FORBID_P2P_COMPLIANCE,
  };
}

const p2pSections: readonly DeskSection[] = [
  {
    id: 'service',
    title: 'Service and posture',
    intro: 'Whether P2P is up and which of its safeguards are configured.',
    reads: [
      {
        id: 'p2p.health',
        title: 'Service health',
        note: '"Moderation configured" means someone is on the moderator list. svc-p2p cannot tell whether that person is actually watching the queue.',
        ...readOf(P2P_HEALTH),
        shape: 'record',
        columns: [
          bool('ok', 'Answering'),
          bool('moderationConfigured', 'Moderators configured'),
          text('moderation.code', 'Moderation status'),
          text('offerLimitsPosture', 'Offer limits'),
          bool('instrumentKmsConfigured', 'Payment details encrypted with a KMS'),
        ],
        emptyText: '',
        forbiddenText: 'svc-p2p did not answer this read.',
      },
      {
        id: 'p2p.fiat',
        title: 'Fiat currencies enabled',
        note: 'Currencies P2P can trade against, from configuration. Not a volume.',
        ...readOf(P2P_FIAT_LIST),
        shape: 'list',
        idKey: 'code',
        columns: [text('code', 'Code'), text('name', 'Name'), text('symbol', 'Symbol'), int('minorUnits', 'Minor units')],
        collapsed: true,
        emptyText: 'No fiat currencies are enabled.',
        forbiddenText: 'svc-p2p did not answer this read.',
      },
    ],
    unavailable: [],
    disabledActions: [],
    links: [],
  },
  {
    id: 'disputes',
    title: 'Disputes',
    intro: 'The moderator queue: open disputes, most overdue first. Open a row for the full case.',
    reads: [
      {
        id: 'p2p.backlog',
        title: 'Dispute backlog',
        note: 'Counts straight from svc-p2p. "Never seen" is open disputes no human has been served yet.',
        ...readOf(P2P_DISPUTES_BACKLOG),
        shape: 'record',
        columns: [
          int('open', 'Open'),
          int('overdue', 'Overdue'),
          int('escalated', 'Escalated'),
          int('neverSeen', 'Never seen by a moderator'),
          bool('moderationConfigured', 'Moderators configured'),
        ],
        emptyText: '',
        forbiddenText: FORBID_P2P_MOD,
      },
      {
        id: 'p2p.disputes',
        title: 'Open disputes',
        note: 'Reading this list does not mark a dispute as seen. The case detail is in the row: reason, who opened it, how it was opened and its escalations.',
        ...readOf(P2P_DISPUTES_LIST),
        input: { status: 'open', limit: 50 },
        shape: 'list',
        rowsKey: 'disputes',
        idKey: 'tradeId',
        page: 50,
        rowAction: 'p2p.dispute.escalate',
        columns: [
          text('tradeId', 'Trade'),
          bool('overdue', 'Overdue'),
          time('deadlineAt', 'Deadline'),
          time('openedAt', 'Opened'),
          text('openedVia', 'Opened by'),
          int('escalations', 'Escalations'),
          time('escalatedAt', 'Last escalated', { nullable: true }),
          time('lastSeenByModeratorAt', 'Last seen by a moderator', { nullable: true }),
          text('reason', 'Reason given', { detail: true }),
          text('openedBy', 'Opened by (user id)', { detail: true }),
          text('moderatorId', 'Moderator', { detail: true, nullable: true }),
          text('escalatedBy', 'Escalated by (user id)', { detail: true, nullable: true }),
          text('escalationReason', 'Escalation reason', { detail: true, nullable: true }),
          text('status', 'Status', { detail: true }),
          text('id', 'Dispute id', { detail: true }),
        ],
        emptyText: 'svc-p2p returned no open disputes. That means none are open right now.',
        forbiddenText: FORBID_P2P_MOD,
      },
      {
        id: 'p2p.disputes-unsigned',
        title: 'Ruled, waiting for two judges to sign',
        note: 'Rulings on orders whose coins an escrow contract holds. The coins move when two support judges have signed, each with their own wallet. Open a row to sign.',
        ...readOf(P2P_DISPUTES_LIST),
        input: { status: 'unsigned', limit: 50 },
        shape: 'list',
        rowsKey: 'disputes',
        idKey: 'tradeId',
        page: 50,
        rowAction: 'p2p.dispute.sign',
        columns: [
          text('tradeId', 'Trade'),
          text('resolution', 'Ruling', { nullable: true }),
          time('resolvedAt', 'Ruled', { nullable: true }),
          text('resolutionNotes', 'Why', { nullable: true, detail: true }),
          text('moderatorId', 'Ruled by (user id)', { detail: true, nullable: true }),
          text('id', 'Dispute id', { detail: true }),
        ],
        emptyText: 'No ruling is waiting for a signature.',
        forbiddenText: FORBID_P2P_MOD,
      },
    ],
    unavailable: [],
    disabledActions: [
      {
        id: 'p2p.resolve',
        label: 'Release or refund coins the ledger holds',
        reason:
          'This moves escrowed money. svc-p2p can now require a second person on a ruling, but ships with that switched off (P2P_DISPUTE_RESOLVE_REQUIRES_APPROVAL) and the console cannot tell whether it is on. Until that is decided, a ruling on a ledger order is made by an attributed moderator with the evidence open, not from this page. An order whose coins an escrow contract holds is ruled on from its row above.',
      },
    ],
    links: [],
  },
  {
    id: 'settlements',
    title: 'Late settlements',
    intro: 'Decisions already made whose ledger posting is late or has failed.',
    reads: [
      {
        id: 'p2p.late',
        title: 'Late or failed settlements',
        note: 'Trades resolved but not yet posted to the ledger. Age is in seconds since the decision.',
        ...readOf(P2P_OPS_LATE_SETTLEMENTS),
        input: { limit: 100 },
        shape: 'list',
        rowsKey: 'trades',
        idKey: 'tradeId',
        page: 100,
        columns: [
          text('tradeId', 'Trade'),
          text('status', 'Status'),
          text('resolution', 'Resolution', { nullable: true }),
          time('resolvedAt', 'Resolved'),
          int('ageSeconds', 'Age (s)'),
          text('lastSettleError', 'Last error', { nullable: true }),
          time('lastSettleErrorAt', 'Last error at', { nullable: true }),
          text('resolutionReason', 'Reason', { nullable: true, detail: true }),
        ],
        emptyText: 'No late settlements. Every resolved trade has posted.',
        forbiddenText: FORBID_P2P_COMPLIANCE,
      },
    ],
    unavailable: [],
    disabledActions: [],
    links: [],
  },
  {
    id: 'orders',
    title: 'Offers and trades',
    intro:
      'Every offer and every trade on the platform, newest first: counts by status, the share of trades that became disputes, then the offers and the trades still in flight. Rows name accounts by id only; payment details and chat are never in these reads.',
    reads: [
      {
        id: 'p2p.counts',
        title: 'Counts by status',
        note: 'Offers and trades in each status, counted by svc-p2p over all time. A status with none is a real zero.',
        plainName: 'P2P counts',
        ...readOf(P2P_OPS_COUNTS),
        shape: 'record',
        columns: [
          int('offers.active', 'Offers open'),
          int('offers.paused', 'Offers paused'),
          int('offers.closed', 'Offers closed'),
          int('trades.created', 'Trades created'),
          int('trades.escrowed', 'Trades in escrow'),
          int('trades.fiat_sent', 'Trades marked paid'),
          int('trades.released', 'Trades released'),
          int('trades.cancelled', 'Trades cancelled'),
          int('trades.disputed', 'Trades disputed'),
        ],
        emptyText: '',
        forbiddenText: FORBID_P2P_COMPLIANCE,
      },
      {
        id: 'p2p.dispute-rate',
        title: 'Disputes against trades, last 24 hours',
        note: 'Disputes opened and trades created in the last 24 hours, and their ratio as svc-p2p states it. With no trade in the window there is no ratio, and none is shown.',
        plainName: 'the dispute rate',
        ...readOf(P2P_OPS_DISPUTE_RATE24H),
        shape: 'record',
        columns: [
          int('disputesOpened24h', 'Disputes opened'),
          int('tradesCreated24h', 'Trades created'),
          text('rate', 'Disputes out of trades', { nullable: true }),
        ],
        emptyText: '',
        forbiddenText: FORBID_P2P_COMPLIANCE,
      },
      p2pOffers('active', 'Open offers', 'Offers that can be taken now.'),
      p2pOffers('paused', 'Paused offers', 'Offers their maker has paused.'),
      p2pTrades('disputed', 'Disputed trades', 'Trades in dispute. Their cases are under Disputes above.'),
      p2pTrades('escrowed', 'Trades in escrow', 'The seller’s coins are locked and the buyer has not yet marked paid.'),
      p2pTrades('fiat_sent', 'Trades marked paid', 'The buyer says they paid; the seller has not released yet.'),
      p2pTrades('released', 'Released trades', 'Completed trades, newest first.'),
    ],
    unavailable: [
      un(
        'p2p.volume',
        'Traded volume, cancel rate and release time over a period',
        'svc-p2p counts trades by status and the dispute share of the last 24 hours, but sums no volume and gives no cancel rate or release time over a period.',
        35,
      ),
    ],
    disabledActions: [],
    links: [],
  },
];

export const DESKS: Readonly<Record<OpsDeskId, DeskSpec>> = {
  bank: {
    id: 'bank',
    module: 'bank-ops',
    endpoint: '/api/bank-ops',
    title: 'Bank operations',
    intro:
      'The earn pools and one customer’s balances, as svc-bank reports them. The one action here is an operator card freeze, which a second founder must approve.',
    sections: bankSections,
    commonSet: 'bank',
  },
  p2p: {
    id: 'p2p',
    module: 'p2p-ops',
    endpoint: '/api/p2p-ops',
    title: 'P2P operations',
    intro:
      'Disputes, late settlements, offers, trades and posture. A moderator can escalate an open dispute from here. Rulings move escrow and stay with an attributed moderator, not this page.',
    sections: p2pSections,
  },
};

export const DESK_IDS = Object.keys(DESKS) as OpsDeskId[];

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
