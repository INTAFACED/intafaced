/**
 * The ledger object lookup on the console (J-ops-console-03, OPS-rules-monitoring-12): one booked transaction by its id,
 * or the transaction a business key booked. Plain data and parsers, safe in server and browser code.
 *
 * svc-ledger answers as the founder (`admin:read` with a second factor, owner decision 2026-10-23) and records the lookup
 * under the founder before it reads. Amounts stay decimal strings end to end: nothing here turns money into a number.
 */

/** Any UUID, as svc-edge and svc-ledger check it (zod `uuid()`), so no id the ledger accepts is refused here. */
export const LOOKUP_TX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LOOKUP_KEY_MAX = 512;
const DECIMAL = /^-?\d+(\.\d{1,18})?$/;

export interface LedgerPosting {
  readonly entryId: string;
  readonly accountId: string;
  readonly assetId: string;
  readonly direction: 'debit' | 'credit';
  /** Where the value came from (`source`, a credit in this book) or went (`destination`, a debit), as svc-ledger says. */
  readonly side: 'source' | 'destination';
  /** Decimal string, as svc-ledger booked it. */
  readonly amount: string;
  /** The account's balance before and after this posting, decimal strings. */
  readonly balanceBefore: string;
  readonly balanceAfter: string;
}

/**
 * Where a transaction sits in the ledger's log and what the ledger recorded when it booked it: the log sequence, the
 * database time of the booking (when its database transaction began), the reference the request carried, and the
 * `tx.posted` event record.
 */
export interface LedgerBooking {
  readonly seq: string;
  readonly bookedAt: string | null;
  readonly reference: string | null;
  readonly event: {
    readonly id: string;
    readonly subject: string;
    readonly recordedAt: string;
    readonly publishedAt: string | null;
  } | null;
}

export interface LedgerTransaction {
  readonly txId: string;
  readonly businessKey: string;
  readonly module: string;
  readonly reason: string;
  readonly postedAt: string;
  readonly hash: string;
  readonly previousHash: string | null;
  readonly booking: LedgerBooking;
  readonly postings: readonly LedgerPosting[];
  /** The operator reversal that reversed this transaction, or null (OPS-ledger-desk-02: a transaction is reversed once). */
  readonly reversedBy: string | null;
  /** When this transaction is an operator reversal: the transaction it reverses; otherwise null. */
  readonly reverses: string | null;
}

export type LedgerLookupAnswer =
  { readonly found: true; readonly transaction: LedgerTransaction } | { readonly found: false; readonly businessKey: string };

export type LedgerLookupQuery = { readonly txId: string } | { readonly businessKey: string };

const str = (value: unknown): value is string => typeof value === 'string';
const time = (value: unknown): value is string => str(value) && !Number.isNaN(Date.parse(value));
const SEQ = /^\d+$/;

function parseBooking(raw: unknown): LedgerBooking | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (!str(b.seq) || !SEQ.test(b.seq)) return null;
  if (b.bookedAt !== null && !time(b.bookedAt)) return null;
  if (b.reference !== null && !str(b.reference)) return null;
  let event: LedgerBooking['event'] = null;
  if (b.event !== null) {
    if (!b.event || typeof b.event !== 'object') return null;
    const e = b.event as Record<string, unknown>;
    if (!str(e.id) || !str(e.subject) || !time(e.recordedAt) || (e.publishedAt !== null && !time(e.publishedAt))) return null;
    event = { id: e.id, subject: e.subject, recordedAt: e.recordedAt, publishedAt: e.publishedAt };
  }
  return { seq: b.seq, bookedAt: b.bookedAt, reference: b.reference, event };
}

function parsePosting(raw: unknown): LedgerPosting | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (!str(p.entryId) || !str(p.accountId) || !str(p.assetId)) return null;
  if (p.direction !== 'debit' && p.direction !== 'credit') return null;
  // A credit is where value came from and a debit where it went; a side that disagrees with its direction is not shown.
  if (p.side !== (p.direction === 'credit' ? 'source' : 'destination')) return null;
  for (const amount of [p.amount, p.balanceBefore, p.balanceAfter]) if (!str(amount) || !DECIMAL.test(amount)) return null;
  return {
    entryId: p.entryId,
    accountId: p.accountId,
    assetId: p.assetId,
    direction: p.direction,
    side: p.direction === 'credit' ? 'source' : 'destination',
    amount: p.amount as string,
    balanceBefore: p.balanceBefore as string,
    balanceAfter: p.balanceBefore as string,
  };
}

/** One booked transaction as svc-ledger's lookup answers it, or null when the body is not that shape. */
function parseLedgerTransaction(raw: unknown): LedgerTransaction | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  if (!str(t.txId) || !str(t.businessKey) || !str(t.module) || !str(t.reason) || !str(t.hash)) return null;
  if (!str(t.postedAt) || Number.isNaN(Date.parse(t.postedAt))) return null;
  if (t.previousHash !== null && !str(t.previousHash)) return null;
  const booking = parseBooking(t.booking);
  if (!booking) return null;
  // A ledger from before the reversal links answers neither field: read as no link. Present, each is an id or null.
  const link = (value: unknown): string | null | undefined =>
    value === undefined || value === null ? null : typeof value === 'string' && LOOKUP_TX_ID.test(value) ? value.toLowerCase() : undefined;
  const reversedBy = link(t.reversedBy);
  const reverses = link(t.reverses);
  if (reversedBy === undefined || reverses === undefined) return null;
  if (!Array.isArray(t.postings) || t.postings.length === 0) return null;
  const postings = t.postings.map(parsePosting);
  if (postings.some((p) => p === null)) return null;
  return {
    txId: t.txId,
    businessKey: t.businessKey,
    module: t.module,
    reason: t.reason,
    postedAt: t.postedAt,
    hash: t.hash,
    previousHash: t.previousHash,
    booking,
    postings: postings as LedgerPosting[],
    reversedBy,
    reverses,
  };
}

/**
 * svc-ledger's answer to a query: a transaction by id must be that id; a trace is `found: false` for a key that never
 * booked, or the transaction booked under exactly that key. Anything else is null, so nothing is shown rather than a guess.
 */
export function parseLookupAnswer(query: LedgerLookupQuery, raw: unknown): LedgerLookupAnswer | null {
  if ('txId' in query) {
    const transaction = parseLedgerTransaction(raw);
    return transaction && transaction.txId.toLowerCase() === query.txId.toLowerCase() ? { found: true, transaction } : null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.found === false) return r.businessKey === query.businessKey ? { found: false, businessKey: query.businessKey } : null;
  if (r.found !== true) return null;
  const transaction = parseLedgerTransaction(raw);
  return transaction && transaction.businessKey === query.businessKey ? { found: true, transaction } : null;
}

/** The query a founder typed, checked the way svc-ledger checks it, or null with nothing sent. */
export function lookupQuery(mode: 'txId' | 'businessKey', typed: string): LedgerLookupQuery | null {
  if (mode === 'txId') {
    const id = typed.trim().toLowerCase();
    return LOOKUP_TX_ID.test(id) ? { txId: id } : null;
  }
  const key = typed.trim();
  return key.length > 0 && key.length <= LOOKUP_KEY_MAX ? { businessKey: key } : null;
}

/** What a refused lookup means, in words. The code is shown beside it. */
export function lookupRefusal(code: string | null, status: number): string {
  switch (code) {
    case 'ledger.tx_not_found':
      return 'No transaction has that id.';
    case 'ledger.lookup_unrecorded':
      return 'The ledger could not record this lookup, so it did not read it. Nothing was shown.';
    case 'ledger.lookup_unavailable':
      return 'The lookup was recorded, but the ledger could not answer it. Try again.';
    case 'ledger.lookup_input_invalid':
    case 'edge.invalid_ledger_lookup':
      return 'A transaction id is a UUID; a business key is 1 to 512 characters.';
    case 'edge.ledger_unreachable':
      return 'This console’s edge has no ledger address, so no lookup can be made.';
    case 'mfa.required':
      return 'A lookup needs a sign-in with a second factor. Sign in again.';
    case 'scope.denied':
    case 'admin.authority_refused':
      return 'This sign-in does not carry what a ledger lookup needs: a founder’s read permission with a second factor.';
    case 'admin.upstream_invalid':
      return 'The ledger answered with a shape this console does not recognise, so nothing is shown rather than a guess.';
    case 'admin.upstream_unavailable':
      return 'The ledger did not answer in time. Nothing is shown.';
    default:
      return `The lookup was refused (${status}).`;
  }
}
