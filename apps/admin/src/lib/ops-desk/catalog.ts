import { MINING_OPS_SHARES, MINING_OPS_WINDOWS, MINING_OPS_WORKERS, MINING_TERMS } from '@intafaced/contracts/mining-procedures';
import { P2P_FIAT_LIST, P2P_HEALTH } from '@intafaced/contracts/p2p-procedures';
import { readOf } from '@/lib/desk-read';
import { BANK_BUSINESS_POLICY } from '@intafaced/contracts/bank-business-procedures';
import type { Column, DeskSpec, DeskSection, OpsDeskId, ReadSpec, Unavailable } from './types';
import {
  P2P_OPS_OFFERS,
  P2P_OPS_TRADES,
  P2P_OPS_LATE_SETTLEMENTS,
  P2P_OPS_COUNTS,
  P2P_OPS_DISPUTE_RATE24H,
} from '@intafaced/contracts/p2p-ops-procedures';
import { P2P_DISPUTES_BACKLOG, P2P_DISPUTES_LIST } from '@intafaced/contracts/p2p-disputes-procedures';
import { BANK_GLOBAL_OPS_SUMMARY, BANK_GLOBAL_OPS_FAILED, BANK_GLOBAL_OPS_RECALLS } from '@intafaced/contracts/bank-global-records';
import {
  BANK_OPS_CARD_PARTNER_TERMS,
  BANK_OPS_RAMP_HEALTH,
  BANK_OPS_TRANSFER_HEALTH,
  BANK_OPS_CUSTOMER_BALANCES,
  BANK_OPS_CUSTOMER_BALANCE_ENTRIES,
  BANK_OPS_CARD_PAY_FROM_RECONCILIATION,
  BANK_OPS_LOAN_BOOK,
} from '@intafaced/contracts/bank-ops-procedures';
import { BANK_HEALTH } from '@intafaced/contracts/bank-health-procedures';
import { BANK_EARN_POOLS } from '@intafaced/contracts/bank-earn-procedures';
import { BANK_LOANS_PRODUCTS } from '@intafaced/contracts/bank-loans-procedures';
import { BANK_CARDS_PROGRAMME } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_RAMPS_PROGRAMME, BANK_RAMPS_FIAT_SETTLE } from '@intafaced/contracts/bank-ramps-procedures';
import { BANK_BILLS_OPS_SUMMARY, BANK_BILLS_OPS_FAILED } from '@intafaced/contracts/bank-bills-procedures';
import {
  BANK_OPS_CARD_PROGRAMME_FUNDING,
  BANK_OPS_POOL_TOTALS,
  BANK_OPS_CARD_PROGRAMME,
  BANK_OPS_BUSINESS_APPROVALS,
  BANK_OPS_FAILED_TRANSFERS,
  BANK_OPS_TRANSFER_DETAIL,
} from '@intafaced/contracts/bank-ops-2-procedures';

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

const FUNDING_OFFER_WORDS = { offered: 'offered by the partner', not_offered: 'not offered by the partner', not_known: 'not known' };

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
      {
        id: 'bank.pool-totals',
        title: 'Money held in each pool',
        note: 'What each pool holds now (the ledger balance of every active position, added up) and how many people hold a position. Utilisation is not recorded by svc-bank, so no figure is given. If the ledger cannot be read the pool shows the reason, never zero.',
        plainName: 'pool balances',
        ...readOf(BANK_OPS_POOL_TOTALS),
        shape: 'list',
        rowsKey: 'pools',
        idKey: 'poolId',
        namesFrom: { read: 'bank.pools', idKey: 'id', nameKey: 'name', label: 'Pool', missing: 'the earn pools list above' },
        columns: [
          text('poolId', 'Pool id'),
          text('assetId', 'Asset'),
          amount('amountHeld', 'Held in the pool', { nullable: true }),
          text('amountReason', 'Why there is no figure', { nullable: true }),
          int('depositorCount', 'People holding a position'),
          text('utilisationReason', 'Utilisation'),
        ],
        emptyText: 'svc-bank has no earn pool to total. That means none are configured.',
        forbiddenText: 'svc-bank did not accept your founder session for this read (it needs admin:read or admin:treasury).',
      },
    ],
    unavailable: [],
    disabledActions: [
      {
        id: 'bank.fund-pool',
        label: 'Fund a pool',
        reason:
          'Moves treasury money, so it stays on Operator tools (treasury credential, two-founder approval at the service), not on this read desk.',
      },
    ],
    links: [],
  },
  {
    id: 'loans',
    title: 'Loans book',
    intro: 'The loan products and the thresholds a borrower is held to, then the book as it stands.',
    reads: [
      {
        id: 'bank.loan-products',
        title: 'Loan products',
        note: 'Rate, maximum loan-to-value and the margin-call and liquidation levels of each product. These are product terms, not loans outstanding.',
        ...readOf(BANK_LOANS_PRODUCTS),
        input: { limit: 200 },
        shape: 'list',
        idKey: 'id',
        page: 200,
        columns: [
          text('name', 'Product'),
          text('debtAssetId', 'Borrow'),
          text('collateralAssetId', 'Collateral'),
          bps('aprBps', 'APR'),
          bps('maxLtvBps', 'Max LTV'),
          bps('marginCallLtvBps', 'Margin call at'),
          bps('liquidationLtvBps', 'Liquidation at'),
          amount('minPrincipal', 'Minimum loan'),
          text('quoteAssetId', 'Priced in', { detail: true }),
          text('id', 'Product id', { detail: true }),
        ],
        emptyText: 'svc-bank lists no loan products. That means none are configured.',
        forbiddenText: FORBID_BANK,
      },
      {
        id: 'bank.loan-book',
        title: 'Loan book',
        note: 'Open loans are active, margin-call and liquidating ones. Each is placed in a band using the levels stored on the loan when it opened. A loan with no usable price is counted as unpriced, never as healthy.',
        plainName: 'the loan book',
        ...readOf(BANK_OPS_LOAN_BOOK),
        shape: 'record',
        columns: [
          int('openCount', 'Open loans'),
          col('outstandingPrincipal', 'Outstanding principal', 'assetAmounts'),
          int('bands.healthy', 'Healthy'),
          int('bands.marginCall', 'At margin call'),
          int('bands.liquidation', 'At liquidation'),
          int('bands.unpriced', 'Without a usable price'),
          text('oldestPending.id', 'Oldest pending loan', { nullable: true, parentNullable: true }),
          int('oldestPending.ageSeconds', 'Its age (seconds)', { nullable: true, parentNullable: true }),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.loans-unpriced',
        title: 'Open loans with no usable price',
        note: 'Loans svc-bank cannot place in a band, and why. An empty list is not a statement that the book is healthy.',
        plainName: 'the loans without a price',
        ...readOf(BANK_OPS_LOAN_BOOK),
        shape: 'list',
        rowsKey: 'unpriced',
        idKey: 'loanId',
        columns: [text('loanId', 'Loan id'), text('reason', 'Why')],
        emptyText: 'svc-bank reports no open loan without a usable price. That is not a statement that the book is healthy.',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [],
    disabledActions: [
      {
        id: 'bank.seize-loan',
        label: 'Seize or liquidate a loan',
        reason:
          'Moves collateral. It is a treasury procedure on Operator tools and is not repeated here: the loan book gives counts and the ids of unpriced loans, not a list of loans to choose from.',
      },
    ],
    links: [
      {
        href: '/tools',
        label: 'Risk sweep and loan jobs',
        why: 'runRiskSweep, resumePendingLoans, abandonPendingLoan, reconcileLoanReserve.',
      },
    ],
  },
  {
    id: 'cards',
    title: 'Card programme',
    intro: 'What the card programme on this deployment is, including when it is a simulation.',
    reads: [
      {
        id: 'bank.card-programme',
        title: 'Card programme status',
        note: 'Whether cards are issued by a real issuer or simulated. A simulated programme must be treated as no real cards.',
        ...readOf(BANK_CARDS_PROGRAMME),
        shape: 'record',
        columns: [text('displayName', 'Programme'), bool('simulated', 'Simulated'), text('id', 'Programme id')],
        emptyText: '',
        forbiddenText: FORBID_BANK,
      },
      {
        id: 'bank.card-counts',
        title: 'Cards issued (all time) · authorisations, last 30 days',
        note: 'How many cards exist and in what state, across all owners. "Simulated" is the issuer’s own flag: true means no real card was issued.',
        plainName: 'card counts',
        ...readOf(BANK_OPS_CARD_PROGRAMME),
        windowDays: 30,
        shape: 'record',
        columns: [bool('simulated', 'Simulated issuer'), int('issued', 'Issued'), int('active', 'Active'), int('frozen', 'Frozen')],
        emptyText: '',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-days',
        title: 'Card authorisations by day, last 30 days',
        note: 'Approved volume per asset and declines for each UTC day, from the card authorisations svc-bank decided in the window. A day with nothing shows no volume, not a guess.',
        plainName: 'card authorisations',
        ...readOf(BANK_OPS_CARD_PROGRAMME),
        windowDays: 30,
        shape: 'list',
        rowsKey: 'days',
        idKey: 'day',
        columns: [text('day', 'Day (UTC)'), col('volume', 'Approved volume', 'assetAmounts'), int('declines', 'Declined')],
        emptyText: 'svc-bank returned no days for this window.',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-partner-terms',
        title: 'Programme funding and loss liability',
        note: 'Who funds the programme, any reserve the card partner requires, who bears a lost chargeback or a card fraud loss, and how the partner spends a cardholder’s crypto: each as the partner reports it, or "not known". A reserve is never shown as zero for an unknown, and a loss is never assumed to be the partner’s.',
        plainName: 'card partner terms',
        ...readOf(BANK_OPS_CARD_PARTNER_TERMS),
        shape: 'record',
        columns: [
          text('label', 'Card partner'),
          text('funder', 'Who funds the programme'),
          text('reserve', 'Reserve the partner requires'),
          text('lossLiability', 'Who bears a fraud or chargeback loss'),
          text('custodyMode', 'How the partner spends crypto'),
          bool('test', 'TEST adapter'),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [],
    disabledActions: [],
    sectionAction: 'bank.card.status',
    links: [],
  },
  {
    id: 'card-funding',
    title: 'Programme funding',
    intro:
      'The card programme’s money sits with the card partner, under its licence. Here: the settlement reconciliation of this app’s records against the partner’s own figures, the stablecoin conversion, and fund, defund and auto reload where the partner offers them. Nothing here posts to the ledger.',
    reads: [
      {
        id: 'bank.card-funding-offers',
        title: 'What the partner offers',
        note: 'The stablecoin the programme is funded in, and which of fund, defund and auto reload the card partner offers: each as the partner reports it, or "not known".',
        plainName: 'card programme funding',
        ...readOf(BANK_OPS_CARD_PROGRAMME_FUNDING),
        shape: 'record',
        columns: [
          text('fundingAssetId', 'Funding stablecoin'),
          text('offers.fund', 'Fund', { words: FUNDING_OFFER_WORDS }),
          text('offers.defund', 'Defund', { words: FUNDING_OFFER_WORDS }),
          text('offers.auto_reload', 'Auto reload', { words: FUNDING_OFFER_WORDS }),
          bool('test', 'TEST adapter'),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-funding-reconciliation',
        title: 'Settlement reconciliation against the partner’s figures',
        note: 'Per funding asset: this app’s open authorisation holds and settled captures, beside the partner’s own figure for the same. The difference is the partner’s minus the app’s. A figure the partner has not reported is "not known", never 0, and so is its difference. An asset the partner reports that this app has no record of is "missing", a break, never 0. The conversion is one unit in the funding stablecoin from the rate source, and the app’s figure at that rate.',
        plainName: 'card programme reconciliation',
        ...readOf(BANK_OPS_CARD_PROGRAMME_FUNDING),
        shape: 'list',
        rowsKey: 'rows',
        idKey: 'assetId',
        columns: [
          text('assetId', 'Asset'),
          amount('appHeld', 'Open holds (app)'),
          amount('appCaptured', 'Captured (app)'),
          amount('appFigure', 'Held plus captured (app)'),
          amount('partnerFigure', 'Partner’s figure'),
          text('partnerAsOf', 'Partner’s time'),
          text('partnerState', 'Partner’s figure is', { words: { known: 'current', stale: 'stale', unknown: 'not known' } }),
          amount('difference', 'Difference'),
          text('status', 'Reconciliation', {
            words: { matches: 'matches', break: 'break', missing: 'break: missing in this app’s records', not_known: 'not known' },
          }),
          amount('fundingRate', 'Rate in the funding stablecoin'),
          text('fundingRateAsOf', 'Rate time'),
          amount('appFigureInFunding', 'App figure in the funding stablecoin'),
        ],
        emptyText: 'Neither this app nor the partner has a card programme figure yet.',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-pay-from-reconciliation',
        title: 'Pay-from reconciliation against the partner’s reports',
        note: 'For each asset a card payment was taken from by a person’s pay-from order: the spend (captured less refunded) and the open holds the card partner reports for those payments, beside what this app recorded from its answers and showed the person. Each line reads "matches" or "break". A payment the partner has no record of, or reports differently, is its own break row below and is not added to these lines.',
        plainName: 'card pay-from reconciliation',
        ...readOf(BANK_OPS_CARD_PAY_FROM_RECONCILIATION),
        shape: 'list',
        rowsKey: 'lines',
        anonymousRows: true,
        columns: [
          text('assetId', 'Asset'),
          text('kind', 'Line', { words: { spend: 'Spend', open_holds: 'Open holds' } }),
          amount('app', 'This app'),
          amount('partner', 'Card partner'),
          text('status', 'Reconciliation', { words: { matches: 'matches', break: 'break' } }),
        ],
        emptyText: 'No card payment has been taken by a pay-from order yet.',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-pay-from-breaks',
        title: 'Pay-from breaks',
        note: 'Each pay-from payment whose figures the card partner does not report as this app recorded them: not reported (the partner has no record of the hold), unreadable (the partner’s read failed, so nothing is known of it) or different. A break is named here once, never folded into a total.',
        plainName: 'card pay-from breaks',
        ...readOf(BANK_OPS_CARD_PAY_FROM_RECONCILIATION),
        shape: 'list',
        rowsKey: 'breaks',
        idKey: 'authorizationRef',
        columns: [
          text('authorizationRef', 'Payment'),
          text('assetId', 'Asset'),
          text('reason', 'Break', {
            words: {
              not_reported: 'not reported by the partner',
              unreadable: 'the partner could not be read',
              differs: 'the partner reports it differently',
            },
          }),
          amount('app.spend', 'Spend (app)'),
          amount('app.open', 'Open hold (app)'),
          amount('partner.spend', 'Spend (partner)', { nullable: true, parentNullable: true }),
          amount('partner.open', 'Open hold (partner)', { nullable: true, parentNullable: true }),
        ],
        emptyText: 'No break: every pay-from payment reads as the partner reports it.',
        forbiddenText: FORBID_BANK_OPS,
      },
      {
        id: 'bank.card-funding-requests',
        title: 'Funding instructions sent to the partner',
        note: 'The last 20 fund, defund and auto reload instructions two founders sent, each with the partner’s reference. A record of what was asked, not a balance.',
        plainName: 'card programme funding instructions',
        ...readOf(BANK_OPS_CARD_PROGRAMME_FUNDING),
        shape: 'list',
        rowsKey: 'requests',
        idKey: 'clientRequestId',
        columns: [
          text('kind', 'Instruction', { words: { fund: 'Fund', defund: 'Defund', auto_reload: 'Auto reload' } }),
          text('assetId', 'Stablecoin'),
          amount('amount', 'Amount'),
          amount('threshold', 'Reload below', { nullable: true }),
          text('partnerRef', 'Partner reference'),
          time('createdAt', 'Sent'),
          text('clientRequestId', 'Request id', { detail: true }),
        ],
        emptyText: 'No funding instruction has been sent to the partner.',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [],
    disabledActions: [],
    sectionAction: 'bank.card.funding',
    links: [],
  },
  {
    id: 'global-holds',
    title: 'Global send holds',
    intro: 'Sends held before they were debited: the queue, the owner settings behind it, and who may release.',
    reads: [],
    unavailable: [],
    disabledActions: [],
    links: [
      {
        href: '/bank-ops/holds',
        label: 'Global send holds',
        why: 'The hold queue, release, information requests and the customer’s file are on their own page.',
      },
    ],
  },
  {
    id: 'bank-rails',
    title: 'Bank rails',
    intro: 'Salary paid in by direct deposit: the payroll network’s own credits minus reversals against what the app showed, per currency.',
    reads: [],
    unavailable: [],
    disabledActions: [],
    links: [
      {
        href: '/bank-ops/rails',
        label: 'Bank rails desk',
        why: 'The reconciliation by currency is on its own page.',
      },
    ],
  },
  {
    id: 'card-disputes',
    title: 'Card disputes',
    intro:
      'Cardholders’ disputes of settled card payments: the queue by state, each case’s timeline, evidence, representment and arbitration, the card partner’s provisional credit and the decision with who bears the loss.',
    reads: [],
    unavailable: [],
    disabledActions: [],
    links: [
      {
        href: '/bank-ops/cards/disputes',
        label: 'Card disputes',
        why: 'The dispute queue and each case are on their own pages.',
      },
      {
        href: '/bank-ops/cards',
        label: 'Card programme',
        why: 'The set-up checklist, configuration, authorisation rules, 3DS, cardholders, the decision log, reports, staff roles and bulk issue are on their own page.',
      },
      {
        href: '/bank-ops/cards/fraud',
        label: 'Card fraud risk (preview)',
        why: 'A labelled preview over TEST rows: no fraud engine exists, so no authorisation is scored.',
      },
    ],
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
    id: 'ramps',
    title: 'Ramps',
    intro: 'The on- and off-ramp programme and whether fiat can settle at all.',
    reads: [
      {
        id: 'bank.ramp-programme',
        title: 'Ramp programme',
        note: 'Which rail the programme uses, and whether it is simulated. Simulated ramps move no real cash.',
        ...readOf(BANK_RAMPS_PROGRAMME),
        shape: 'record',
        columns: [
          text('displayName', 'Programme'),
          bool('simulated', 'Simulated'),
          text('cryptoRail', 'Crypto rail', { nullable: true }),
          text('fiatLeg', 'Fiat leg'),
          text('fiatVia', 'Fiat via'),
          text('id', 'Programme id', { detail: true }),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK,
      },
      {
        id: 'bank.fiat-settle',
        title: 'Fiat settlement probe',
        note: 'Asks svc-bank whether svc-pay has a rail that can settle fiat. A refusal here is the answer: no rail can.',
        ...readOf(BANK_RAMPS_FIAT_SETTLE),
        shape: 'record',
        columns: [bool('canSettle', 'Can settle fiat'), text('onrampRailId', 'On-ramp rail'), text('offrampRailId', 'Off-ramp rail')],
        emptyText: '',
        forbiddenText: FORBID_BANK,
      },
      {
        id: 'bank.ramp-health',
        title: 'Ramp rails, last 24 hours',
        note: 'For each rail: when it last succeeded and failed, what is open, and failures out of attempts in the window. An unset provider is not a healthy rail. svc-bank gives no heartbeat, so none is shown.',
        plainName: 'ramp health',
        ...readOf(BANK_OPS_RAMP_HEALTH),
        input: { windowHours: 24 },
        shape: 'list',
        rowsKey: 'rails',
        idKey: 'id',
        columns: [
          text('id', 'Rail'),
          text('provider', 'Provider'),
          int('openCount', 'Open now'),
          int('failureCount', 'Failed'),
          int('totalCount', 'Attempts'),
          text('failureRate', 'Failed out of attempts', { nullable: true }),
          time('lastSuccess', 'Last success', { nullable: true }),
          time('lastFailure', 'Last failure', { nullable: true }),
          text('reason', 'Heartbeat', { detail: true }),
        ],
        emptyText: 'svc-bank lists no ramp rail.',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [
      un(
        'bank.ramp-heartbeat',
        'Provider heartbeat, fiat provider status and ramp volumes',
        'svc-bank records no heartbeat from any provider and its fiat provider is unset, so the rails above show only what the ledger rail recorded. It gives no ramp volume read.',
        16,
      ),
    ],
    disabledActions: [],
    links: [],
  },
  {
    id: 'business',
    title: 'Business bank and approvals',
    intro: 'The rules the business bank enforces on transfers and payroll.',
    reads: [
      {
        id: 'bank.business-policy',
        title: 'Business approval rules',
        note: 'The standing rules, not a queue: who may approve, and what posts immediately.',
        ...readOf(BANK_BUSINESS_POLICY),
        shape: 'record',
        columns: [
          bool('dualControlOverThreshold', 'Two people over the threshold'),
          bool('makerCannotSelfApprove', 'Maker cannot approve own transfer'),
          bool('holdBeforeCheckerApprove', 'Funds held until a checker approves'),
          bool('underThresholdPostsImmediately', 'Under the threshold posts at once'),
          bool('payrollAtomicAllOrNothing', 'Payroll is all-or-nothing'),
          bool('payrollSameAssetOnly', 'Payroll in one asset only'),
          list('roles', 'Roles'),
        ],
        emptyText: '',
        forbiddenText: FORBID_BANK,
      },
      {
        id: 'bank.business-approvals',
        title: 'Business transfers waiting for their own checker',
        note: 'Pending transfers across every business, oldest first by the service’s order. Read-only: the business’s own checker approves or rejects, never an operator. A maker the directory cannot name shows the reason.',
        plainName: 'business approvals',
        ...readOf(BANK_OPS_BUSINESS_APPROVALS),
        input: { limit: 50 },
        shape: 'list',
        rowsKey: 'approvals',
        anonymousRows: true,
        page: 50,
        columns: [
          text('businessId', 'Business id'),
          amount('amount', 'Amount'),
          text('assetId', 'Asset'),
          amount('rule', 'Business spend threshold'),
          int('ageSeconds', 'Waiting (seconds)'),
          text('makerHandle', 'Proposed by', { nullable: true }),
          text('makerHandleReason', 'Why no name', { nullable: true, detail: true }),
        ],
        emptyText: 'No business transfer is waiting for a checker.',
        forbiddenText: FORBID_BANK_OPS,
      },
    ],
    unavailable: [],
    disabledActions: [
      {
        id: 'bank.business-approve',
        label: 'Approve or reject a business transfer',
        reason:
          'By design the approval is the business’s own checker (maker cannot approve their own). An operator approving on a business’s behalf would defeat that, so there is no such procedure.',
      },
    ],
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

const FORBID_PAY_READ =
  'svc-bank did not accept your founder session for this read (it needs the operator permission admin:read on an interactive sign-in; a long-lived key is refused).';
const FORBID_PAY_COMPLIANCE =
  'svc-bank did not accept your founder session for this read (it needs the operator permission admin:compliance on an interactive sign-in; admin:read alone is refused).';

const TRANSFER_REFUSALS: Readonly<Record<string, string>> = {
  'bank.transfer_health_window_unset':
    'svc-bank refused because this console sent no valid window. The window must be a whole number of hours from 1 to 720, and svc-bank has no default.',
  'bank.failed_transfers_window_unset':
    'svc-bank refused because this console sent no valid window. The window must be a whole number of hours from 1 to 720, and svc-bank has no default.',
  'bank.failed_transfers_limit_unset':
    'svc-bank refused because this console sent no page size. svc-bank has no default page size, so a blank one is refused.',
  'bank.failed_transfers_cursor_invalid': 'svc-bank refused the page marker as one it did not issue.',
  'bank.party_handles_unset':
    'svc-bank cannot name the sender and receiver because its identity lookup (IDENTITY_URL) is not set. It refuses the whole list rather than show rows without names.',
  'bank.party_handles_unavailable':
    'The identity service did not answer svc-bank’s name lookup, so svc-bank refused the whole list rather than show rows without names. Nothing is shown.',
  'bank.ops_transfer_not_found':
    'svc-bank has no transfer with this id. It gives the same answer for an id that is not in its format, so this does not say which.',
};

const BILLS_REFUSALS: Readonly<Record<string, string>> = {
  'bank.bills_list_limit_unset': 'svc-bank refused because this console sent no page size. svc-bank has no default page size.',
  'bank.global_list_limit_unset': 'svc-bank refused because this console sent no page size. svc-bank has no default page size.',
  'bank.bills_cursor_invalid': 'svc-bank refused the page marker as one it did not issue.',
};

const RATE_NOTE =
  'The rate is a ratio the service computed (0.25 is one in four; 1/3 is a third). A dash means the window holds no rows, so there is no ratio to give: it is not zero.';

function payHealth(hours: 24 | 168): { standing: ReadSpec; oneOff: ReadSpec; bills: ReadSpec } {
  const when = hours === 24 ? 'last 24 hours' : 'last 7 days';
  const key = hours === 24 ? '24h' : '7d';
  const base = {
    ...readOf(BANK_OPS_TRANSFER_HEALTH),
    input: { windowHours: hours },
    shape: 'record',
    emptyText: '',
    forbiddenText: FORBID_PAY_READ,
    refusals: TRANSFER_REFUSALS,
  } as const;
  return {
    standing: {
      ...base,
      id: `pay.standing-${key}`,
      title: `Standing orders attempted, ${when}`,
      note: `Executions of standing orders whose attempt time falls in the ${when}. Counts only; no money total is given. ${RATE_NOTE}`,
      plainName: `standing-order health (${when})`,
      columns: [
        time('asOf', 'Computed by svc-bank at'),
        int('standingOrders.total', 'Attempts'),
        int('standingOrders.settled', 'Settled'),
        int('standingOrders.pending', 'Pending'),
        int('standingOrders.rejected', 'Rejected'),
        int('standingOrders.skipped', 'Skipped'),
        text('standingOrders.failureRate', 'Rejected out of attempts', { nullable: true }),
        col(
          'standingOrders.oldestPendingAgeSeconds',
          'Oldest pending among attempts in this window (older ones are not counted; a dash means none in this window is pending)',
          'seconds',
          {
            nullable: true,
          },
        ),
      ],
    },
    oneOff: {
      ...base,
      id: `pay.oneoff-${key}`,
      title: `One-off sends created, ${when}`,
      note: `Person-to-person sends created in the ${when}. svc-bank stores only reserved and posted sends: a refused send deletes its reservation, so a failure count does not exist and the rate is a dash with that reason.`,
      plainName: `one-off send health (${when})`,
      columns: [
        time('asOf', 'Computed by svc-bank at'),
        bool('oneOff.available', 'svc-bank counts one-off sends', { mustBe: true }),
        int('oneOff.total', 'Created'),
        int('oneOff.posted', 'Posted'),
        int('oneOff.reserved', 'Reserved, not yet posted'),
        text('oneOff.failureRate', 'Failed out of created', { nullable: true, alwaysNull: true }),
        text('oneOff.failureRateReason', 'Why there is no failure figure', { mustBe: 'failures_not_recorded' }),
        col(
          'oneOff.oldestPendingAgeSeconds',
          'Oldest reserved among sends created in this window (older ones are not counted; a dash means none created in this window is still reserved)',
          'seconds',
          {
            nullable: true,
          },
        ),
      ],
    },
    bills: {
      ...base,
      id: `pay.bills-${key}`,
      title: `Bill payments created, ${when}`,
      note: `Bill payments created in the ${when}. Returned is its own count and is not folded into failed. ${RATE_NOTE}`,
      plainName: `bill payment health (${when})`,
      columns: [
        time('asOf', 'Computed by svc-bank at'),
        bool('bills.available', 'svc-bank counts bill payments', { mustBe: true }),
        int('bills.total', 'Created'),
        int('bills.paid', 'Paid'),
        int('bills.accepted', 'Accepted by the biller'),
        int('bills.submitted', 'Submitted, not yet accepted'),
        int('bills.failed', 'Failed'),
        int('bills.returned', 'Returned'),
        text('bills.failureRate', 'Failed out of created', { nullable: true }),
        col(
          'bills.oldestPendingAgeSeconds',
          'Oldest submitted among payments created in this window (older ones are not counted; a dash means none created in this window is still waiting)',
          'seconds',
          {
            nullable: true,
          },
        ),
      ],
    },
  };
}

const health24 = payHealth(24);
const health7d = payHealth(168);

const payP2pPointer: ReadSpec = {
  id: 'pay.p2p-pointer',
  title: 'P2P transfers',
  note: 'svc-bank states that it does not count P2P trades and gives no number for them. They are counted by svc-p2p on the P2P desk.',
  plainName: 'the P2P pointer',
  ...readOf(BANK_OPS_TRANSFER_HEALTH),
  input: { windowHours: 24 },
  shape: 'record',
  columns: [
    bool('p2p.available', 'svc-bank counts P2P trades', { mustBe: false }),
    text('p2p.reason', 'Where they are counted', { mustBe: 'served_by_p2p_ops' }),
  ],
  emptyText: '',
  forbiddenText: FORBID_PAY_READ,
  refusals: TRANSFER_REFUSALS,
};

const payFailedStanding: ReadSpec = {
  id: 'pay.failed-standing',
  title: 'Rejected standing-order transfers, last 7 days',
  note: 'Newest first. Rejected executions only: svc-bank records no failed one-off sends, so none are listed (see below). Fifty a page: when svc-bank says more exist, “Next 50” reads the next page; the 7-day figure under Transfer health is the count. A dash in a name column is explained in the column beside it. Open a row to read its full record.',
  cursorKey: 'nextCursor',
  plainName: 'the rejected standing orders',
  ...readOf(BANK_OPS_FAILED_TRANSFERS),
  input: { windowHours: 168, limit: 50 },
  shape: 'list',
  rowsKey: 'items',
  idKey: 'id',
  page: 50,
  rowAction: 'pay.transfer.detail',
  columns: [
    time('attemptedAt', 'Attempted'),
    amount('amount', 'Amount'),
    text('assetId', 'Asset'),
    text('reason', 'Why it was rejected'),
    text('sender.handle', 'Sender', { nullable: true }),
    text('sender.reason', 'Why no sender name', { nullable: true }),
    text('receiver.handle', 'Receiver', { nullable: true }),
    text('receiver.reason', 'Why no receiver name', { nullable: true }),
    text('rejectionCode', 'Rejection code (in words)', { detail: true }),
    text('status', 'Status', { detail: true, mustBe: 'rejected' }),
    text('kind', 'Kind', { detail: true, mustBe: 'standing_order' }),
    text('id', 'Execution id', { detail: true }),
  ],
  emptyText:
    'svc-bank lists no rejected standing-order execution in the last 7 days. That means none were rejected in that window, not that every transfer worked: one-off sends and bills are not in this list.',
  forbiddenText: FORBID_PAY_COMPLIANCE,
  refusals: TRANSFER_REFUSALS,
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

const payBillsSummary: ReadSpec = {
  id: 'pay.bills-summary',
  title: 'Bill payments, all time',
  note: 'Counts by status over every bill payment, and whether each provider connection is set. "Unset" means no provider is connected, which is not the same as a rail that is up.',
  plainName: 'the bill payment summary',
  ...readOf(BANK_BILLS_OPS_SUMMARY),
  shape: 'record',
  columns: [
    time('asOf', 'Computed by svc-bank at'),
    int('counts.paid', 'Paid'),
    int('counts.accepted', 'Accepted by the biller'),
    int('counts.submitted', 'Submitted, not yet accepted'),
    int('counts.failed', 'Failed'),
    int('counts.returned', 'Returned'),
    text('rails.billerDirectory', 'Biller directory (unset: none connected)'),
    text('rails.lookup', 'Biller lookup (unset: none connected)'),
    text('rails.payRail', 'Pay rail (unset: none connected)'),
    text('rails.blocker', 'Waiting on'),
  ],
  emptyText: '',
  forbiddenText: FORBID_PAY_READ,
};

const payBillsVolumes: ReadSpec = {
  id: 'pay.bills-volumes',
  title: 'Bill payments by status and asset, all time',
  note: 'The amount is the service’s own sum for each status and asset. svc-bank gives these rows no id, so they have no detail.',
  plainName: 'the bill payment volumes',
  ...readOf(BANK_BILLS_OPS_SUMMARY),
  shape: 'list',
  rowsKey: 'volumes',
  anonymousRows: true,
  columns: [text('status', 'Status'), text('assetId', 'Asset'), int('count', 'Payments'), amount('amount', 'Total amount')],
  emptyText: 'svc-bank holds no bill payment, so there is no volume. That is not a statement that bill pay is healthy.',
  forbiddenText: FORBID_PAY_READ,
};

const payBillsFailed: ReadSpec = {
  id: 'pay.bills-failed',
  title: 'Failed bill payments',
  note: 'Newest first, status failed only (a returned payment is not in this list). Fifty a page: when svc-bank says more exist, “Next 50” reads the next page.',
  cursorKey: 'nextCursor',
  plainName: 'the failed bill payments',
  ...readOf(BANK_BILLS_OPS_FAILED),
  input: { limit: 50 },
  shape: 'list',
  rowsKey: 'items',
  idKey: 'id',
  page: 50,
  columns: [
    time('createdAt', 'Created'),
    text('billerId', 'Biller'),
    amount('amount', 'Amount'),
    text('assetId', 'Asset'),
    text('failureCode', 'Failure', { nullable: true }),
    text('failureBlocker', 'Waiting on', { nullable: true }),
    text('reference', 'Reference at the biller', { detail: true }),
    text('status', 'Status', { detail: true, mustBe: 'failed' }),
    text('userId', 'Payer (account id)', { detail: true }),
    text('fromSpaceId', 'Paid from (space id)', { detail: true }),
    text('providerRef', 'Provider reference', { nullable: true, detail: true }),
    text('ledgerTxId', 'Ledger transaction', { nullable: true, detail: true }),
    time('updatedAt', 'Last changed', { detail: true }),
    text('id', 'Payment id', { detail: true }),
  ],
  emptyText:
    'svc-bank lists no failed bill payment. That means none have failed, not that bill pay is working: a payment that was never attempted is not here.',
  forbiddenText: FORBID_PAY_READ,
  refusals: BILLS_REFUSALS,
};

const payGlobalSummary: ReadSpec = {
  id: 'pay.global-summary',
  title: 'Global sends, all time',
  note: 'Counts by status over every cross-border send, and whether each provider connection is set. "Unset" means no provider is connected; travel-rule "undecided" means no decision is recorded.',
  plainName: 'the global send summary',
  ...readOf(BANK_GLOBAL_OPS_SUMMARY),
  shape: 'record',
  columns: [
    time('asOf', 'Computed by svc-bank at'),
    int('counts.arrived', 'Arrived'),
    int('counts.on_the_way', 'On the way'),
    int('counts.sent', 'Sent'),
    int('counts.submitted', 'Submitted, not yet sent'),
    int('counts.failed', 'Failed'),
    int('counts.held', 'On hold'),
    int('counts.cancelled', 'Cancelled while on hold'),
    int('counts.returned', 'Returned by the rail, not refunded'),
    int('counts.refunded', 'Returned and refunded'),
    text('rails.corridors', 'Corridors (unset: none connected)'),
    text('rails.fx', 'Exchange rates (unset: none connected)'),
    text('rails.payout', 'Payout (unset: none connected)'),
    text('rails.bic', 'Bank code directory (unset: none connected)'),
    text('rails.travelRule', 'Travel-rule decision'),
    text('rails.blocker', 'Waiting on'),
  ],
  emptyText: '',
  forbiddenText: FORBID_PAY_READ,
};

const payGlobalVolumes: ReadSpec = {
  id: 'pay.global-volumes',
  title: 'Global sends by status and asset, all time',
  note: 'The amount is the service’s own sum for each status and asset. svc-bank gives these rows no id, so they have no detail.',
  plainName: 'the global send volumes',
  ...readOf(BANK_GLOBAL_OPS_SUMMARY),
  shape: 'list',
  rowsKey: 'volumes',
  anonymousRows: true,
  columns: [text('status', 'Status'), text('assetId', 'Asset'), int('count', 'Sends'), amount('amount', 'Total amount')],
  emptyText: 'svc-bank holds no global send, so there is no volume. That is not a statement that global send is healthy.',
  forbiddenText: FORBID_PAY_READ,
};

const payGlobalFailed: ReadSpec = {
  id: 'pay.global-failed',
  title: 'Failed global sends',
  note: 'Newest first, status failed only. The 50 newest. svc-bank gives this list no page marker, so when exactly 50 are shown more may exist and older failures cannot be reached from here.',
  plainName: 'the failed global sends',
  ...readOf(BANK_GLOBAL_OPS_FAILED),
  input: { limit: 50 },
  shape: 'list',
  idKey: 'id',
  page: 50,
  columns: [
    time('createdAt', 'Created'),
    amount('amount', 'Amount'),
    text('assetId', 'Asset'),
    text('toCurrency', 'Pays out in'),
    text('country', 'Country'),
    text('deliveryMethod', 'Delivery'),
    text('failureCode', 'Failure', { nullable: true }),
    text('failureBlocker', 'Waiting on', { nullable: true }),
    text('status', 'Status', { detail: true, mustBe: 'failed' }),
    text('userId', 'Sender (account id)', { detail: true }),
    text('fromSpaceId', 'Sent from (space id)', { detail: true }),
    text('recipientId', 'Recipient (id)', { detail: true }),
    text('providerRef', 'Provider reference', { nullable: true, detail: true }),
    text('quoteRate', 'Quoted rate', { nullable: true, detail: true }),
    text('quoteFee', 'Quoted fee', { nullable: true, detail: true }),
    text('quoteFeeAsset', 'Quoted fee asset', { nullable: true, detail: true }),
    text('quoteReceive', 'Quoted amount received', { nullable: true, detail: true }),
    text('quoteValidUntil', 'Quote valid until', { nullable: true, detail: true }),
    text('quoteEta', 'Quoted arrival', { nullable: true, detail: true }),
    text('ledgerTxId', 'Ledger transaction', { nullable: true, detail: true }),
    time('updatedAt', 'Last changed', { detail: true }),
    text('id', 'Send id', { detail: true }),
  ],
  emptyText: 'svc-bank lists no failed global send. That means none have failed, not that global send is working.',
  forbiddenText: FORBID_PAY_READ,
  refusals: BILLS_REFUSALS,
};

const payGlobalRecalls: ReadSpec = {
  id: 'pay.global-recalls',
  title: 'Global sends their senders asked back',
  note: 'Oldest request first, refunded sends left out. The 50 oldest. A request moves nothing: the receiving bank decides, and a return is recorded and refunded by two different people.',
  plainName: 'the global send recall requests',
  ...readOf(BANK_GLOBAL_OPS_RECALLS),
  input: { limit: 50 },
  shape: 'list',
  idKey: 'id',
  page: 50,
  columns: [
    time('recallRequestedAt', 'Asked back at'),
    text('recallReason', 'What the sender wrote'),
    amount('amount', 'Amount'),
    text('assetId', 'Asset'),
    text('status', 'Status'),
    text('returnRef', 'Rail return reference', { nullable: true }),
    time('createdAt', 'Sent', { detail: true }),
    text('userId', 'Sender (account id)', { detail: true }),
    text('recipientId', 'Recipient (id)', { detail: true }),
    text('providerRef', 'Provider reference', { nullable: true, detail: true }),
    text('ledgerTxId', 'Ledger transaction', { nullable: true, detail: true }),
    text('id', 'Send id', { detail: true }),
  ],
  emptyText: 'No sender has an open request to get a global send back.',
  forbiddenText: FORBID_PAY_READ,
  refusals: BILLS_REFUSALS,
};

const paySections: readonly DeskSection[] = [
  {
    id: 'failures',
    title: 'Rejected transfers and lookup',
    intro:
      'The standing-order executions svc-bank rejected, then any one transfer by id. Opening a record reads it from svc-bank on request.',
    reads: [payFailedStanding],
    unavailable: [
      un(
        'pay.pending-transfers',
        'List of pending standing-order executions and reserved one-off sends',
        'The counts under Transfer health give how many are pending and the age of the oldest, but svc-bank has no read that lists them, so a stuck transfer cannot be picked from a list. It can be read by id below. Those figures also count only rows created or attempted inside the window: a transfer older than the window that is still pending is in no figure at all, and the list that is needed must not be limited by a window (or must allow a long one).',
        41,
      ),
    ],
    disabledActions: [],
    sectionAction: 'pay.transfer.lookup',
    links: [],
  },
  {
    id: 'bills',
    title: 'Bill payments',
    intro: 'Bill payments across every payer, from svc-bank’s operator reads. Totals are all-time; there is no window on these.',
    reads: [payBillsFailed, payBillsSummary, payBillsVolumes],
    unavailable: [
      un(
        'pay.bills-returned',
        'List of returned bill payments, and a windowed bill summary',
        'The failed list holds status failed only, and the summary has no window, so a returned payment can be counted (under Transfer health, over the last 24 hours and 7 days) but not listed, and the volumes cannot be limited to a period.',
        42,
      ),
    ],
    disabledActions: [],
    links: [],
  },
  {
    id: 'global',
    title: 'Global sends',
    intro: 'Cross-border sends across every sender, from svc-bank’s operator reads. Totals are all-time; there is no window on these.',
    reads: [payGlobalFailed, payGlobalRecalls, payGlobalSummary, payGlobalVolumes],
    unavailable: [
      un(
        'pay.global-health',
        'Global sends in the transfer-health windows',
        'The transfer-health read covers standing orders, one-off sends and bills but not global sends, so there is no 24-hour or 7-day count, failure rate or oldest-pending age for them. The failed list also has no page marker, so only the newest 50 failures can be reached.',
        43,
      ),
    ],
    disabledActions: [],
    links: [],
  },
  {
    id: 'health',
    title: 'Transfer health',
    intro:
      'Counts of what personal transfers did in a window, from svc-bank’s own tables: standing orders, one-off sends and bill payments. Two windows are read, 24 hours and 7 days, ending when this console reads. Counts only; svc-bank gives no money total for these. An age is the oldest still-pending row among those created in the window: a transfer older than the window that is still pending is in no figure here (back-end need 41).',
    reads: [health24.standing, health24.oneOff, health24.bills, payP2pPointer, health7d.standing, health7d.oneOff, health7d.bills],
    unavailable: [
      un(
        'pay.oneoff-failures',
        'Failed one-off sends',
        'svc-bank stores a one-off send as reserved or posted only. A refused send deletes its reservation, so there is no failed count, no failure rate and no list of failed one-off sends to read.',
        40,
      ),
    ],
    disabledActions: [],
    links: [{ href: '/p2p-ops', label: 'P2P ops', why: 'P2P trades, disputes and the 24-hour dispute rate are counted there, not here.' }],
  },
  {
    id: 'actions',
    title: 'Actions',
    intro:
      'svc-bank has no operator action on a personal transfer, so none is offered here. Each is shown switched off with the reason. Jobs that run on a schedule are on Operator tools.',
    reads: [],
    unavailable: [],
    disabledActions: [
      {
        id: 'pay.standing-cancel',
        label: 'Cancel, pause or resume a standing order',
        reason:
          'svc-bank only lets the owner of a standing order cancel, pause or resume it, and refuses anyone else. It has no operator version, so a founder cannot do it for a customer.',
      },
      {
        id: 'pay.execution-retry',
        label: 'Retry one rejected standing-order execution',
        reason:
          'svc-bank has no procedure that re-runs a chosen execution. The only related control is the sweep of every due schedule, which is a treasury job on Operator tools and cannot be aimed at one failure.',
      },
      {
        id: 'pay.oneoff-reverse',
        label: 'Reverse or release a one-off send',
        reason:
          'svc-bank has no operator procedure to reverse a posted send or release a reservation, and a reversal moves money, so it would need a two-founder approval at the service that does not exist.',
      },
      {
        id: 'pay.bill-refund',
        label: 'Retry, refund or return a bill payment',
        reason:
          'svc-bank has no operator procedure that acts on one bill payment or one global send. Its operator reads for them are a summary, a failed list and one record; the only writer is the due-schedule job for recurring bills, which runs as a service job and cannot be aimed at one payment.',
      },
    ],
    links: [
      {
        href: '/tools',
        label: 'Operator tools: run due standing transfers',
        why: 'The sweep of every due standing order (bank.ops.runDueTransfers) runs as a treasury job there, with its own form.',
      },
      {
        href: '/accounts',
        label: 'Account controls',
        why: 'Restrict or restore one person’s account, with a reason, if a transfer pattern needs it.',
      },
    ],
  },
];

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

const FORBID_MINING = 'svc-mining-pool did not accept your founder session for this read (it needs admin:read).';
const FORBID_MINING_TERMS =
  'svc-mining-pool did not accept your founder session for this read (the pool terms need only a signed-in session, so this is a sign-in or connection problem, not a missing permission).';

const moreSections: readonly DeskSection[] = [
  {
    id: 'agents',
    title: 'Agents',
    intro: 'The AI agent service: which tasks it can run, on which provider and model, and at what price.',
    reads: [],
    panel: 'agents.routes',
    unavailable: [
      un(
        'agents.sessions',
        'Agent sessions: open, actions taken, spend',
        'session.open, close and log are the user’s own (agents:execute). There is no operator list of sessions.',
        21,
      ),
    ],
    disabledActions: [],
    links: [],
  },
  {
    id: 'mining',
    title: 'Mining pool',
    intro:
      'Pool terms, workers, shares and payout windows, as svc-mining-pool reports them. No window is paid today: the payout job refuses until emission is published, so a window showing "open" is expected.',
    reads: [
      {
        id: 'mining.terms',
        title: 'Pool terms',
        note: 'The fee and window size from the pool’s configuration. There is no default: an unset value is blank with its reason, not zero.',
        ...readOf(MINING_TERMS),
        plainName: 'mining pool terms',
        shape: 'record',
        columns: [
          bps('feeBps', 'Pool fee', { nullable: true }),
          text('feeReason', 'Why no fee', { nullable: true }),
          int('windowSize', 'Window size', { nullable: true }),
          text('windowSizeReason', 'Why no window size', { nullable: true }),
        ],
        emptyText: '',
        forbiddenText: FORBID_MINING_TERMS,
      },
      {
        id: 'mining.windows',
        title: 'Payout windows',
        note: 'Every window, newest first: its reward and fee as stored on the window, how many shares and how much weight it holds, and when it was paid. A blank reward or fee is blank, never zero.',
        ...readOf(MINING_OPS_WINDOWS),
        plainName: 'mining windows',
        shape: 'list',
        rowsKey: 'windows',
        idKey: 'windowId',
        columns: [
          text('windowId', 'Window'),
          text('assetId', 'Asset'),
          text('status', 'Status'),
          amount('reward', 'Reward', { nullable: true }),
          bps('feeBps', 'Fee', { nullable: true }),
          int('shareCount', 'Shares'),
          amount('totalWeight', 'Total weight', { nullable: true }),
          time('paidAt', 'Paid', { nullable: true }),
        ],
        emptyText: 'svc-mining-pool has opened no window.',
        forbiddenText: FORBID_MINING,
      },
      {
        id: 'mining.shares',
        title: 'Shares by window',
        note: 'Shares accepted and refused in each window, and the accepted weight. Refusals are counted only where the miner could be identified.',
        ...readOf(MINING_OPS_SHARES),
        plainName: 'mining shares',
        sendEmptyInput: true,
        shape: 'list',
        rowsKey: 'windows',
        idKey: 'windowId',
        columns: [
          text('windowId', 'Window'),
          int('acceptedCount', 'Accepted'),
          int('rejectedCount', 'Refused'),
          amount('acceptedWeight', 'Accepted weight', { nullable: true }),
        ],
        emptyText: 'svc-mining-pool has recorded no share in any window.',
        forbiddenText: FORBID_MINING,
      },
      {
        id: 'mining.workers',
        title: 'Workers',
        note: 'Registered workers across accounts, newest first. Registration is refused because no write permission is chosen for it, so this list is expected to be empty.',
        ...readOf(MINING_OPS_WORKERS),
        plainName: 'mining workers',
        input: { limit: 50 },
        shape: 'list',
        rowsKey: 'workers',
        idKey: 'id',
        page: 50,
        columns: [
          text('name', 'Worker'),
          time('createdAt', 'Registered'),
          text('userId', 'Account id', { detail: true }),
          text('id', 'Worker id', { detail: true }),
        ],
        emptyText: 'svc-mining-pool has no registered worker. Registration is refused until a write permission is chosen.',
        forbiddenText: FORBID_MINING,
      },
    ],
    unavailable: [
      un(
        'mining.payouts',
        'Payouts made and hashrate of the pool',
        'No window is marked paid because the payout job refuses until emission is published, and the operator reads give no hashrate (that is per account). Nothing here is estimated.',
        38,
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
      'Pools, loans, cards, ramps and business approvals, as svc-bank reports them. The one action here is an operator card freeze, which a second founder must approve. Bank money jobs stay on Operator tools.',
    sections: bankSections,
    commonSet: 'bank',
  },
  pay: {
    id: 'pay',
    module: 'pay-ops',
    endpoint: '/api/pay-ops',
    title: 'Personal Pay operations',
    intro:
      'How personal transfers are doing, from svc-bank’s operator reads: standing orders, one-off sends, bill payments and global sends, each with the time it was read. Lists lead to a record; counts say which window they cover. This desk changes nothing: svc-bank has no operator action on a personal transfer, and each one is shown switched off with the reason.',
    sections: paySections,
    commonSet: 'pay',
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
  more: {
    id: 'more',
    module: 'more-ops',
    endpoint: '/api/more-ops',
    title: 'More modules',
    intro: 'Agents and Mining. What can be read is shown; what cannot is named.',
    sections: moreSections,
  },
};

export const DESK_IDS = Object.keys(DESKS) as OpsDeskId[];

export const MINING_DESK: DeskSpec = {
  ...DESKS.more,
  title: 'Mining operations',
  intro:
    'Pool terms, payout windows, shares and workers, as svc-mining-pool reports them, each with the time it was read. This desk changes nothing: the pool has no operator action, and payouts refuse until emission is published.',
  sections: moreSections.filter((s) => s.id === 'mining'),
  commonSet: 'mining',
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
