import type { Sql, TransactionSql } from 'postgres';
import { z } from 'zod';
import { guardSchema, type Guard } from '@intafaced/contracts/actions/guard';
import { claimRow } from '@intafaced/db';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  decodeVenueWire,
  encodeVenueWire,
  type PreparedVenueAction,
  type VenueIntent,
  type VenueOrderType,
  type VenueSignature,
  type VenueSubmitOutcome,
  type BuilderFeeShare,
} from '@intafaced/venue-contracts';
import { leaderPartSchema, type LeaderPartNote, type LeaderPartState } from '../partner-desk/desk-terms.js';
import { assertMayTouch, mayGoAgain } from './account-use.js';
import { blockingHolder, holdsMarkets, MarketHeld, type MarketClaim, type MarketHolder } from './market-claim.js';
import { assertNotSentAlready } from './same-order.js';
import { isGone, SENDER_TIMES, type OrderSender, type SenderTimes } from './who-sends.js';
import { nameOf, switchesOf, TurnedOff, type Decision } from './by-itself.js';

export interface StoredVenueAction {
  readonly userId: string;
  readonly businessKey: string;
  readonly createdAt: Date;
  readonly prepared: PreparedVenueAction;
  readonly signature: VenueSignature | null;
  readonly sentAt?: Date | null;
  /** Signed, and never on its way: whoever sends writes that down first, and nobody did. It can leave any moment while somebody has the claim. */
  readonly neverLeft?: boolean;
  readonly lastOutcome: VenueSubmitOutcome | null;
  readonly builderFeeBases?: Readonly<Record<string, Amount>> | null;
  readonly guard?: Guard | null;
  readonly reviewedAt?: Date | null;
  /** The part of its fee that is a desk leader's, or that nobody could say whether one is due. Null: none is. */
  readonly leaderPart?: LeaderPartNote | null;
}

export interface PreparedWith {
  readonly builderFeeBases?: Readonly<Record<string, Amount>> | null;
  readonly guard?: Guard | null;
  readonly reviewedAt?: Date | null;
  /** The part of its fee that is a desk leader's, or that nobody could say whether one is due. Null: none is. */
  readonly leaderPart?: LeaderPartNote | null;
}

export interface RecordedOutcome {
  readonly outcome: VenueSubmitOutcome;
  readonly recorded: boolean;
  readonly claimCleared: boolean;
}

export interface PreparedActionStore {
  find(userId: string, businessKey: string): Promise<StoredVenueAction | null>;
  insertOnce(userId: string, businessKey: string, prepared: PreparedVenueAction, at: Date, kept?: PreparedWith): Promise<StoredVenueAction>;
  signOnce(
    userId: string,
    businessKey: string,
    signature: VenueSignature,
    at: Date,
    claim?: MarketClaim | null,
    /** What decided it by itself. Turned off since then, it isn't signed (`TurnedOff`). */
    by?: Decision | null,
    /** How many moves of money the figures count that it was signed for (`assertMayTouch`). */
    movesSeen?: number | null,
  ): Promise<StoredVenueAction>;
  /** How often one of these was turned off, all of them together. */
  stopsOf(userId: string, names: readonly string[]): Promise<string>;
  /** One more. It waits for the signatures that are being stored, and those that come after it see it. */
  noteStop(userId: string, name: string): Promise<void>;
  /** What was signed by itself and has no last word from the exchange. */
  unansweredByItself(userId: string): Promise<readonly { readonly businessKey: string; readonly sentBy: string }[]>;
  claimMarkets(claim: MarketClaim, at: Date, until: Date): Promise<void>;
  releaseMarkets(holder: Pick<MarketClaim, 'userId' | 'businessKey'>): Promise<void>;
  marketHolders(markets: readonly string[]): Promise<readonly MarketHolder[]>;
  abandonMarkets(holder: Pick<MarketClaim, 'userId' | 'businessKey'>): Promise<void>;
  recordOutcome(
    userId: string,
    businessKey: string,
    outcome: VenueSubmitOutcome,
    at: Date,
    releaseClaimUntil?: Date,
  ): Promise<RecordedOutcome>;
  listByPrefix(userId: string, prefix: string): Promise<readonly StoredVenueAction[]>;
  /** When each of these keys last signed an order of this person, by its address in small letters. One that signed none since then is missing. */
  lastOrdersSignedBy(userId: string, by: { readonly signers: readonly string[]; readonly since: Date }): Promise<ReadonlyMap<string, Date>>;
  listSignedWithdrawals(userId: string): Promise<readonly StoredVenueAction[]>;
  listSignedTriggerOrders(
    userId: string,
    account: { venueId: string; owner: string },
    limit: number,
  ): Promise<readonly StoredVenueAction[]>;
  listSignedPlaceOrders(userId: string, account: { venueId: string; owner: string }, limit: number): Promise<readonly StoredVenueAction[]>;
  agentApprovals(userId: string, agentAddress: string): Promise<readonly StoredVenueAction[]>;
  claimSend(userId: string, businessKey: string, claim: SendClaim): Promise<boolean>;
  claimSendRow?(userId: string, businessKey: string, claim: SendClaim): Promise<StoredVenueAction | null>;
  releaseSend(userId: string, businessKey: string, claimUntil: Date): Promise<void>;
  /** Asked by whoever holds the claim, right before anything goes to the exchange. A yes is written down as the moment it went out. */
  maySend(userId: string, businessKey: string, claimUntil: Date): Promise<MaySend>;
  /** Whether the account is still free for what was signed before. Asked by whoever holds the claim to send it, right before it goes out once more. */
  mayGoAgain(row: Pick<StoredVenueAction, 'userId' | 'businessKey' | 'prepared'>, at: Date): Promise<boolean>;
  listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
    kind?: PlacingKind,
  ): Promise<StoredVenueAction[]>;
  signedSince(userId: string, since: Date): Promise<readonly StoredVenueAction[]>;
  /** What one person signed for one of their accounts in one market, the newest first, each with the time it was signed. */
  signedInMarket(ask: SignedInMarket): Promise<readonly StoredVenueAction[]>;
  routedOrders(until: Date, limit: number): Promise<readonly RoutedOrder[]>;
  /** With `account`, only what that account signed: two accounts can place under the same client order id. */
  builderFeeOrders(
    venueId: string,
    venueClientOrderIds: readonly string[],
    account?: { readonly owner: string; readonly subAccount: string | null },
  ): Promise<ReadonlyMap<string, Amount>>;
  sentBuilderFeeOrders(
    venueId: string,
    account: { readonly owner: string; readonly subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /** The same orders, each with the parts of its builder fee that the venue credits to others. None: the whole fee is ours. */
  builderFeeSharesOf(
    venueId: string,
    account: { readonly owner: string; readonly subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ): Promise<BuilderFeeSharesByOrder>;

  ownerSignedAccounts(userId: string, venueId: string): Promise<OwnerSignedAccount[]>;

  ownerSignedAccountsAll(venueId: string): Promise<(OwnerSignedAccount & { readonly userId: string })[]>;

  /** The accounts an order was signed for since `since`, whoever signed it, each with the time of the last one. */
  /** Who signed one of these since, an order where nothing else is asked for. */
  orderedSince(
    venueId: string,
    since: Date,
    kinds?: readonly VenueIntent['kind'][],
  ): Promise<(OwnerSignedAccount & { readonly at: Date })[]>;

  placedOrder(userId: string, venueClientOrderId: string): Promise<StoredVenueAction | null>;

  orderLabels(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
    venueClientOrderIds?: readonly string[],
  ): Promise<OwnOrderNotes>;

  unsettledAgentCapActions(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  ): Promise<readonly StoredVenueAction[]>;

  signedScheduledCancels(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  ): Promise<readonly StoredVenueAction[]>;
}

export interface SignedInMarket {
  readonly userId: string;
  readonly account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null };
  readonly symbol: string;
  readonly since: Date;
  readonly until: Date | null;
  readonly kinds: readonly VenueIntent['kind'][];
  readonly limit: number;
}

/**
 * `taken`: the claim is somebody else's by now, and this one sends nothing any more. `early`: the process that sent it before died, and what it sent can
 * still arrive, so until then the exchange is only asked for it.
 */
export type MaySend = 'yes' | 'taken' | 'early';

export interface SendClaim {
  readonly at: Date;
  readonly until: Date;
}

export interface OwnerSignedAccount {
  readonly owner: string;
  readonly subAccount: string | null;
}

interface SignedAccountFields {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly signerRole: string;
  readonly signerAddress: string;
  readonly signedBy: string | null;
}

/** Each of these puts a new order on the exchange, under a client id made from its key. */
export type PlacingKind = 'place_order' | 'place_orders' | 'replace_order';

const ORDER_KINDS = ['place_order', 'place_orders', 'replace_order', 'amend_order'] as const satisfies readonly VenueIntent['kind'][];
/** What can bring somebody near a liquidation: an order, and a loan. */
export const RISK_KINDS = [...ORDER_KINDS, 'borrow', 'repay'] as const satisfies readonly VenueIntent['kind'][];

const accountFieldsOf = (row: StoredVenueAction): SignedAccountFields => ({
  userId: row.userId,
  venueId: row.prepared.venueId,
  owner: row.prepared.account.owner,
  subAccount: row.prepared.account.subAccount ?? null,
  signerRole: row.prepared.signer.role,
  signerAddress: row.prepared.signer.address,
  signedBy: row.signature?.signedBy ?? null,
});

function everyonesSignedAccounts(
  rows: readonly SignedAccountFields[],
  venueId: string,
): (OwnerSignedAccount & { readonly userId: string })[] {
  const users = [...new Set(rows.map((r) => r.userId))].sort();
  return users.flatMap((userId) => signedAccountsOf(rows, userId, venueId).map((a) => ({ userId, ...a })));
}

function signedAccountsOf(rows: Iterable<SignedAccountFields>, userId: string, venueId: string): OwnerSignedAccount[] {
  const seen = new Map<string, OwnerSignedAccount>();
  for (const row of rows) {
    if (row.userId !== userId || row.venueId !== venueId || row.signedBy === null) continue;
    const owner = row.owner.toLowerCase();
    if (row.signerRole !== 'owner' || row.signerAddress.toLowerCase() !== owner) continue;
    if (row.signedBy.toLowerCase() !== owner) continue;
    seen.set(`${owner}\u0000${row.subAccount ?? ''}`, { owner, subAccount: row.subAccount });
  }
  return [...seen.values()].sort((a, b) => a.owner.localeCompare(b.owner) || (a.subAccount ?? '').localeCompare(b.subAccount ?? ''));
}

export interface RoutedOrder {
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly venueClientOrderId: string;
}

export type BuilderFeeSharesByOrder = ReadonlyMap<string, readonly BuilderFeeShare[]>;

interface SentOrder {
  readonly venueClientOrderId: string;
  readonly feeBps: Amount | null;
  readonly shares: readonly BuilderFeeShare[];
  readonly accepted: boolean;
}

export function ordersOf({ prepared, lastOutcome }: Pick<StoredVenueAction, 'prepared' | 'lastOutcome'>): readonly SentOrder[] {
  const took = !!lastOutcome?.definite && lastOutcome.accepted;
  if (prepared.intent.kind === 'place_order') {
    if (prepared.venueClientOrderId === null) return [];
    return [
      {
        venueClientOrderId: prepared.venueClientOrderId,
        feeBps: prepared.builderFee?.feeBps ?? null,
        shares: prepared.builderFee?.shares ?? [],
        accepted: took,
      },
    ];
  }
  if (prepared.intent.kind === 'replace_order') {
    const placed = took && lastOutcome?.definite && lastOutcome.accepted ? lastOutcome.legs?.[1] : undefined;
    const order = prepared.intent.order;
    return [
      {
        venueClientOrderId: venueClientOrderId(prepared.venueId, order.clientOrderKey),
        feeBps: order.builderFee?.feeBps ?? null,
        shares: order.builderFee?.shares ?? [],
        accepted: placed?.accepted === true,
      },
    ];
  }
  if (prepared.intent.kind !== 'place_orders') return [];
  const legs = took && lastOutcome?.definite && lastOutcome.accepted ? (lastOutcome.legs ?? []) : [];
  return prepared.intent.orders.map((order, i) => ({
    venueClientOrderId: venueClientOrderId(prepared.venueId, order.clientOrderKey),
    feeBps: order.builderFee?.feeBps ?? null,
    shares: order.builderFee?.shares ?? [],
    accepted: took && legs[i]?.accepted === true,
  }));
}

const labelOf = (raw: string | null | undefined) => (typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null);

export interface OwnOrderNotes {
  readonly labels: ReadonlyMap<string, string>;
  readonly types: ReadonlyMap<string, VenueOrderType>;
}

function notesFromRow(
  row: StoredVenueAction,
  account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
): readonly { id: string; label: string | null; type: VenueOrderType }[] {
  const p = row.prepared;
  if (
    !row.signature ||
    p.venueId !== account.venueId ||
    !sameAddress(p.account.owner, account.owner) ||
    !sameAddress(p.account.subAccount ?? null, account.subAccount)
  )
    return [];
  if (p.intent.kind === 'place_order') {
    return p.venueClientOrderId !== null
      ? [{ id: p.venueClientOrderId.toLowerCase(), label: labelOf(p.intent.label), type: p.intent.type }]
      : [];
  }
  if (p.intent.kind === 'replace_order') {
    const order = p.intent.order;
    return [{ id: venueClientOrderId(p.venueId, order.clientOrderKey).toLowerCase(), label: labelOf(order.label), type: order.type }];
  }
  if (p.intent.kind !== 'place_orders') return [];
  return p.intent.orders.map((order) => ({
    id: venueClientOrderId(p.venueId, order.clientOrderKey).toLowerCase(),
    label: labelOf(order.label),
    type: order.type,
  }));
}

function notesFromRows(
  rows: readonly StoredVenueAction[],
  account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  wanted: ReadonlySet<string> | null = null,
): OwnOrderNotes {
  const labels = new Map<string, string>();
  const types = new Map<string, VenueOrderType>();
  for (const row of rows)
    for (const { id, label, type } of notesFromRow(row, account)) {
      if (wanted !== null && !wanted.has(id)) continue;
      if (label !== null && !labels.has(id)) labels.set(id, label);
      if (!types.has(id)) types.set(id, type);
    }
  return { labels, types };
}

function rowMatchesClientOrderIds(row: StoredVenueAction, wanted: ReadonlySet<string>): boolean {
  const p = row.prepared;
  if (p.intent.kind === 'place_order') {
    return p.venueClientOrderId !== null && wanted.has(p.venueClientOrderId.toLowerCase());
  }
  if (p.intent.kind === 'replace_order') {
    return (
      (p.venueClientOrderId !== null && wanted.has(p.venueClientOrderId.toLowerCase())) ||
      wanted.has(venueClientOrderId(p.venueId, p.intent.order.clientOrderKey).toLowerCase())
    );
  }
  if (p.intent.kind === 'place_orders') {
    return p.intent.orders.some((order) => wanted.has(venueClientOrderId(p.venueId, order.clientOrderKey).toLowerCase()));
  }
  return false;
}

function builderFeeRates(row: StoredVenueAction): readonly [string, Amount][] {
  if (!row.signature) return [];
  return ordersOf(row)
    .filter((o) => o.accepted && o.feeBps !== null)
    .map((o) => [o.venueClientOrderId, o.feeBps!] as [string, Amount]);
}

const placesOrder = (row: StoredVenueAction, venueClientOrderId: string) =>
  !!row.signature && ordersOf(row).some((o) => o.venueClientOrderId === venueClientOrderId);
const tookOrder = (row: StoredVenueAction, venueClientOrderId: string) =>
  ordersOf(row).some((o) => o.venueClientOrderId === venueClientOrderId && o.accepted);

const sameAddress = (a: string | null, b: string | null) => (a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase());

const isOnAccount = (
  { prepared: p }: StoredVenueAction,
  account: { readonly owner: string; readonly subAccount: string | null },
): boolean => sameAddress(p.account.owner, account.owner) && sameAddress(p.account.subAccount ?? null, account.subAccount);

function sentWithOurFee(
  row: StoredVenueAction,
  venueId: string,
  account: { owner: string; subAccount: string | null },
): readonly SentOrder[] {
  if (!row.signature || row.prepared.venueId !== venueId || !isOnAccount(row, account)) return [];
  return ordersOf(row).filter((o) => o.feeBps !== null);
}

/** One id can stand on two actions of an account. The one the venue took is the one its fills belong to. */
function sharesByOrder(sent: readonly SentOrder[], venueClientOrderIds: readonly string[]): BuilderFeeSharesByOrder {
  const wanted = new Set(venueClientOrderIds);
  const out = new Map<string, readonly BuilderFeeShare[]>();
  for (const o of [...sent].sort((x, y) => Number(y.accepted) - Number(x.accepted)))
    if (wanted.has(o.venueClientOrderId) && !out.has(o.venueClientOrderId)) out.set(o.venueClientOrderId, o.shares);
  return out;
}

const marketsOf = (intent: VenueIntent): readonly string[] =>
  'orders' in intent ? intent.orders.map((one) => one.symbol) : 'symbol' in intent ? [intent.symbol] : [];

const afterCursor = (row: StoredVenueAction, after: { createdAt: Date; businessKey: string } | null) =>
  !after ||
  row.createdAt.getTime() > after.createdAt.getTime() ||
  (row.createdAt.getTime() === after.createdAt.getTime() && row.businessKey > after.businessKey);

function wire<T>(value: T): T {
  return decodeVenueWire<T>(JSON.parse(JSON.stringify(encodeVenueWire(value))));
}

function withoutTypedData(row: StoredVenueAction): StoredVenueAction {
  const { typedData: _typedData, ...rest } = row.prepared;
  return { ...row, prepared: { ...rest, typedData: undefined } };
}

export class InMemoryPreparedActionStore implements PreparedActionStore {
  private readonly rows = new Map<string, StoredVenueAction>();
  private readonly claims = new Map<string, number>();

  private readonly signedAt = new Map<string, Date>();
  private markets: readonly MarketHolder[] = [];
  private readonly stops = new Map<string, number>();
  private readonly sentBy = new Map<string, string>();

  private stopsNow(userId: string, names: readonly string[]): string {
    return String(names.reduce((sum, name) => sum + (this.stops.get(this.id(userId, name)) ?? 0), 0));
  }

  async stopsOf(userId: string, names: readonly string[]) {
    return this.stopsNow(userId, names);
  }

  async noteStop(userId: string, name: string) {
    const id = this.id(userId, name);
    this.stops.set(id, (this.stops.get(id) ?? 0) + 1);
  }

  async unansweredByItself(userId: string) {
    return [...this.rows.values()].flatMap((row) => {
      const sentBy = this.sentBy.get(this.id(row.userId, row.businessKey));
      return row.userId === userId && sentBy !== undefined && row.lastOutcome?.definite !== true
        ? [{ businessKey: row.businessKey, sentBy }]
        : [];
    });
  }

  async routedOrders(until: Date, limit: number): Promise<readonly RoutedOrder[]> {
    const out: { at: Date; o: RoutedOrder }[] = [];
    for (const [id, row] of this.rows) {
      const at = this.signedAt.get(id);
      const p = row.prepared;
      if (!row.signature || !at || at > until) continue;
      for (const o of ordersOf(row)) {
        out.push({
          at,
          o: { venueId: p.venueId, owner: p.account.owner, subAccount: p.account.subAccount, venueClientOrderId: o.venueClientOrderId },
        });
      }
    }
    return out
      .sort((x, y) => y.at.getTime() - x.at.getTime())
      .slice(0, limit)
      .map((x) => x.o);
  }

  private id(userId: string, key: string) {
    return `${userId}\u0000${key}`;
  }

  async find(userId: string, businessKey: string) {
    return this.rows.get(this.id(userId, businessKey)) ?? null;
  }

  async insertOnce(
    userId: string,
    businessKey: string,
    prepared: PreparedVenueAction,
    at: Date,
    { builderFeeBases = null, guard = null, reviewedAt = null, leaderPart = null }: PreparedWith = {},
  ) {
    const id = this.id(userId, businessKey);
    const existing = this.rows.get(id);
    if (existing) return existing;
    const row: StoredVenueAction = {
      userId,
      businessKey,
      createdAt: new Date(at.getTime()),
      prepared: wire(prepared),
      signature: null,
      lastOutcome: null,
      builderFeeBases: builderFeeBases ? { ...builderFeeBases } : null,
      guard,
      reviewedAt,
      leaderPart,
    };
    this.rows.set(id, row);
    return row;
  }

  private holdMarkets(claim: MarketClaim, at: Date, until: Date | null) {
    const holder = blockingHolder(claim, this.markets, at);
    if (holder) throw new MarketHeld(holder);
    const signed = this.markets.some((h) => holdsMarkets(h, claim) && h.until === null);
    const kept = this.markets.filter((h) => !holdsMarkets(h, claim) && (h.until === null || h.until.getTime() > at.getTime()));
    const { userId, businessKey, holds } = claim;
    this.markets = [...kept, ...holds.map((hold) => ({ ...hold, userId, businessKey, until: signed ? null : until }))];
  }

  async claimMarkets(claim: MarketClaim, at: Date, until: Date) {
    this.holdMarkets(claim, at, until);
  }

  async marketHolders(markets: readonly string[]) {
    return this.markets.filter((h) => markets.includes(h.market));
  }

  async releaseMarkets(holder: Pick<MarketClaim, 'userId' | 'businessKey'>) {
    this.markets = this.markets.filter((h) => !holdsMarkets(h, holder));
  }

  async abandonMarkets(holder: Pick<MarketClaim, 'userId' | 'businessKey'>) {
    this.markets = this.markets.filter((h) => h.until === null || !holdsMarkets(h, holder));
  }

  private signedAfter(userId: string, since: Date) {
    return [...this.rows.values()].filter((row) => {
      const at = this.signedAt.get(this.id(row.userId, row.businessKey));
      return row.userId === userId && at !== undefined && at.getTime() >= since.getTime();
    });
  }

  async signedSince(userId: string, since: Date) {
    return this.signedAfter(userId, since);
  }

  async signedInMarket({ userId, account, symbol, since, until, kinds, limit }: SignedInMarket) {
    return [...this.rows.values()]
      .filter(
        ({ userId: whose, signature, sentAt, prepared: { venueId, account: of, intent } }) =>
          whose === userId &&
          signature !== null &&
          !!sentAt &&
          sentAt >= since &&
          (until === null || sentAt <= until) &&
          kinds.includes(intent.kind) &&
          venueId === account.venueId &&
          sameAddress(of.owner, account.owner) &&
          sameAddress(of.subAccount ?? null, account.subAccount) &&
          marketsOf(intent).includes(symbol),
      )
      .sort((a, b) => Number(b.sentAt) - Number(a.sentAt) || (a.businessKey < b.businessKey ? 1 : -1))
      .slice(0, limit);
  }

  async signOnce(
    userId: string,
    businessKey: string,
    signature: VenueSignature,
    at: Date = new Date(),
    claim: MarketClaim | null = null,
    by: Decision | null = null,
  ) {
    const id = this.id(userId, businessKey);
    const row = this.rows.get(id);
    if (!row) throw new Error(`no prepared venue action under ${businessKey}`);
    if (row.signature || row.lastOutcome?.definite) return row;
    if (row.reviewedAt) assertNotSentAlready(row, this.signedAfter(userId, row.reviewedAt));
    if (by && this.stopsNow(userId, switchesOf(by)) !== by.stops) throw new TurnedOff(by);
    if (claim) this.holdMarkets(claim, at, null);
    this.signedAt.set(id, at);
    if (by) this.sentBy.set(id, nameOf(by));
    const signed = { ...row, signature: wire(signature), sentAt: at, neverLeft: true };
    this.rows.set(id, signed);
    return signed;
  }

  async recordOutcome(
    userId: string,
    businessKey: string,
    outcome: VenueSubmitOutcome,
    at?: Date,
    releaseClaimUntil?: Date,
  ): Promise<RecordedOutcome> {
    const id = this.id(userId, businessKey);
    const row = this.rows.get(id);
    if (!row) throw new Error(`no prepared venue action under ${businessKey}`);
    if (row.lastOutcome?.definite && (!outcome.definite || row.lastOutcome.accepted)) {
      return { outcome: row.lastOutcome, recorded: false, claimCleared: false };
    }
    if (releaseClaimUntil !== undefined && outcome.definite && !outcome.accepted) {
      if (this.claims.get(id) !== releaseClaimUntil.getTime()) {
        return {
          outcome: row.lastOutcome ?? { definite: false, reason: 'already_submitted' },
          recorded: false,
          claimCleared: false,
        };
      }
    }
    if (outcome.definite) this.markets = this.markets.filter((h) => !holdsMarkets(h, { userId, businessKey }));
    const next = { ...row, sentAt: at ?? row.sentAt ?? null, lastOutcome: wire(outcome) };
    this.rows.set(id, next);
    let claimCleared = false;
    if (releaseClaimUntil !== undefined) {
      const held = this.claims.get(id);
      if (held === releaseClaimUntil.getTime()) {
        this.claims.delete(id);
        claimCleared = true;
      } else if (held === undefined) {
        claimCleared = true;
      }
    }
    return { outcome: next.lastOutcome, recorded: true, claimCleared };
  }

  async claimSend(userId: string, businessKey: string, { at, until }: SendClaim) {
    const id = this.id(userId, businessKey);
    const held = this.claims.get(id);
    if (held !== undefined && held > at.getTime()) return false;
    this.claims.set(id, until.getTime());
    return true;
  }

  async releaseSend(userId: string, businessKey: string, claimUntil: Date) {
    const id = this.id(userId, businessKey);
    if (this.claims.get(id) === claimUntil.getTime()) {
      this.claims.delete(id);
    }
  }

  async maySend(userId: string, businessKey: string, claimUntil: Date): Promise<MaySend> {
    const id = this.id(userId, businessKey);
    const row = this.rows.get(id);
    if (!row || this.claims.get(id) !== claimUntil.getTime()) return 'taken';
    this.rows.set(id, { ...row, neverLeft: false });
    return 'yes';
  }

  async mayGoAgain() {
    // No run of anybody is known here.
    return true;
  }

  async listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
    kind: PlacingKind = 'place_order',
  ) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.userId === userId &&
          r.signature !== null &&
          r.prepared.intent.kind === kind &&
          r.prepared.venueId === account.venueId &&
          r.prepared.account.owner === account.owner &&
          afterCursor(r, after),
      )
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() || (a.businessKey < b.businessKey ? -1 : a.businessKey > b.businessKey ? 1 : 0),
      )
      .slice(0, limit);
  }

  async lastOrdersSignedBy(userId: string, { signers, since }: { readonly signers: readonly string[]; readonly since: Date }) {
    const last = new Map<string, Date>();
    for (const [id, row] of this.rows) {
      const at = this.signedAt.get(id);
      const signer = row.prepared.signer.address.toLowerCase();
      if (row.userId !== userId || at === undefined || at < since || !signers.some((one) => sameAddress(one, signer))) continue;
      if (row.prepared.intent.kind !== 'place_order' && row.prepared.intent.kind !== 'place_orders') continue;
      if ((last.get(signer) ?? since) <= at) last.set(signer, at);
    }
    return last;
  }

  async listByPrefix(userId: string, prefix: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId && r.businessKey.startsWith(prefix));
  }

  async listSignedWithdrawals(userId: string) {
    return [...this.rows.values()]
      .filter((r) => r.userId === userId && r.signature !== null && r.prepared.intent.kind === 'withdraw')
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() || (a.businessKey < b.businessKey ? -1 : a.businessKey > b.businessKey ? 1 : 0),
      );
  }

  async listSignedTriggerOrders(userId: string, account: { venueId: string; owner: string }, limit: number) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.userId === userId &&
          r.signature !== null &&
          r.prepared.intent.kind === 'place_order' &&
          r.prepared.intent.trigger != null &&
          r.prepared.venueId === account.venueId &&
          r.prepared.account.owner === account.owner,
      )
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (b.businessKey < a.businessKey ? -1 : b.businessKey > a.businessKey ? 1 : 0),
      )
      .slice(0, limit)
      .reverse()
      .map(withoutTypedData);
  }

  async listSignedPlaceOrders(userId: string, account: { venueId: string; owner: string }, limit: number) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.userId === userId &&
          r.signature !== null &&
          r.prepared.intent.kind === 'place_orders' &&
          r.prepared.venueId === account.venueId &&
          r.prepared.account.owner === account.owner,
      )
      .sort(
        (a, b) =>
          b.createdAt.getTime() - a.createdAt.getTime() || (b.businessKey < a.businessKey ? -1 : b.businessKey > a.businessKey ? 1 : 0),
      )
      .slice(0, limit)
      .reverse()
      .map(withoutTypedData);
  }

  async agentApprovals(userId: string, agentAddress: string) {
    const address = agentAddress.toLowerCase();
    return [...this.rows.values()].filter(
      (r) => r.userId === userId && r.prepared.intent.kind === 'approve_agent' && r.prepared.intent.agentAddress.toLowerCase() === address,
    );
  }

  async ownerSignedAccounts(userId: string, venueId: string) {
    return signedAccountsOf([...this.rows.values()].map(accountFieldsOf), userId, venueId);
  }

  async ownerSignedAccountsAll(venueId: string) {
    return everyonesSignedAccounts([...this.rows.values()].map(accountFieldsOf), venueId);
  }

  async orderedSince(venueId: string, since: Date, kinds: readonly VenueIntent['kind'][] = ORDER_KINDS) {
    const last = new Map<string, OwnerSignedAccount & { readonly at: Date }>();
    for (const [id, { prepared }] of this.rows) {
      const at = this.signedAt.get(id);
      if (at === undefined || at < since || prepared.venueId !== venueId || !kinds.includes(prepared.intent.kind)) continue;
      const account = { owner: prepared.account.owner.toLowerCase(), subAccount: prepared.account.subAccount ?? null };
      const key = `${account.owner}|${account.subAccount ?? ''}`;
      const before = last.get(key);
      if (before === undefined || before.at < at) last.set(key, { ...account, at });
    }
    return [...last.values()];
  }

  async placedOrder(userId: string, venueClientOrderId: string) {
    const id = venueClientOrderId.toLowerCase();
    const rows = [...this.rows.values()]
      .filter((r) => r.userId === userId && placesOrder(r, id))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
    return rows.find((r) => tookOrder(r, id)) ?? rows[0] ?? null;
  }

  async builderFeeOrders(
    venueId: string,
    venueClientOrderIds: readonly string[],
    account?: { readonly owner: string; readonly subAccount: string | null },
  ) {
    const wanted = new Set(venueClientOrderIds);
    const out = new Map<string, Amount>();
    for (const row of this.rows.values()) {
      if (row.prepared.venueId !== venueId || (account && !isOnAccount(row, account))) continue;
      for (const [id, rate] of builderFeeRates(row)) if (wanted.has(id) && !out.has(id)) out.set(id, rate);
    }
    return out;
  }

  async sentBuilderFeeOrders(
    venueId: string,
    account: { owner: string; subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ) {
    return new Set((await this.builderFeeSharesOf(venueId, account, venueClientOrderIds)).keys());
  }

  async builderFeeSharesOf(venueId: string, account: { owner: string; subAccount: string | null }, venueClientOrderIds: readonly string[]) {
    return sharesByOrder(
      [...this.rows.values()].flatMap((row) => sentWithOurFee(row, venueId, account)),
      venueClientOrderIds,
    );
  }

  async orderLabels(
    userId: string,
    account: { venueId: string; owner: string; subAccount: string | null },
    venueClientOrderIds?: readonly string[],
  ) {
    if (venueClientOrderIds !== undefined && venueClientOrderIds.length === 0) {
      return { labels: new Map(), types: new Map() };
    }
    const wanted = venueClientOrderIds ? new Set(venueClientOrderIds.map((id) => id.toLowerCase())) : null;
    const rows = [...this.rows.values()]
      .filter((r) => r.userId === userId && (wanted === null || rowMatchesClientOrderIds(r, wanted)))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
    return notesFromRows(rows, account, wanted);
  }

  async unsettledAgentCapActions(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    return [...this.rows.values()]
      .filter((r) => {
        if (r.userId !== userId || r.signature === null) return false;
        if (r.lastOutcome?.definite === true) return false;
        const p = r.prepared;
        if (p.intent.kind !== 'place_order' && p.intent.kind !== 'amend_order' && p.intent.kind !== 'update_leverage') return false;
        return (
          p.venueId === account.venueId &&
          sameAddress(p.account.owner, account.owner) &&
          sameAddress(p.account.subAccount ?? null, account.subAccount)
        );
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
  }

  async signedScheduledCancels(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    return [...this.rows.values()]
      .filter((r) => {
        const p = r.prepared;
        return (
          r.userId === userId &&
          r.signature !== null &&
          p.intent.kind === 'schedule_cancel' &&
          p.venueId === account.venueId &&
          sameAddress(p.account.owner, account.owner) &&
          sameAddress(p.account.subAccount ?? null, account.subAccount)
        );
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
  }
}

interface Row {
  user_id: string;
  business_key: string;
  created_at: Date;
  prepared: unknown;
  signature: unknown;
  sent_at?: Date | null;
  never_left?: boolean | null;
  last_outcome: unknown;
  builder_fee_bases?: unknown;
  guard?: unknown;
  reviewed_at?: Date | null;
  leader_part?: unknown;
  leader_part_state?: LeaderPartState | null;
}

function fromRow(row: Row): StoredVenueAction {
  return {
    userId: row.user_id,
    businessKey: row.business_key,
    createdAt: new Date(row.created_at),
    prepared: decodeVenueWire<PreparedVenueAction>(row.prepared),
    signature: row.signature ? decodeVenueWire<VenueSignature>(row.signature) : null,
    sentAt: row.sent_at ? new Date(row.sent_at) : null,
    neverLeft: row.never_left === true,
    lastOutcome: row.last_outcome ? decodeVenueWire<VenueSubmitOutcome>(row.last_outcome) : null,
    builderFeeBases: row.builder_fee_bases ? builderFeeBasesOf(row.builder_fee_bases) : null,
    guard: row.guard ? guardSchema.parse(row.guard) : null,
    reviewedAt: row.reviewed_at ? new Date(row.reviewed_at) : null,
    leaderPart: row.leader_part_state ? { ...leaderPartSchema.parse(row.leader_part), state: row.leader_part_state } : null,
  };
}

const inlineSchema1 = z.record(z.string(), z.string());

function builderFeeBasesOf(value: unknown): Readonly<Record<string, Amount>> {
  const parsed = inlineSchema1.parse(value);
  return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, parseAmount(v)]));
}

const signedAccountRow = z.object({
  user_id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  sub_account: z.string().nullable(),
  signer_role: z.string(),
  signer_address: z.string(),
  signed_by: z.string().nullable(),
});

const signerOrderedRow = z.object({ signer: z.string(), at: z.date() });
const orderedAccountRow = z
  .object({ owner: z.string(), sub_account: z.string().nullable(), at: z.date() })
  .transform((r) => ({ owner: r.owner, subAccount: r.sub_account, at: r.at }));

const inlineSchema2 = z.object({
  user_id: z.string(),
  business_key: z.string(),
  created_at: z.date(),
  prepared: z.unknown(),
  signature: z.unknown(),
  last_outcome: z.unknown(),
});
const inlineSchema3 = z.object({
  user_id: z.string(),
  business_key: z.string(),
  created_at: z.date(),
  prepared: z.unknown(),
  signature: z.unknown(),
  last_outcome: z.unknown(),
});
const inlineSchema4 = z.object({
  user_id: z.string(),
  business_key: z.string(),
  created_at: z.date(),
  prepared: z.unknown(),
  signature: z.unknown(),
  last_outcome: z.unknown(),
});

const marketHolderRow = z
  .object({ market: z.string(), slot: z.string(), user_id: z.string(), business_key: z.string(), held_until: z.date().nullable() })
  .transform((r): MarketHolder => ({ ...r, userId: r.user_id, businessKey: r.business_key, until: r.held_until }));

async function takeMarkets(tx: TransactionSql, { claim, held, at, until }: MarketTaking) {
  const holder = blockingHolder(claim, held, at);
  if (holder) throw new MarketHeld(holder);
  const { userId, businessKey, holds } = claim;
  await tx`
    DELETE FROM trade.user_venue_market_claims
    WHERE market = ANY(${holds.map((h) => h.market)}) AND held_until IS NOT NULL
      AND (held_until <= ${at} OR (user_id = ${userId} AND business_key = ${businessKey}))`;
  for (const { market, slot } of holds) {
    const taken = await tx`
      INSERT INTO trade.user_venue_market_claims AS held (market, slot, user_id, business_key, held_until)
      VALUES (${market}, ${slot}, ${userId}, ${businessKey}, ${until})
      ON CONFLICT (market, slot) DO UPDATE SET held_until = CASE WHEN held.held_until IS NULL THEN NULL ELSE EXCLUDED.held_until END
      WHERE held.user_id = EXCLUDED.user_id AND held.business_key = EXCLUDED.business_key RETURNING 1`;
    if (taken.length === 0) {
      const [winner] = await tx`SELECT * FROM trade.user_venue_market_claims WHERE market = ${market} AND slot = ${slot}`;
      throw new MarketHeld(marketHolderRow.parse(winner));
    }
  }
}

interface MarketTaking {
  readonly claim: MarketClaim;
  readonly held: readonly MarketHolder[];
  readonly at: Date;
  readonly until: Date | null;
}

const STORED_ACTION_COLUMNS = `user_id, business_key, created_at, prepared, signature, GREATEST(signed_at, submitted_at) AS sent_at, (signature IS NOT NULL AND sends_noted AND goes_out_at IS NULL) AS never_left, last_outcome, builder_fee_bases, guard, reviewed_at, leader_part, leader_part_state`;

const signedActionsEpochs = new WeakMap<Sql, number>();

export function signedActionsEpoch(sql: Sql): number {
  return signedActionsEpochs.get(sql) ?? 0;
}

function bumpSignedActionsEpoch(sql: Sql): void {
  signedActionsEpochs.set(sql, (signedActionsEpochs.get(sql) ?? 0) + 1);
}

export class SqlPreparedActionStore implements PreparedActionStore {
  /** `sender`: this process, where it sends orders. Without one its claims carry no name and end by their time alone. */
  constructor(
    private readonly sql: Sql,
    private readonly sender: Pick<OrderSender, 'id' | 'name'> | null = null,
    private readonly times: SenderTimes = SENDER_TIMES,
  ) {}

  async routedOrders(until: Date, limit: number): Promise<readonly RoutedOrder[]> {
    const rows = await this.sql<{ venue_id: string; prepared: unknown }[]>`
      SELECT venue_id, prepared FROM trade.user_venue_actions
      WHERE kind IN ('place_order', 'place_orders', 'replace_order') AND signature IS NOT NULL AND signed_at <= ${until}
      ORDER BY signed_at DESC LIMIT ${limit}`;
    const out: RoutedOrder[] = [];
    for (const row of rows) {
      const p = decodeVenueWire<PreparedVenueAction>(row.prepared);
      for (const o of ordersOf({ prepared: p, lastOutcome: null })) {
        out.push({
          venueId: row.venue_id,
          owner: p.account.owner,
          subAccount: p.account.subAccount,
          venueClientOrderId: o.venueClientOrderId,
        });
      }
    }
    return out.slice(0, limit);
  }

  async find(userId: string, businessKey: string) {
    const rows = await this.sql<Row[]>`
      SELECT ${this.sql.unsafe(STORED_ACTION_COLUMNS)}
      FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND business_key = ${businessKey}`;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async insertOnce(
    userId: string,
    businessKey: string,
    prepared: PreparedVenueAction,
    at: Date,
    { builderFeeBases = null, guard = null, reviewedAt = null, leaderPart = null }: PreparedWith = {},
  ) {
    const json = encodeVenueWire(prepared) as Parameters<Sql['json']>[0];
    const bases = builderFeeBases ? Object.fromEntries(Object.entries(builderFeeBases).map(([k, v]) => [k, formatAmount(v)])) : null;
    const part = leaderPart && { basis: leaderPart.basis, terms: leaderPart.terms };
    const inserted = await this.sql<Row[]>`
      INSERT INTO trade.user_venue_actions (user_id, business_key, venue_id, kind, prepared, digest, created_at, builder_fee_bases, guard, reviewed_at, leader_part, leader_part_state)
      VALUES (${userId}, ${businessKey}, ${prepared.venueId}, ${prepared.intent.kind}, ${this.sql.json(json)}::jsonb, ${prepared.digest}, ${at}, ${bases && this.sql.json(bases)}::jsonb, ${guard && this.sql.json(guard)}::jsonb, ${reviewedAt}, ${part && this.sql.json(part)}::jsonb, ${leaderPart?.state ?? null})
      ON CONFLICT (user_id, business_key) DO NOTHING
      RETURNING ${this.sql.unsafe(STORED_ACTION_COLUMNS)}`;
    if (inserted[0]) return fromRow(inserted[0]);
    const stored = await this.find(userId, businessKey);
    if (!stored) throw new Error(`the prepared venue action under ${businessKey} was not stored`);
    return stored;
  }

  private async onMarkets(
    { claim, at, until }: Omit<MarketTaking, 'held'>,
    then: (tx: TransactionSql) => Promise<unknown> = async () => undefined,
  ) {
    const markets = [...new Set(claim.holds.map((h) => h.market))].sort();
    await this.sql.begin('isolation level read committed', async (tx) => {
      for (const market of markets) await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.market_claim:${market}`}, 0))`;
      await claimRow(tx, {
        lock: (locked) => locked`
          SELECT * FROM trade.user_venue_market_claims WHERE market = ANY(${markets}) ORDER BY market, slot FOR UPDATE`,
        decide: async (rows, locked) => {
          await takeMarkets(locked, { claim, held: marketHolderRow.array().parse(rows), at, until });
          await then(locked);
        },
      });
    });
  }

  async claimMarkets(claim: MarketClaim, at: Date, until: Date) {
    await this.onMarkets({ claim, at, until });
  }

  async marketHolders(markets: readonly string[]) {
    return marketHolderRow
      .array()
      .parse(await this.sql`SELECT * FROM trade.user_venue_market_claims WHERE market = ANY(${[...markets]}) ORDER BY market, slot`);
  }

  async releaseMarkets({ userId, businessKey }: Pick<MarketClaim, 'userId' | 'businessKey'>) {
    await this.sql`DELETE FROM trade.user_venue_market_claims WHERE user_id = ${userId} AND business_key = ${businessKey}`;
  }

  async abandonMarkets({ userId, businessKey }: Pick<MarketClaim, 'userId' | 'businessKey'>) {
    await this.sql`
      DELETE FROM trade.user_venue_market_claims
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND held_until IS NOT NULL`;
  }

  /** What has a time of signing has a signature (`user_venue_actions_signed_ck`). It is asked for only so that Postgres sees it may use the index. */
  private async signedAfter(sql: Sql | TransactionSql, userId: string, since: Date) {
    const rows = await sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND signed_at >= ${since} AND kind IN ('place_order', 'place_orders')
        AND signature IS NOT NULL`;
    return rows.map(fromRow);
  }

  async signedSince(userId: string, since: Date) {
    return this.signedAfter(this.sql, userId, since);
  }

  async signedInMarket({ userId, account, symbol, since, until, kinds, limit }: SignedInMarket) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome, signed_at AS sent_at FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND signature IS NOT NULL AND signed_at >= ${since}
        AND (${until === null} OR signed_at <= ${until ?? new Date(0)}) AND kind = ANY(${[...kinds]})
        AND venue_id = ${account.venueId} AND lower(prepared->'account'->>'owner') = ${account.owner.toLowerCase()}
        AND lower(prepared->'account'->>'subAccount') IS NOT DISTINCT FROM ${account.subAccount?.toLowerCase() ?? null}
        AND (prepared->'intent'->>'symbol' = ${symbol}
          OR prepared->'intent'->'orders' @> ${this.sql.json([{ symbol }])}::jsonb)
      ORDER BY signed_at DESC, business_key DESC
      LIMIT ${limit}`;
    return rows.map(fromRow);
  }

  private async stopsIn(sql: Sql | TransactionSql, userId: string, names: readonly string[]): Promise<string> {
    const rows = await sql<{ stops: string }[]>`
      SELECT coalesce(sum(stops), 0)::text AS stops FROM trade.automatic_stops WHERE user_id = ${userId} AND name = ANY(${[...names]})`;
    return rows[0]?.stops ?? '0';
  }

  async stopsOf(userId: string, names: readonly string[]) {
    return this.stopsIn(this.sql, userId, names);
  }

  async noteStop(userId: string, name: string) {
    await this.sql.begin('isolation level read committed', async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.by_itself:${userId}`}, 0))`;
      await tx`
        INSERT INTO trade.automatic_stops AS s (user_id, name, stops) VALUES (${userId}, ${name}, 1)
        ON CONFLICT (user_id, name) DO UPDATE SET stops = s.stops + 1`;
    });
  }

  async unansweredByItself(userId: string) {
    const rows = await this.sql<{ business_key: string; sent_by: string }[]>`
      SELECT business_key, sent_by FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND sent_by IS NOT NULL AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true'`;
    return rows.map((r) => ({ businessKey: r.business_key, sentBy: r.sent_by }));
  }

  async signOnce(
    userId: string,
    businessKey: string,
    signature: VenueSignature,
    at: Date,
    claim: MarketClaim | null = null,
    by: Decision | null = null,
    movesSeen: number | null = null,
  ) {
    const json = encodeVenueWire(signature) as Parameters<Sql['json']>[0];
    const updated: { row: Row | null } = { row: null };
    const endedBeforeSign = Symbol('endedBeforeSign');
    const sign = async (tx: TransactionSql) => {
      await claimRow(tx, {
        lock: (locked) => locked<Row[]>`
          SELECT user_id, business_key, created_at, prepared, signature, last_outcome, reviewed_at FROM trade.user_venue_actions
          WHERE user_id = ${userId} AND business_key = ${businessKey} AND signature IS NULL FOR UPDATE`,
        decide: async ([unsigned], locked) => {
          if (!unsigned) return;
          const mine = fromRow(unsigned);
          if (mine.lastOutcome?.definite) throw endedBeforeSign;
          if (mine.prepared.intent.kind === 'place_order' || mine.prepared.intent.kind === 'place_orders') {
            await locked`SELECT pg_advisory_xact_lock(hashtextextended(${`trade.same_order:${userId}`}, 0))`;
          }
          if (mine.reviewedAt) assertNotSentAlready(mine, await this.signedAfter(locked, userId, mine.reviewedAt));
          await assertMayTouch(locked, mine, { at, sentBy: by, movesSeen });
          if (by) {
            // Shared by all who sign, and whoever turns something off waits for them (`noteStop`).
            await locked`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`trade.by_itself:${userId}`}, 0))`;
            if ((await this.stopsIn(locked, userId, switchesOf(by))) !== by.stops) throw new TurnedOff(by);
          }
          const rows = await locked<Row[]>`
            UPDATE trade.user_venue_actions SET signature = ${this.sql.json(json)}::jsonb, signed_at = ${at}, sent_by = ${by && nameOf(by)}, sends_noted = true
            WHERE user_id = ${userId} AND business_key = ${businessKey}
            RETURNING ${this.sql.unsafe(STORED_ACTION_COLUMNS)}`;
          updated.row = rows[0] ?? null;
        },
      });
    };
    try {
      if (claim) await this.onMarkets({ claim, at, until: null }, sign);
      else await this.sql.begin('isolation level read committed', sign);
    } catch (error) {
      if (error !== endedBeforeSign) throw error;
    }
    if (updated.row) {
      bumpSignedActionsEpoch(this.sql);
      return fromRow(updated.row);
    }
    const stored = await this.find(userId, businessKey);
    if (!stored) throw new Error(`no prepared venue action under ${businessKey}`);
    return stored;
  }

  async recordOutcome(
    userId: string,
    businessKey: string,
    outcome: VenueSubmitOutcome,
    at: Date,
    releaseClaimUntil?: Date,
  ): Promise<RecordedOutcome> {
    const json = encodeVenueWire(outcome) as Parameters<Sql['json']>[0];
    const clearClaim =
      releaseClaimUntil === undefined
        ? this.sql``
        : this.sql`, sending_until = CASE WHEN sending_until = ${releaseClaimUntil} THEN NULL ELSE sending_until END`;
    const requireClaim =
      releaseClaimUntil !== undefined && outcome.definite && !outcome.accepted
        ? this.sql` AND sending_until = ${releaseClaimUntil}`
        : this.sql``;
    const claimClearedCol = releaseClaimUntil === undefined ? this.sql`false` : this.sql`(sending_until IS NULL)`;
    const updated = outcome.definite
      ? await this.sql<Array<{ last_outcome: unknown; claim_cleared: boolean }>>`
          WITH upd AS (
            UPDATE trade.user_venue_actions SET last_outcome = ${this.sql.json(json)}::jsonb, submitted_at = ${at}${clearClaim}
            WHERE user_id = ${userId} AND business_key = ${businessKey}
              AND (last_outcome IS NULL OR last_outcome->>'definite' IS DISTINCT FROM 'true'
                OR (${outcome.definite} AND last_outcome->>'accepted' IS DISTINCT FROM 'true'))${requireClaim}
            RETURNING last_outcome, ${claimClearedCol} AS claim_cleared
          ),
          rel AS (
            DELETE FROM trade.user_venue_market_claims
            WHERE user_id = ${userId} AND business_key = ${businessKey}
              AND EXISTS (SELECT 1 FROM upd)
          )
          SELECT last_outcome, claim_cleared FROM upd`
      : await this.sql<Array<{ last_outcome: unknown; claim_cleared: boolean }>>`
          UPDATE trade.user_venue_actions SET last_outcome = ${this.sql.json(json)}::jsonb, submitted_at = ${at}${clearClaim}
          WHERE user_id = ${userId} AND business_key = ${businessKey}
            AND (last_outcome IS NULL OR last_outcome->>'definite' IS DISTINCT FROM 'true'
              OR (${outcome.definite} AND last_outcome->>'accepted' IS DISTINCT FROM 'true'))
          RETURNING last_outcome, ${claimClearedCol} AS claim_cleared`;
    if (updated[0]?.last_outcome) {
      return {
        outcome: decodeVenueWire<VenueSubmitOutcome>(updated[0].last_outcome),
        recorded: true,
        claimCleared: updated[0].claim_cleared === true,
      };
    }
    const stored = await this.find(userId, businessKey);
    if (!stored) throw new Error(`no prepared venue action under ${businessKey}`);
    return {
      outcome: stored.lastOutcome ?? { definite: false, reason: 'already_submitted' },
      recorded: false,
      claimCleared: false,
    };
  }

  async claimSend(userId: string, businessKey: string, claim: SendClaim) {
    return (await this.claimSendRow(userId, businessKey, claim)) !== null;
  }

  async claimSendRow(userId: string, businessKey: string, { at, until }: SendClaim) {
    const rows = await this.sql<Row[]>`
      UPDATE trade.user_venue_actions SET sending_until = ${until}, sending_by = ${this.sender?.name() ?? null}
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND (sending_until IS NULL OR sending_until <= ${at})
      RETURNING ${this.sql.unsafe(STORED_ACTION_COLUMNS)}`;
    return rows[0] ? fromRow(rows[0]) : this.claimFromDead(userId, businessKey, until);
  }

  /** The claim of a process that died (`isGone`). What it had sent isn't sent again before it can't arrive any more. */
  private async claimFromDead(userId: string, businessKey: string, until: Date): Promise<StoredVenueAction | null> {
    const [silent] = await this.sql<{ by: string }[]>`
      SELECT a.sending_by AS by FROM trade.user_venue_actions a LEFT JOIN trade.order_senders s ON s.id = a.sending_by
      WHERE a.user_id = ${userId} AND a.business_key = ${businessKey} AND a.sending_until IS NOT NULL
        AND a.sending_by IS NOT NULL AND a.sending_by IS DISTINCT FROM ${this.sender?.id ?? null}::uuid
        AND (s.seen_at IS NULL OR s.seen_at <= clock_timestamp() - ${this.times.silentMs} * interval '1 millisecond')`;
    if (!silent) return null;
    const row = await claimRow(this.sql, {
      lock: (tx) => tx<{ by: string }[]>`
        SELECT sending_by AS by FROM trade.user_venue_actions
        WHERE user_id = ${userId} AND business_key = ${businessKey} AND sending_by = ${silent.by} AND sending_until IS NOT NULL FOR UPDATE`,
      decide: async ([held], tx) => {
        if (!held || !(await isGone(tx, held.by, this.times))) return null;
        const rows = await tx<Row[]>`
          UPDATE trade.user_venue_actions SET sending_until = ${until}, sending_by = ${this.sender?.name() ?? null},
            resend_after = goes_out_at + ${this.times.landsMs} * interval '1 millisecond'
          WHERE user_id = ${userId} AND business_key = ${businessKey}
          RETURNING ${this.sql.unsafe(STORED_ACTION_COLUMNS)}`;
        return rows[0] ?? null;
      },
    });
    return row && fromRow(row);
  }

  /** Where a database answers before its disk has it, this one waits: an order that left is never forgotten and then told as one that didn't. */
  async maySend(userId: string, businessKey: string, claimUntil: Date): Promise<MaySend> {
    const [held] = await this.sql<{ early: boolean }[]>`
      UPDATE trade.user_venue_actions SET goes_out_at = CASE WHEN resend_after > clock_timestamp() THEN goes_out_at ELSE clock_timestamp() END
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND sending_until = ${claimUntil}
      RETURNING coalesce(resend_after > goes_out_at, false) AS early, set_config('synchronous_commit', 'on', true)`;
    if (!held) return 'taken';
    return held.early ? 'early' : 'yes';
  }

  async releaseSend(userId: string, businessKey: string, claimUntil: Date) {
    await this.sql`
      UPDATE trade.user_venue_actions SET sending_until = NULL
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND sending_until = ${claimUntil}`;
  }

  async mayGoAgain(row: Pick<StoredVenueAction, 'userId' | 'businessKey' | 'prepared'>, at: Date) {
    const { subAccount } = row.prepared.account;
    if (subAccount === null && !('subAccount' in row.prepared.intent)) return true;
    return this.sql.begin('isolation level read committed', async (tx) => {
      const [its] = await tx<{ sent_by: string | null }[]>`
        SELECT sent_by FROM trade.user_venue_actions WHERE user_id = ${row.userId} AND business_key = ${row.businessKey}`;
      return mayGoAgain(tx, row, { at, isByHand: !its?.sent_by });
    });
  }

  async listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
    kind: PlacingKind = 'place_order',
  ) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = ${kind} AND signature IS NOT NULL AND venue_id = ${account.venueId}
        AND prepared->'account'->>'owner' = ${account.owner}
        AND (${after === null} OR (created_at, business_key) > (${after?.createdAt ?? new Date(0)}, ${after?.businessKey ?? ''}))
      ORDER BY created_at, business_key
      LIMIT ${limit}`;
    return rows.map(fromRow);
  }

  async lastOrdersSignedBy(userId: string, { signers, since }: { readonly signers: readonly string[]; readonly since: Date }) {
    // The two kinds stand here as in user_venue_actions_signed_orders_at_idx, so that it is used.
    const rows = signerOrderedRow.array().parse(
      await this.sql`
      SELECT lower(prepared #>> '{signer,address}') AS signer, max(signed_at) AS at FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND signature IS NOT NULL AND signed_at >= ${since} AND kind IN ('place_order', 'place_orders')
        AND lower(prepared #>> '{signer,address}') = ANY(${signers.map((one) => one.toLowerCase())})
      GROUP BY 1`,
    );
    return new Map(rows.map(({ signer, at }) => [signer, at]));
  }

  async listByPrefix(userId: string, prefix: string) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, GREATEST(signed_at, submitted_at) AS sent_at, last_outcome, guard
      FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND starts_with(business_key, ${prefix})
      ORDER BY created_at, business_key`;
    return rows.map(fromRow);
  }

  async listSignedWithdrawals(userId: string) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = 'withdraw' AND signature IS NOT NULL
      ORDER BY created_at, business_key`;
    return rows.map(fromRow);
  }

  async listSignedTriggerOrders(userId: string, account: { venueId: string; owner: string }, limit: number) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared - 'typedData' AS prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = 'place_order' AND signature IS NOT NULL AND venue_id = ${account.venueId}
        AND prepared->'account'->>'owner' = ${account.owner}
        AND jsonb_typeof(prepared #> '{intent,trigger}') = 'object'
      ORDER BY created_at DESC, business_key DESC
      LIMIT ${limit}`;
    return rows.map(fromRow).reverse();
  }

  async listSignedPlaceOrders(userId: string, account: { venueId: string; owner: string }, limit: number) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared - 'typedData' AS prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = 'place_orders' AND signature IS NOT NULL AND venue_id = ${account.venueId}
        AND prepared->'account'->>'owner' = ${account.owner}
      ORDER BY created_at DESC, business_key DESC
      LIMIT ${limit}`;
    return rows.map(fromRow).reverse();
  }

  async agentApprovals(userId: string, agentAddress: string) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = 'approve_agent'
        AND lower(prepared #>> '{intent,agentAddress}') = ${agentAddress.toLowerCase()}
      ORDER BY created_at, business_key`;
    return rows.map(fromRow);
  }

  async ownerSignedAccounts(userId: string, venueId: string) {
    return signedAccountsOf(await this.signedAccountFields(venueId, userId), userId, venueId);
  }

  async ownerSignedAccountsAll(venueId: string) {
    return everyonesSignedAccounts(await this.signedAccountFields(venueId, null), venueId);
  }

  async orderedSince(venueId: string, since: Date, kinds: readonly VenueIntent['kind'][] = ORDER_KINDS) {
    return orderedAccountRow.array().parse(
      await this.sql`
      SELECT lower(prepared #>> '{account,owner}') AS owner, prepared #>> '{account,subAccount}' AS sub_account, max(signed_at) AS at
      FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signed_at >= ${since} AND kind = ANY(${[...kinds]})
      GROUP BY 1, 2`,
    );
  }

  private async signedAccountFields(venueId: string, userId: string | null): Promise<SignedAccountFields[]> {
    const rows = await this.sql`
      SELECT DISTINCT user_id, venue_id,
        prepared #>> '{account,owner}' AS owner, prepared #>> '{account,subAccount}' AS sub_account,
        prepared #>> '{signer,role}' AS signer_role, prepared #>> '{signer,address}' AS signer_address,
        signature ->> 'signedBy' AS signed_by
      FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signature IS NOT NULL ${userId === null ? this.sql`` : this.sql`AND user_id = ${userId}`}`;
    return signedAccountRow
      .array()
      .parse(rows)
      .map((r) => ({
        userId: r.user_id,
        venueId: r.venue_id,
        owner: r.owner,
        subAccount: r.sub_account,
        signerRole: r.signer_role,
        signerAddress: r.signer_address,
        signedBy: r.signed_by,
      }));
  }

  async placedOrder(userId: string, venueClientOrderId: string) {
    const id = venueClientOrderId.toLowerCase();
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ${id}) OR kind IN ('place_orders', 'replace_order'))
      ORDER BY created_at, business_key`;
    const placed = rows.map(fromRow).filter((r) => placesOrder(r, id));
    return placed.find((r) => tookOrder(r, id)) ?? placed[0] ?? null;
  }

  async builderFeeOrders(
    venueId: string,
    venueClientOrderIds: readonly string[],
    account?: { readonly owner: string; readonly subAccount: string | null },
  ) {
    const out = new Map<string, Amount>();
    if (venueClientOrderIds.length === 0) return out;
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ANY(${[...venueClientOrderIds]}))
          OR kind IN ('place_orders', 'replace_order'))
        AND (${account === undefined} OR lower(prepared->'account'->>'owner') = lower(${account?.owner ?? ''}))
      ORDER BY created_at, user_id, business_key`;
    const wanted = new Set(venueClientOrderIds);
    for (const row of rows.map(fromRow).filter((one) => !account || isOnAccount(one, account)))
      for (const [id, rate] of builderFeeRates(row)) if (wanted.has(id) && !out.has(id)) out.set(id, rate);
    return out;
  }

  async sentBuilderFeeOrders(
    venueId: string,
    account: { owner: string; subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ) {
    return new Set((await this.builderFeeSharesOf(venueId, account, venueClientOrderIds)).keys());
  }

  async builderFeeSharesOf(
    venueId: string,
    account: { owner: string; subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ): Promise<BuilderFeeSharesByOrder> {
    if (venueClientOrderIds.length === 0) return new Map();
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ANY(${[...venueClientOrderIds]}))
          OR kind IN ('place_orders', 'replace_order'))
        AND lower(prepared->'account'->>'owner') = lower(${account.owner})`;
    return sharesByOrder(
      rows.map(fromRow).flatMap((row) => sentWithOurFee(row, venueId, account)),
      venueClientOrderIds,
    );
  }

  async orderLabels(
    userId: string,
    account: { venueId: string; owner: string; subAccount: string | null },
    venueClientOrderIds?: readonly string[],
  ) {
    if (venueClientOrderIds !== undefined && venueClientOrderIds.length === 0) {
      return { labels: new Map(), types: new Map() };
    }
    const ids = venueClientOrderIds === undefined ? null : [...new Set(venueClientOrderIds.map((id) => id.toLowerCase()))];
    const StoredRow = inlineSchema2;
    const filter =
      ids === null
        ? this.sql`AND kind IN ('place_order', 'place_orders', 'replace_order')`
        : this.sql`AND (
            (kind = 'place_order' AND prepared->>'venueClientOrderId' = ANY(${ids}))
            OR (kind = 'replace_order' AND (
              prepared->>'venueClientOrderId' = ANY(${ids})
              OR ('0x' || left(encode(sha256(convert_to(venue_id, 'UTF8') || decode('00', 'hex') || convert_to(btrim(prepared #>> '{intent,order,clientOrderKey}', ' ' || chr(9) || chr(10) || chr(13)), 'UTF8')), 'hex'), 32)) = ANY(${ids})
            ))
            OR (kind = 'place_orders' AND jsonb_typeof(prepared #> '{intent,orders}') = 'array' AND EXISTS (
              SELECT 1
              FROM jsonb_array_elements(prepared #> '{intent,orders}') AS leg
              WHERE ('0x' || left(encode(sha256(convert_to(venue_id, 'UTF8') || decode('00', 'hex') || convert_to(btrim(leg->>'clientOrderKey', ' ' || chr(9) || chr(10) || chr(13)), 'UTF8')), 'hex'), 32)) = ANY(${ids})
            ))
          )`;
    const rows = StoredRow.array().parse(
      await this.sql`
      SELECT user_id, business_key, created_at, prepared - 'typedData' AS prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND venue_id = ${account.venueId} AND signature IS NOT NULL
        ${filter}
        AND lower(prepared->'account'->>'owner') = lower(${account.owner})
      ORDER BY created_at, business_key`,
    );
    return notesFromRows(rows.map(fromRow), account, ids === null ? null : new Set(ids));
  }

  async unsettledAgentCapActions(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    const subMatch =
      account.subAccount === null
        ? this.sql`(prepared #>> '{account,subAccount}') IS NULL`
        : this.sql`lower(prepared #>> '{account,subAccount}') = lower(${account.subAccount})`;
    const StoredRow = inlineSchema3;
    const rows = StoredRow.array().parse(
      await this.sql`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND venue_id = ${account.venueId} AND signature IS NOT NULL
        AND (last_outcome IS NULL OR last_outcome->>'definite' IS DISTINCT FROM 'true')
        AND kind IN ('place_order', 'amend_order', 'update_leverage')
        AND lower(prepared #>> '{account,owner}') = lower(${account.owner})
        AND ${subMatch}
      ORDER BY created_at, business_key`,
    );
    return rows.map(fromRow);
  }

  async signedScheduledCancels(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    const subMatch =
      account.subAccount === null
        ? this.sql`(prepared #>> '{account,subAccount}') IS NULL`
        : this.sql`lower(prepared #>> '{account,subAccount}') = lower(${account.subAccount})`;
    const StoredRow = inlineSchema4;
    const rows = StoredRow.array().parse(
      await this.sql`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND venue_id = ${account.venueId} AND signature IS NOT NULL AND kind = 'schedule_cancel'
        AND lower(prepared #>> '{account,owner}') = lower(${account.owner})
        AND ${subMatch}
      ORDER BY created_at, business_key`,
    );
    return rows.map(fromRow);
  }
}
