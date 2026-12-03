import { readOf } from '@/lib/desk-read';
import { BANK_CUSTOMER_BALANCES, FORBID_BANK_OPS, type Column, type ReadSpec, type Unavailable } from '@/lib/ops-desk';
import type { KycSelfieForCompliance } from '@intafaced/contracts/identity-kyc-selfie';
import {
  IDENTITY_DEVELOPER_SUPPORT_CALLS,
  IDENTITY_DEVELOPER_SUPPORT_KEYS,
} from '@intafaced/contracts/identity-developer-support-procedures';
import type { CustomerTab } from './tabs';
import {
  IDENTITY_KYC_HISTORY_FOR,
  IDENTITY_KYC_SELFIE_LIST_FOR,
  IDENTITY_KYC_LIST_DOCUMENTS,
} from '@intafaced/contracts/identity-kyc-procedures';
import {
  PAY_FOUNDER_ADMIN_DEPOSIT_FREEZES_ADDRESSES,
  PAY_FOUNDER_ADMIN_DEPOSIT_FREEZES_HISTORY,
  PAY_FOUNDER_ADMIN_DEPOSIT_TRAVEL_RULE_LIST,
} from '@intafaced/contracts/pay-founder-admin-procedures';
import { BANK_OPS_CUSTOMER_PARTNER_BALANCES, BANK_OPS_CUSTOMER_TRANSFERS } from '@intafaced/contracts/bank-ops-procedures';
import { SUPPORT_LIST_ALL } from '@intafaced/contracts/support-list-queue-procedures';
import { TRADE_ADMIN_CUSTOMER_ORDERS, TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS } from '@intafaced/contracts/trade-admin-procedures';
import { TRADE_ACCOUNT_CONTROLS_HISTORY } from '@intafaced/contracts/trade-account-controls-procedures';
import { BANK_OPS_CUSTOMER_CARDS } from '@intafaced/contracts/bank-ops-3-procedures';

export {
  CUSTOMER_TABS,
  INDICATOR_STRIP,
  RECORD_SOURCE_UNWIRED,
  RISK_CARD,
  TAB_LABELS,
  customerId,
  customerTab,
  requestIdQuery,
  type CustomerTab,
} from './tabs';

/**
 * One customer's record across money, trade, pay, cards, documents and tickets (OPS-founder-01, ops-console-founder-002), at
 * `/accounts/:userId`. Each tab reads the owning service's own operator read for this one account, as the signed-in founder,
 * and each read loads or refuses on its own: one service down refuses its own block, never the tab beside it.
 *
 * The spec puts the fan-out in svc-ops (`ops.customers.get`); svc-ops has no such read yet, so the console makes the same reads
 * itself, through contracts and svc-edge. A later svc-ops read can replace `tabReads` without changing the page.
 *
 * What no service can answer for one account is listed per tab with the reason, never left out or shown as empty.
 */

const col = (key: string, label: string, kind: Column['kind'], extra: Partial<Column> = {}): Column => ({ key, label, kind, ...extra });

const CONTROL_HISTORY_LIMIT = 50;
const DOCUMENT_LIMIT = 50;
/** identity's own cap on one selfie list (`kyc.selfie.listFor`, max 50). */
const SELFIE_LIMIT = 50;
/** How many of a person's KYC cases are read: identity's own ceiling for one read. */
const KYC_CASE_LIMIT = 200;
const SELFIE_STATUS_WORDS: Record<KycSelfieForCompliance['status'], string> = {
  provided: 'Waiting for a person to compare it',
  accepted: 'Accepted',
  rejected: 'Rejected',
};
const SELFIE_VIA_WORDS: Record<KycSelfieForCompliance['via'], string> = {
  this_device: 'The device the person verified on',
  handoff: 'A phone, through a one-time link',
};
const SELFIE_CHECK_WORDS: Record<KycSelfieForCompliance['captureCheck'], string> = {
  not_checked: 'None ran: no automatic liveness or face-match check; a person compares the photo with the ID',
};

/** This account's trading-control history: every restrict or restore attempt, newest first, as svc-trade logged it. */
function tradeControlHistory(userId: string): ReadSpec {
  return {
    id: 'trade.controls',
    title: 'Trading restrictions',
    note: 'Every restrict or restore of this account’s trading that svc-trade logged, with its outcome. Changing it is on Account controls, with a second founder.',
    plainName: 'svc-trade’s restriction history',
    ...readOf(TRADE_ACCOUNT_CONTROLS_HISTORY),
    input: { target: { area: 'trading', userId }, limit: CONTROL_HISTORY_LIMIT },
    shape: 'list',
    idKey: 'auditId',
    page: CONTROL_HISTORY_LIMIT,
    columns: [
      col('occurredAt', 'When', 'time'),
      col('action', 'Asked for', 'text'),
      col('outcome', 'Outcome', 'text'),
      col('auditId', 'Audit id', 'text', { detail: true }),
    ],
    emptyText: 'svc-trade has no restriction logged for this account: it has never been restricted or restored here.',
    forbiddenText:
      'svc-trade did not accept your founder session for this read (account controls need an enabled founder with a confirmed second factor).',
  };
}

/** svc-trade's cap on one page of a customer's orders (`admin.customerOrders`, max 200). */
const ORDER_LIMIT = 200;

/**
 * This account's orders, newest first, as svc-trade holds them (`admin.customerOrders`, J-ops-console-02 #3): what the
 * customer's own order list shows, narrowed to market, side, type, status, quantity, filled and limit price. svc-trade
 * writes an audit row for every read before it answers.
 */
function customerOrders(userId: string): ReadSpec {
  return {
    id: 'trade.orders',
    title: 'Orders',
    note: 'Every order this account placed, newest first, as svc-trade holds it now: market, side, type, status, how much was asked and how much filled, up to the newest 200. svc-trade records that you read this account’s orders before it answers.',
    plainName: 'svc-trade’s orders for this account',
    ...readOf(TRADE_ADMIN_CUSTOMER_ORDERS),
    input: { userId, limit: ORDER_LIMIT },
    shape: 'list',
    rowsKey: 'orders',
    idKey: 'orderId',
    page: ORDER_LIMIT,
    columns: [
      col('createdAt', 'Placed', 'time'),
      col('symbol', 'Market', 'text'),
      col('side', 'Side', 'text'),
      col('type', 'Type', 'text'),
      col('status', 'Status', 'text'),
      col('qty', 'Amount', 'amount'),
      col('filledQty', 'Filled', 'amount'),
      col('limitPrice', 'Limit price', 'amount', { nullable: true }),
      col('rejectCode', 'Refused with', 'code', { nullable: true, detail: true }),
      col('recoveryRequired', 'Needs recovery', 'bool', { detail: true }),
      col('orderId', 'Order id', 'text', { detail: true }),
    ],
    emptyText: 'svc-trade holds no order for this account: it has never placed one.',
    forbiddenText:
      'svc-trade did not accept your session for this read (one customer’s orders need the operator read permission admin:read and the customer lookup permission support:lookup).',
  };
}

/**
 * This account's orders on its own venue accounts, newest first, as the venue keeps them (`admin.venueAccounts.orders`,
 * J-ops-console-02 #3): on the launch model a customer's orders are the venue's, placed from their own venue account
 * through our door, and INTAFACED holds none of them. svc-trade records that you read them before it asks the venue.
 */
function customerVenueOrders(userId: string): ReadSpec {
  return {
    id: 'trade.venue-orders',
    title: 'Orders on the venue',
    note: 'Every order on the venue accounts this customer’s own wallet signed for through INTAFACED, newest first, as the venue keeps it now: market, side, type, status, how much was asked and how much filled, up to the newest 200. INTAFACED holds none of it. svc-trade records that you read this account’s venue orders before it asks the venue.',
    plainName: 'svc-trade’s venue orders for this account',
    ...readOf(TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS),
    input: { userId, limit: ORDER_LIMIT },
    shape: 'list',
    rowsKey: 'orders',
    anonymousRows: true,
    page: ORDER_LIMIT,
    columns: [
      col('placedAt', 'Placed', 'time'),
      col('symbol', 'Market', 'text'),
      col('side', 'Side', 'text'),
      col('type', 'Type', 'text'),
      col('status', 'Status', 'text'),
      col('amount', 'Amount', 'amount'),
      col('filled', 'Filled', 'amount'),
      col('price', 'Limit price', 'amount'),
      col('owner', 'Venue account', 'text'),
      col('venueClientOrderId', 'Venue client order id', 'text', { nullable: true, detail: true }),
      col('venueOrderId', 'Venue order id', 'text', { nullable: true, detail: true }),
      col('averagePrice', 'Average fill price', 'amount', { nullable: true, detail: true }),
    ],
    emptyText:
      'The venue holds no order on this account’s venue accounts: it has placed none through INTAFACED, or signed for no venue account.',
    forbiddenText:
      'svc-trade did not accept your session for this read (one customer’s venue orders need the operator read permission admin:read).',
    refusals: {
      'trade.user_venue_off': 'svc-trade’s door to the venue is off on this deployment, so no venue order can be read for anyone.',
      'trade.venue.not_offered': 'The venue publishes no order history, so svc-trade cannot list this account’s venue orders.',
    },
  };
}

/**
 * This account's spending balances as the partner bank holding its money reports them (`ops.customerPartnerBalances`): on
 * the launch model a customer's bank money is at the partner, never on our ledger, so the ledger's balances above hold none
 * of it. svc-bank logs that you read them before it reads.
 */
function customerPartnerBalances(userId: string): ReadSpec {
  return {
    id: 'bank.customer-partner-balances',
    title: 'Balances at the partner bank',
    note: 'The customer’s spending balances as the partner bank holding their money reports them, each with the partner’s name and as-of time: the same figures the customer’s own spaces show. A figure the partner has not reported refuses by name; ledger figures are never mixed in.',
    plainName: 'svc-bank’s partner balances for this account',
    ...readOf(BANK_OPS_CUSTOMER_PARTNER_BALANCES),
    input: { userId },
    shape: 'list',
    rowsKey: 'spaces',
    idKey: 'spaceId',
    columns: [
      col('assetId', 'Coin', 'text'),
      col('name', 'Space', 'text'),
      col('kind', 'Kind', 'text'),
      col('balance', 'Balance', 'amount'),
      col('source', 'Reported by', 'text'),
      col('state', 'Figure', 'text', { words: { known: 'Current', stale: 'Stale' } }),
      col('asOf', 'As of', 'time', { detail: true }),
      col('spaceId', 'Space id', 'text', { detail: true }),
    ],
    emptyText: 'No partner bank holds money for this customer: their bank money, if any, is on the ledger above.',
    forbiddenText: FORBID_BANK_OPS,
    refusals: {
      'bank.ops_audit_unavailable':
        'svc-bank could not record that you asked, so it read nothing. It writes that record before it reads any figure, and refuses when it cannot.',
      'bank.partner_balance_not_known': 'The partner bank has not reported a figure for one of this customer’s spaces, so none is shown.',
    },
  };
}

/** svc-bank's cap on one page of a customer's payments (`ops.customerTransfers`, max 200). */
const TRANSFER_LIMIT = 200;

/** This account's payments to and from other people, newest first, as svc-bank holds them (`ops.customerTransfers`). */
function customerTransfers(userId: string): ReadSpec {
  return {
    id: 'pay.payments',
    title: 'Payments sent and received',
    note: 'Every payment this account sent to or received from another person, newest first, as svc-bank holds it now: which way it went, the other person’s account id, the amount and coin, and whether it posted to the ledger, up to the newest 200. No note, reference or handle is read. svc-bank logs that you read this account’s payments before it reads them.',
    plainName: 'svc-bank’s payments for this account',
    ...readOf(BANK_OPS_CUSTOMER_TRANSFERS),
    input: { userId, limit: TRANSFER_LIMIT },
    shape: 'list',
    rowsKey: 'transfers',
    idKey: 'id',
    page: TRANSFER_LIMIT,
    columns: [
      col('createdAt', 'When', 'time'),
      col('direction', 'Sent or received', 'text', { words: { sent: 'Sent', received: 'Received' } }),
      col('counterpartyUserId', 'Other person’s account id', 'text'),
      col('amount', 'Amount', 'amount'),
      col('assetId', 'Coin', 'text'),
      col('status', 'Status', 'text', { words: { posted: 'Posted', reserved: 'Reserved, not posted yet' } }),
      col('ledgerTxId', 'Ledger transaction', 'text', { nullable: true, detail: true }),
      col('id', 'Payment id', 'text', { detail: true }),
    ],
    emptyText: 'svc-bank holds no payment to or from this account: it has never sent or received one.',
    forbiddenText: FORBID_BANK_OPS,
    refusals: {
      'bank.ops_audit_unavailable':
        'svc-bank could not record that you asked, so it read nothing. It writes that record before it reads any payment, and refuses when it cannot.',
    },
  };
}

/** svc-support's queue page asked for when finding one account's requests (`listAll`, max 500). */
const TICKET_LIMIT = 200;

/**
 * This account's support requests, newest first: svc-support's staff queue searched by the account id, keeping only the
 * requests this account itself opened (a request that merely mentions the id is left out).
 */
function customerTickets(userId: string): ReadSpec {
  return {
    id: 'tickets.list',
    title: 'Support requests from this account',
    note: 'Every support request this account opened, newest first, as svc-support’s staff queue holds it: subject, topic and status. Searched by the account id in the newest 200 requests the queue finds for it; open the request on the Support desk to read or answer it.',
    plainName: 'svc-support’s requests for this account',
    ...readOf(SUPPORT_LIST_ALL),
    input: { limit: TICKET_LIMIT, q: userId },
    rowsWhere: { key: 'userId', equals: userId },
    shape: 'list',
    idKey: 'id',
    page: TICKET_LIMIT,
    columns: [
      col('createdAt', 'Opened', 'time'),
      col('subject', 'Subject', 'text'),
      col('category', 'Topic', 'text'),
      col('status', 'Status', 'text'),
      col('updatedAt', 'Last change', 'time', { detail: true }),
      col('id', 'Request id', 'text', { detail: true }),
    ],
    emptyText: 'svc-support holds no request from this account: it has never opened one.',
    forbiddenText:
      'svc-support did not accept your session for this read (its staff queue needs the support operator permission support:ops).',
  };
}

function allowlistRead(id: string, title: string, procedure: string, note: string, columns: readonly Column[], userId: string): ReadSpec {
  return {
    id,
    title,
    note,
    module: 'pay',
    plainName: `svc-pay’s ${title.toLowerCase()}`,
    procedure,
    input: { userId },
    shape: 'record',
    columns,
    emptyText: 'svc-pay holds no setting for this account.',
    forbiddenText: 'svc-pay did not accept your founder session for this read (the withdrawal allowlist reads are for enabled founders).',
  };
}

const FREEZE_HISTORY_LIMIT = 50;

/** The account's deposit addresses with any compliance freeze (W-compliance-notices-03). Open a row to freeze or lift it. */
function depositAddresses(userId: string): ReadSpec {
  return {
    id: 'money.deposit-addresses',
    title: 'Deposit addresses',
    note: 'Every deposit address svc-pay issued to this account, and whether compliance froze it. A deposit to a frozen address that is not credited yet is on hold and is never credited until a second founder lifts the freeze. Open a row to freeze it, or to ask for the lift.',
    plainName: 'svc-pay’s deposit addresses',
    ...readOf(PAY_FOUNDER_ADMIN_DEPOSIT_FREEZES_ADDRESSES),
    input: { userId },
    shape: 'list',
    idKey: 'id',
    columns: [
      col('assetId', 'Coin', 'text'),
      col('networkId', 'Network', 'text'),
      col('address', 'Address', 'text'),
      col('frozen', 'Frozen', 'bool'),
      col('held', 'Deposits on hold', 'int'),
      col('freezeReason', 'Why frozen', 'text', { nullable: true }),
      col('frozenAt', 'Frozen at', 'time', { nullable: true }),
      col('frozenBy', 'Frozen by', 'text', { nullable: true, detail: true }),
      col('expiresAt', 'Expires', 'time', { nullable: true, detail: true }),
      col('freezeId', 'Freeze id', 'text', { nullable: true, detail: true }),
      col('userId', 'Account id', 'text', { detail: true }),
    ],
    rowAction: 'pay.deposit_address',
    emptyText: 'svc-pay has issued no deposit address to this account: it has never opened Deposit for a coin.',
    forbiddenText: 'svc-pay did not accept your founder session for this read (deposit address freezes are for enabled founders).',
  };
}

/** Every freeze placed on the account's deposit addresses, open and lifted, newest first, with who froze, approved and lifted it. */
function depositFreezeHistory(userId: string): ReadSpec {
  return {
    id: 'money.deposit-freezes',
    title: 'Deposit address freezes',
    note: 'Every compliance freeze on this account’s deposit addresses, newest first: who placed it and why, and for a lifted one who lifted it, which founder approved, and why.',
    plainName: 'svc-pay’s deposit address freezes',
    ...readOf(PAY_FOUNDER_ADMIN_DEPOSIT_FREEZES_HISTORY),
    input: { userId, limit: FREEZE_HISTORY_LIMIT },
    shape: 'list',
    idKey: 'id',
    page: FREEZE_HISTORY_LIMIT,
    columns: [
      col('frozenAt', 'Frozen at', 'time'),
      col('networkId', 'Network', 'text'),
      col('address', 'Address', 'text'),
      col('reason', 'Why frozen', 'text'),
      col('frozenBy', 'Frozen by', 'text'),
      col('unfrozenAt', 'Lifted at', 'time', { nullable: true }),
      col('unfrozenBy', 'Lifted by', 'text', { nullable: true }),
      col('unfreezeApprover', 'Approved by', 'text', { nullable: true }),
      col('unfreezeReason', 'Why lifted', 'text', { nullable: true, detail: true }),
      col('id', 'Freeze id', 'text', { detail: true }),
    ],
    emptyText: 'No deposit address of this account has ever been frozen.',
    forbiddenText: 'svc-pay did not accept your founder session for this read (deposit address freezes are for enabled founders).',
  };
}

const TRAVEL_RULE_LIMIT = 50;

/** Deposits held for the inbound travel rule (W-deposit-07). Open a row to wait on the sending platform or to release it. */
function depositTravelRule(userId: string): ReadSpec {
  return {
    id: 'money.deposit-travel-rule',
    title: 'Deposits held for the travel rule',
    note: 'Every deposit of this account at or above the owner’s inbound travel-rule threshold, newest first. It is not credited while held. The depositor declares where it came from (sealed in svc-pay, never shown here); a founder releases it, and svc-pay credits it once. A wait on the sending platform that runs out leaves it held.',
    plainName: 'svc-pay’s travel-rule holds',
    ...readOf(PAY_FOUNDER_ADMIN_DEPOSIT_TRAVEL_RULE_LIST),
    input: { userId, limit: TRAVEL_RULE_LIMIT },
    shape: 'list',
    idKey: 'depositId',
    page: TRAVEL_RULE_LIMIT,
    columns: [
      col('openedAt', 'Held since', 'time'),
      col('assetId', 'Coin', 'text'),
      col('amount', 'Amount', 'amount'),
      col('threshold', 'Threshold', 'amount'),
      col('state', 'State', 'text'),
      col('walletType', 'Sent from', 'text', { nullable: true }),
      col('declaredAt', 'Declared at', 'time', { nullable: true }),
      col('waitDeadline', 'Wait ends', 'time', { nullable: true }),
      col('lastActor', 'Last step by', 'text'),
      col('lastReason', 'Last reason', 'text', { nullable: true, detail: true }),
      col('requiredFields', 'Fields asked', 'list', { detail: true }),
      col('networkId', 'Network', 'text', { detail: true }),
      col('txHash', 'Transaction', 'text', { detail: true }),
      col('ruleVersion', 'Rule version', 'int', { detail: true }),
      col('depositId', 'Deposit id', 'text', { detail: true }),
    ],
    rowAction: 'pay.deposit_travel_rule',
    emptyText: 'No deposit of this account has been held for the travel rule.',
    forbiddenText: 'svc-pay did not accept your founder session for this read (travel-rule holds are for enabled founders).',
  };
}

/** svc-bank's cap on one page of cards (`ops.customerCards`, max 200). */
const CARD_LIMIT = 200;
const CARD_STATUS_WORDS: Readonly<Record<string, string>> = {
  active: 'Active',
  inactive: 'Issued, not activated yet',
  frozen: 'Frozen',
  closed: 'Closed',
};

/** The account's cards, every status (a closed one included), newest first, up to svc-bank's 200 (J-ops-console-04 #7). */
function customerCards(userId: string): ReadSpec {
  return {
    id: 'cards.list',
    title: 'Cards issued to this account',
    note: 'The cards svc-bank issued to this account, newest first, in every status, closed ones included, as svc-bank holds it now: up to the newest 200 in one read. When 200 are shown, older cards may exist and are not shown here. A simulated card is the test card simulator: no real card exists. No card number, security code, PIN or shipping address is read here; svc-bank logs that you read this account’s cards before it reads them.',
    plainName: 'svc-bank’s cards for this account',
    ...readOf(BANK_OPS_CUSTOMER_CARDS),
    input: { userId, limit: CARD_LIMIT },
    shape: 'list',
    rowsKey: 'cards',
    idKey: 'id',
    page: CARD_LIMIT,
    columns: [
      col('id', 'Card id', 'text'),
      col('status', 'Status', 'text', { words: CARD_STATUS_WORDS }),
      col('cardType', 'Type', 'text'),
      col('panTail', 'Last four', 'text'),
      col('assetId', 'Draws on', 'text'),
      col('simulated', 'Simulated (no real card)', 'bool'),
      col('perAuthorizationLimit', 'Per payment limit', 'amount'),
      col('settlementAssetId', 'Charged in', 'text', { detail: true }),
      col('issuer', 'Programme', 'text', { detail: true }),
      col('dailyLimit', 'Daily limit', 'amount', { nullable: true, detail: true }),
      col('monthlyLimit', 'Monthly limit', 'amount', { nullable: true, detail: true }),
      col('cashLimit', 'Cash limit', 'amount', { nullable: true, detail: true }),
      col('cashbackBps', 'Cashback', 'bps', { detail: true }),
      col('online', 'Online payments', 'bool', { detail: true }),
      col('contactless', 'Contactless', 'bool', { detail: true }),
      col('atm', 'Cash machines', 'bool', { detail: true }),
      col('abroad', 'Abroad', 'bool', { detail: true }),
      col('usesAllowed', 'Payments before it closes itself', 'int', { nullable: true, detail: true }),
      col('designId', 'Design', 'text', { nullable: true, detail: true }),
      col('deliverySpeed', 'Delivery speed', 'text', { nullable: true, detail: true }),
      col('replacesCardId', 'Replaces card id', 'text', { nullable: true, detail: true }),
      col('replacedByCardId', 'Replaced by card id', 'text', { nullable: true, detail: true }),
    ],
    emptyText: 'svc-bank has issued no card to this account: it has never been issued or ordered one.',
    forbiddenText: FORBID_BANK_OPS,
    refusals: {
      'bank.ops_audit_unavailable':
        'svc-bank could not record that you asked, so it read nothing. It writes that record before it reads any card, and refuses when it cannot.',
      'bank.cards_list_limit_unset':
        'svc-bank refused the read because no page size was sent. This console always sends one; this is a fault in the console.',
    },
  };
}

/**
 * Identity's document list for one account (`kyc.listDocuments`), each row with the status of the verification it is
 * attached to, and the two-founder request that opens one in the KYC document viewer. With `recordId`, only the documents
 * attached to that verification: the KYC case detail lists its own documents from the same read, with the same viewer.
 */
export function identityDocumentsRead(userId: string, recordId?: string): ReadSpec {
  return {
    id: 'identity.documents',
    title: 'Identity documents',
    note: 'Every document identity’s vault holds for this account, newest first: what it is, when it was stored, and the status of the verification it is attached to. Only the description is read here; open a row to ask a second founder to approve opening its contents.',
    plainName: 'identity’s document vault',
    ...readOf(IDENTITY_KYC_LIST_DOCUMENTS),
    input: { userId, limit: DOCUMENT_LIMIT },
    ...(recordId === undefined ? {} : { rowsWhere: { key: 'reviewRecordId', equals: recordId } }),
    shape: 'list',
    idKey: 'id',
    page: DOCUMENT_LIMIT,
    columns: [
      col('createdAt', 'Stored', 'time'),
      col('contentType', 'Type', 'text'),
      col('reviewStatus', 'Status', 'text'),
      col('byteLength', 'Size (bytes)', 'int'),
      col('storedBy', 'Stored by', 'text', { nullable: true }),
      col('reviewTier', 'Verification level', 'text', { nullable: true, detail: true }),
      col('reviewRecordId', 'Verification id', 'text', { nullable: true, detail: true }),
      col('id', 'Document id', 'text', { detail: true }),
    ],
    rowAction: 'identity.kyc_document.open',
    emptyText: 'Identity’s vault holds no document for this account: none has been uploaded or stored for it.',
    forbiddenText:
      'Identity did not accept your founder session for this read (the document list is for an enabled founder with the compliance permission and a second factor).',
    refusals: {
      'kyc_doc.unwired':
        'Identity’s document vault is switched off on this deployment: its encryption key (IDENTITY_KYC_DOC_KEY) is not set, so no document can be stored or listed for anyone.',
      'kyc_doc.reviews_unwired':
        'Identity’s document vault is on, but its lookup of the verification each document is attached to is not wired, so it refuses the list rather than show every document as not attached.',
    },
  };
}

/**
 * Identity's KYC cases of one person (`kyc.historyFor`), newest first: each request and what was decided on it. With `caseId`,
 * that one case, for its detail page.
 */
export function kycCasesRead(userId: string, caseId?: string): ReadSpec {
  return {
    id: caseId === undefined ? 'identity.kyc-cases' : 'identity.kyc-case',
    title: 'Verification cases',
    note: 'Each identity verification this person asked for, newest first, as identity holds it: the level, the state and when it was decided. Open a case to see its documents.',
    plainName: 'identity’s verification cases',
    ...readOf(IDENTITY_KYC_HISTORY_FOR),
    input: { userId, limit: KYC_CASE_LIMIT },
    shape: 'list',
    rowsKey: 'cases',
    idKey: 'id',
    ...(caseId === undefined ? {} : { rowsWhere: { key: 'id', equals: caseId } }),
    page: KYC_CASE_LIMIT,
    columns: [
      col('submittedAt', 'Asked', 'time'),
      col('tier', 'Level', 'text'),
      col('state', 'State', 'text'),
      col('screeningHeld', 'Held on screening match', 'bool'),
      col('decidedAt', 'Decided', 'time', { nullable: true }),
      col('jurisdiction', 'Jurisdiction', 'text', { detail: true }),
      col('recordId', 'Verification id', 'text', { detail: true }),
      col('id', 'Case id', 'text', { detail: true }),
    ],
    rowAction: 'identity.kyc.approve',
    emptyText: 'This person has asked for no identity verification.',
    forbiddenText:
      'Identity did not accept your founder session for this read (verification cases are for an enabled founder with the compliance permission).',
  };
}

const DEVELOPER_KEY_LIMIT = 50;
const DEVELOPER_CALL_LIMIT = 50;

/**
 * The Developer API tab (J-developer-17, DV-errors-02, DV-keys-06): this account's API keys, and its keys' calls, newest first.
 * A request id the customer gives narrows the calls to that one call; one no key of this account made (another account's
 * included) is refused not found. A call shows what was called, the status, the typed error code the reply carried and
 * whether it came from outside the key's IP list: never a body, a header value or a secret.
 */
function developerReads(userId: string, requestId: string | undefined): ReadSpec[] {
  const keys: ReadSpec = {
    ...readOf(IDENTITY_DEVELOPER_SUPPORT_KEYS),
    id: 'identity.developer-keys',
    title: 'API keys',
    note: 'Every API key of this account, newest first, as its owner’s own list shows it: name, prefix, permissions, IP list and whether it still works. Never the key itself, its hash or its signing secret.',
    plainName: 'identity’s API keys',
    input: { userId, limit: DEVELOPER_KEY_LIMIT },
    shape: 'list',
    rowsKey: 'keys',
    idKey: 'id',
    page: DEVELOPER_KEY_LIMIT,
    columns: [
      col('name', 'Name', 'text'),
      col('prefix', 'Prefix', 'text'),
      col('mode', 'Mode', 'text'),
      col('revoked', 'Revoked', 'bool'),
      col('lastUsedAt', 'Last used', 'time', { nullable: true }),
      col('createdAt', 'Created', 'time', { detail: true }),
      col('expiresAt', 'Ends', 'time', { nullable: true, detail: true }),
      col('revokedAt', 'Revoked at', 'time', { nullable: true, detail: true }),
      col('revokedBy', 'Revoked by', 'text', { nullable: true, detail: true }),
      col('kind', 'Kind', 'text', { detail: true }),
      col('id', 'Key id', 'text', { detail: true }),
    ],
    emptyText: 'This account has no API key: it has never made one.',
    forbiddenText:
      'Identity did not accept your session for this read (a customer’s API keys are for staff with the support lookup permission).',
  };
  const calls: ReadSpec = {
    ...readOf(IDENTITY_DEVELOPER_SUPPORT_CALLS),
    id: 'identity.developer-calls',
    title: requestId === undefined ? 'API calls' : `API call ${requestId}`,
    note: 'Calls this account’s keys made, newest first, as the front door answered them: what was called, the status, the typed error code the reply carried and whether the caller was outside the key’s IP list. Never a body, a header value or a key.',
    plainName: 'identity’s API call log',
    input: { userId, limit: DEVELOPER_CALL_LIMIT, ...(requestId === undefined ? {} : { requestId }) },
    shape: 'list',
    rowsKey: 'calls',
    idKey: 'requestId',
    page: DEVELOPER_CALL_LIMIT,
    columns: [
      col('at', 'When', 'time'),
      col('requestId', 'Request id', 'text'),
      col('keyName', 'Key', 'text'),
      col('method', 'Method', 'text'),
      col('path', 'Path', 'text'),
      col('status', 'Status', 'int'),
      col('errorCode', 'Error code', 'code', { nullable: true }),
      col('outsideIpList', 'Outside IP list', 'bool'),
      col('keyPrefix', 'Key prefix', 'text', { detail: true }),
      col('keyId', 'Key id', 'text', { detail: true }),
    ],
    emptyText: 'This account’s keys have made no call.',
    forbiddenText:
      'Identity did not accept your session for this read (a customer’s API calls are for staff with the support lookup permission).',
    refusals: {
      'identity.developer_request_not_found':
        'Not found: no call by this account’s keys has this request id. Check the id with the customer; a request id another account’s key made is not shown here.',
    },
  };
  return [keys, calls];
}

export interface CustomerTabPlan {
  readonly reads: readonly ReadSpec[];
  /** What this tab cannot show for one account, and why. */
  readonly unwired: readonly Unavailable[];
}

const un = (id: string, label: string, reason: string): Unavailable => ({ id, label, reason, need: null });

/** What a tab reads for `userId`, and what it says it cannot read. */
export function tabPlan(tab: CustomerTab, userId: string, query: { readonly requestId?: string } = {}): CustomerTabPlan {
  switch (tab) {
    case 'developer':
      return {
        reads: developerReads(userId, query.requestId),
        unwired: [
          un(
            'developer.bodies',
            'Request and reply bodies',
            'Identity keeps no body, header value or message of an API call, on purpose: a body can hold a secret. The error code above is what the reply named; ask the customer for the rest, never their key or signing secret.',
          ),
        ],
      };
    case 'money':
      return {
        reads: [
          { ...BANK_CUSTOMER_BALANCES, input: { userId } },
          customerPartnerBalances(userId),
          depositAddresses(userId),
          depositFreezeHistory(userId),
          depositTravelRule(userId),
        ],
        unwired: [
          un(
            'money.deposits',
            'Each deposit and withdrawal of this account',
            'svc-pay has no operator read that lists one customer’s deposits or withdrawals one by one. How many deposits a freeze holds is on Deposit addresses; the entries behind each coin are on the Bank desk’s customer balances.',
          ),
        ],
      };
    case 'trade':
      return {
        reads: [customerOrders(userId), customerVenueOrders(userId), tradeControlHistory(userId)],
        unwired: [
          un(
            'trade.fills',
            'Each fill, its price and fee',
            'svc-trade has no operator read of one customer’s fills: the orders above show how much of each order filled, and the price and fee of each fill answer only the signed-in owner.',
          ),
          un('trade.positions', 'Positions and margin', 'svc-trade has no operator read of one customer’s positions or margin.'),
        ],
      };
    case 'pay':
      return {
        reads: [
          customerTransfers(userId),
          allowlistRead(
            'pay.allowlist-mode',
            'Withdrawal allowlist',
            'founderAdmin.allowlist.mode',
            'Whether this account may withdraw crypto only to addresses on its allowlist, as svc-pay holds it now.',
            [col('enabled', 'Allowlist-only withdrawals', 'bool'), col('setAt', 'Set', 'time', { nullable: true })],
            userId,
          ),
          allowlistRead(
            'pay.allowlist-policy',
            'One-time sends policy',
            'founderAdmin.allowlist.policy',
            'Whether one send to an unlisted address is allowed while allowlist-only is on, and up to what amount.',
            [
              col('enabled', 'One-time sends allowed', 'bool'),
              col('assetId', 'Coin', 'text', { nullable: true }),
              col('maxAmount', 'Largest one-time send', 'amount', { nullable: true }),
              col('setAt', 'Set', 'time', { nullable: true }),
            ],
            userId,
          ),
        ],
        unwired: [
          un(
            'pay.checkouts',
            'Payments to merchants at checkout',
            'svc-pay has no operator read that lists one customer’s checkout payments; its payment reads answer only the signed-in owner or a merchant.',
          ),
        ],
      };
    case 'cards':
      return {
        reads: [customerCards(userId)],
        unwired: [
          un(
            'cards.payments',
            'Card payments of this account',
            'svc-bank has no operator read that lists one customer’s card payments: its card payment list answers only the signed-in owner, and its staff read of a card payment goes by one payment’s id.',
          ),
        ],
      };
    case 'documents':
      return {
        reads: [
          identityDocumentsRead(userId),
          kycCasesRead(userId),
          {
            id: 'identity.selfies',
            title: 'Selfies',
            note: 'Every selfie this account sent for comparison with its ID photo, newest first: how it was taken, its status and when it was decided. No automatic liveness or face-match check runs on a selfie: a person compares it. The selfie’s photo is the document named in its row; open that document above to compare. A selfie that waits can be accepted or rejected here, with a second founder’s approval.',
            plainName: 'identity’s selfie step',
            ...readOf(IDENTITY_KYC_SELFIE_LIST_FOR),
            input: { userId, limit: SELFIE_LIMIT },
            shape: 'list',
            rowsKey: 'selfies',
            idKey: 'id',
            page: SELFIE_LIMIT,
            columns: [
              col('createdAt', 'Taken', 'time'),
              col('status', 'Status', 'text', { words: SELFIE_STATUS_WORDS }),
              col('via', 'Taken on', 'text', { words: SELFIE_VIA_WORDS }),
              col('decidedAt', 'Decided', 'time', { nullable: true }),
              col('captureCheck', 'Automatic check', 'text', { detail: true, mustBe: 'not_checked', words: SELFIE_CHECK_WORDS }),
              col('documentId', 'Photo document id', 'text', { detail: true }),
              col('id', 'Selfie id', 'text', { detail: true }),
            ],
            rowAction: 'identity.kyc_selfie.decide',
            emptyText: 'This account has sent no selfie.',
            forbiddenText:
              'Identity did not accept your founder session for this read (the selfie list is for an enabled founder with the compliance permission).',
            refusals: {
              'kyc.selfie_unconfigured':
                'Identity’s selfie step is switched off on this deployment, so no selfie can be taken or listed for anyone.',
            },
          },
        ],
        unwired: [
          un(
            'documents.decisions',
            'Document decisions and requests',
            'Identity keeps no accept, reject or request-again decision per document, and no request to the customer for a new one (OPS-cases-07). A document’s status above is the review of the verification it is attached to; review decisions are on the Identity desk’s case queue.',
          ),
        ],
      };
    case 'tickets':
      return {
        reads: [customerTickets(userId)],
        unwired: [
          un(
            'tickets.thread',
            'Each request’s messages',
            'svc-support reads a request’s messages by request id, for the request’s own workspace; this tab lists the requests and does not open each thread. Open the request on the Support desk to read it.',
          ),
        ],
      };
  }
}
