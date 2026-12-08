import type { Sql } from 'postgres';
import { z } from 'zod';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  venueClientOrderId,
  decodeVenueWire,
  encodeVenueWire,
  type PreparedVenueAction,
  type VenueOrderType,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';

/**
 * One prepared venue action per business key (user-venue.ts `prepare`): stored before the wallet is asked, with the
 * signature once it is given, so a second prepare of the key returns this action and a re-submit re-sends these bytes.
 * `trade.user_venue_actions` (drizzle/20261108192135_user_venue_actions.sql). Nothing here is a balance.
 */
export interface StoredVenueAction {
  readonly userId: string;
  readonly businessKey: string;
  /** When the row was stored: the order a list of orders pages in (with the key as the tie-break). */
  readonly createdAt: Date;
  readonly prepared: PreparedVenueAction;
  readonly signature: VenueSignature | null;
  readonly lastOutcome: VenueSubmitOutcome | null;
  /**
   * Our builder fee on each order of the action before any discount (its rank's or a coupon's), by the order's
   * `clientOrderKey`, as it stood when the action was prepared. A retry of the key compares this, not a discount read
   * again, to tell "our builder fee changed" from a rank that moved or could not be read. Read by `find`;
   * `null` on a row stored before it was kept, and on the lists.
   */
  readonly builderFeeBases?: Readonly<Record<string, Amount>> | null;
}

export interface PreparedActionStore {
  find(userId: string, businessKey: string): Promise<StoredVenueAction | null>;
  /** Store `prepared` under the key unless one is there; returns the row that is stored (the first one wins). */
  insertOnce(
    userId: string,
    businessKey: string,
    prepared: PreparedVenueAction,
    at: Date,
    builderFeeBases?: Readonly<Record<string, Amount>> | null,
  ): Promise<StoredVenueAction>;
  /** Record the first signature; a later call keeps the first. Returns the stored row. */
  signOnce(userId: string, businessKey: string, signature: VenueSignature, at: Date): Promise<StoredVenueAction>;
  /**
   * Record the venue's latest answer, except that a definite outcome is never replaced by a not-definite one, and a definite
   * accept is never replaced at all. Returns the
   * outcome now stored (the earlier definite one when it was kept).
   */
  recordOutcome(userId: string, businessKey: string, outcome: VenueSubmitOutcome, at: Date): Promise<VenueSubmitOutcome>;
  /** Every action of this person whose business key starts with `prefix` (the session keys of one venue account, say). Unordered. */
  listByPrefix(userId: string, prefix: string): Promise<readonly StoredVenueAction[]>;
  /** Every `approve_agent` this person ever prepared for `agentAddress`, under any key, on any venue account. */
  agentApprovals(userId: string, agentAddress: string): Promise<readonly StoredVenueAction[]>;
  /**
   * Claim the right to send this key's action now, until `until`. False while another request holds an unexpired claim:
   * that request is the one sending (DV-auth-03 `idempotency.in_progress`). A claim that ran out (a crashed request) is
   * taken over.
   */
  claimSend(userId: string, businessKey: string, at: Date, until: Date): Promise<boolean>;
  /** Give the claim back once the venue answered (or the send failed), so the next retry runs at once. */
  releaseSend(userId: string, businessKey: string): Promise<void>;
  /**
   * The signed order actions of one venue account, oldest first, strictly after `after` (created time, then key), at
   * most `limit` of them.
   */
  listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
  ): Promise<StoredVenueAction[]>;
  /**
   * The orders our door sent (signed place_order actions), signed at or before `until`, newest first, at most `limit`:
   * what the operator's routing view reads the venues' fills by (J-derivatives-28 #6). Our record of what we routed, never a fill.
   */
  routedOrders(until: Date, limit: number): Promise<readonly RoutedOrder[]>;
  /**
   * The orders we routed on `venueId` with our builder fee attached, among `venueClientOrderIds`: each venue client order
   * id with the fee rate it carried (scaled decimal bps). Only an order signed and accepted by the venue through our door
   * counts; a prepared order never sent is not routed. Where two share an id, the first prepared wins. The routed-volume
   * recon reads it (J-derivatives-17 #4).
   */
  builderFeeOrders(venueId: string, venueClientOrderIds: readonly string[]): Promise<ReadonlyMap<string, Amount>>;
  /**
   * Among `venueClientOrderIds`, the ones of orders our door stored for this venue account with our builder fee attached
   * and signed for sending (OWNER 288 change 1b). A fill of any other order carries a builder fee that is not ours. Unlike
   * `builderFeeOrders`, an order whose submit answer was lost still counts: the venue's fill of it is the answer.
   */
  sentBuilderFeeOrders(
    venueId: string,
    account: { readonly owner: string; readonly subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ): Promise<ReadonlySet<string>>;

  /**
   * The venue accounts on `venueId` whose OWNER wallet signed an action this person prepared: the door checked that each
   * stored signature recovers to its signer, so the person controls that wallet (J-cex-spot-01 #11). An agent's
   * signature, and an action never signed, name no account. Sorted by owner, then sub-account (main account first).
   */
  ownerSignedAccounts(userId: string, venueId: string): Promise<OwnerSignedAccount[]>;

  /**
   * Every person's accounts on this venue that their own wallet signed for, as `ownerSignedAccounts` reads one person's:
   * the accounts the venue balance watch reads (J-cex-spot-15 #9). Sorted by person, then owner, then sub-account.
   */
  ownerSignedAccountsAll(venueId: string): Promise<(OwnerSignedAccount & { readonly userId: string })[]>;

  /**
   * The signed action of this person that placed the order under `venueClientOrderId` (a `place_order`, an order of a
   * `place_orders`, or a `replace_order`'s replacement), or null when none of theirs did: the operator's read of a
   * customer's routed order finds the customer's own venue account through it (J-cex-spot-18 #1). Another person's order
   * under the same id is never theirs. Where two of theirs share an id, the first prepared wins.
   */
  placedOrder(userId: string, venueClientOrderId: string): Promise<StoredVenueAction | null>;

  /**
   * The trader's own labels on signed orders placed through this door on `account`, keyed by lowercase venue client
   * order id (J-derivatives-04 #2), and the type each was placed as. Another person's on the same wallet are
   * never returned.
   */
  orderLabels(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  ): Promise<OwnOrderNotes>;

  /**
   * Signed cap-relevant actions (`place_order`, `amend_order`, `update_leverage`) stored for `userId` on `account`
   * whose venue answer is not yet definite (`lastOutcome?.definite !== true`). Read before an agent key signs so a
   * process restart never drops an unsettled signed order or leverage change from the cap check.
   */
  unsettledAgentCapActions(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  ): Promise<readonly StoredVenueAction[]>;

  /**
   * The signed scheduled cancels (`schedule_cancel`) this person stored on `account`, oldest first, with the venue's
   * answers: the record of the schedule for a venue that publishes no read of it.
   */
  signedScheduledCancels(
    userId: string,
    account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
  ): Promise<readonly StoredVenueAction[]>;
}

export interface OwnerSignedAccount {
  readonly owner: string;
  readonly subAccount: string | null;
}

/** The fields of a stored action that say which account its signer owns: all `signedAccountsOf` reads. */
interface SignedAccountFields {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
  readonly subAccount: string | null;
  readonly signerRole: string;
  readonly signerAddress: string;
  readonly signedBy: string | null;
}

const accountFieldsOf = (row: StoredVenueAction): SignedAccountFields => ({
  userId: row.userId,
  venueId: row.prepared.venueId,
  owner: row.prepared.account.owner,
  subAccount: row.prepared.account.subAccount ?? null,
  signerRole: row.prepared.signer.role,
  signerAddress: row.prepared.signer.address,
  signedBy: row.signature?.signedBy ?? null,
});

/** `signedAccountsOf` for every person the rows name, sorted by person. */
function everyonesSignedAccounts(
  rows: readonly SignedAccountFields[],
  venueId: string,
): (OwnerSignedAccount & { readonly userId: string })[] {
  const users = [...new Set(rows.map((r) => r.userId))].sort();
  return users.flatMap((userId) => signedAccountsOf(rows, userId, venueId).map((a) => ({ userId, ...a })));
}

/** One account per owner and sub-account, sorted, from the stored actions that name it. */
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

/** One order a stored action sent: its venue client id, our builder fee rate on it (or null), and whether the venue took it. */
interface SentOrder {
  readonly venueClientOrderId: string;
  readonly feeBps: Amount | null;
  readonly accepted: boolean;
}

/**
 * The orders a stored action places: the one order of a `place_order` or a `replace_order`'s replacement, or each order of a `place_orders` (orders signed
 * together, J-derivatives-03 #9), each under its own client id and accepted as the venue answered that order. Any other
 * action places none. The builder-fee poster, the recon and the routing view read orders through this, so an order sent
 * together with another is ours exactly as one sent alone.
 */
export function ordersOf({ prepared, lastOutcome }: Pick<StoredVenueAction, 'prepared' | 'lastOutcome'>): readonly SentOrder[] {
  const took = !!lastOutcome?.definite && lastOutcome.accepted;
  if (prepared.intent.kind === 'place_order') {
    if (prepared.venueClientOrderId === null) return [];
    return [
      {
        venueClientOrderId: prepared.venueClientOrderId,
        feeBps: prepared.builderFee?.feeBps ?? null,
        accepted: took,
      },
    ];
  }
  if (prepared.intent.kind === 'replace_order') {
    // A cancel-and-replace places its replacement (the second answer) under the replacement's own client id.
    const placed = took && lastOutcome?.definite && lastOutcome.accepted ? lastOutcome.legs?.[1] : undefined;
    const order = prepared.intent.order;
    return [
      {
        venueClientOrderId: venueClientOrderId(prepared.venueId, order.clientOrderKey),
        feeBps: order.builderFee?.feeBps ?? null,
        accepted: placed?.accepted === true,
      },
    ];
  }
  if (prepared.intent.kind !== 'place_orders') return [];
  const legs = took && lastOutcome?.definite && lastOutcome.accepted ? (lastOutcome.legs ?? []) : [];
  return prepared.intent.orders.map((order, i) => ({
    venueClientOrderId: venueClientOrderId(prepared.venueId, order.clientOrderKey),
    feeBps: order.builderFee?.feeBps ?? null,
    accepted: took && legs[i]?.accepted === true,
  }));
}

const labelOf = (raw: string | null | undefined) => (typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null);

/** The person's own notes on their orders, by lower-case venue client order id: labels and the type each was placed as. */
export interface OwnOrderNotes {
  readonly labels: ReadonlyMap<string, string>;
  readonly types: ReadonlyMap<string, VenueOrderType>;
}

/** Client id, label and type of each order one signed action on `account` placed. */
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

/** The notes of `rows`, oldest first: where two share a client id, the first prepared wins. */
function notesFromRows(
  rows: readonly StoredVenueAction[],
  account: { readonly venueId: string; readonly owner: string; readonly subAccount: string | null },
): OwnOrderNotes {
  const labels = new Map<string, string>();
  const types = new Map<string, VenueOrderType>();
  for (const row of rows)
    for (const { id, label, type } of notesFromRow(row, account)) {
      if (label !== null && !labels.has(id)) labels.set(id, label);
      if (!types.has(id)) types.set(id, type);
    }
  return { labels, types };
}

/** Each accepted order of a signed action with our builder fee, by client id, with the fee rate it carried. */
function builderFeeRates(row: StoredVenueAction): readonly [string, Amount][] {
  if (!row.signature) return [];
  return ordersOf(row)
    .filter((o) => o.accepted && o.feeBps !== null)
    .map((o) => [o.venueClientOrderId, o.feeBps!] as [string, Amount]);
}

/** Whether a signed action placed the order under `venueClientOrderId`. */
const placesOrder = (row: StoredVenueAction, venueClientOrderId: string) =>
  !!row.signature && ordersOf(row).some((o) => o.venueClientOrderId === venueClientOrderId);
/** The venue took this row's order under the client id. */
const tookOrder = (row: StoredVenueAction, venueClientOrderId: string) =>
  ordersOf(row).some((o) => o.venueClientOrderId === venueClientOrderId && o.accepted);

/** One venue address, whatever its letter case: a hex address names the same account in upper or lower case. */
const sameAddress = (a: string | null, b: string | null) => (a === null || b === null ? a === b : a.toLowerCase() === b.toLowerCase());

/** The client ids of the orders this door stored for `account` with our builder fee attached and signed for sending. */
function sentWithOurFee(row: StoredVenueAction, venueId: string, account: { owner: string; subAccount: string | null }): string[] {
  const p = row.prepared;
  if (
    !row.signature ||
    p.venueId !== venueId ||
    !sameAddress(p.account.owner, account.owner) ||
    !sameAddress(p.account.subAccount ?? null, account.subAccount)
  )
    return [];
  return ordersOf(row)
    .filter((o) => o.feeBps !== null)
    .map((o) => o.venueClientOrderId);
}

const afterCursor = (row: StoredVenueAction, after: { createdAt: Date; businessKey: string } | null) =>
  !after ||
  row.createdAt.getTime() > after.createdAt.getTime() ||
  (row.createdAt.getTime() === after.createdAt.getTime() && row.businessKey > after.businessKey);

/** The JSON form both stores keep, so a stored action decodes to the exact action the venue prepared. */
function wire<T>(value: T): T {
  return decodeVenueWire<T>(JSON.parse(JSON.stringify(encodeVenueWire(value))));
}

export class InMemoryPreparedActionStore implements PreparedActionStore {
  private readonly rows = new Map<string, StoredVenueAction>();
  private readonly claims = new Map<string, number>();

  private readonly signedAt = new Map<string, Date>();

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
    builderFeeBases: Readonly<Record<string, Amount>> | null = null,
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
    };
    this.rows.set(id, row);
    return row;
  }

  async signOnce(userId: string, businessKey: string, signature: VenueSignature, at: Date = new Date()) {
    const id = this.id(userId, businessKey);
    const row = this.rows.get(id);
    if (!row) throw new Error(`no prepared venue action under ${businessKey}`);
    if (row.signature) return row;
    this.signedAt.set(id, at);
    const signed = { ...row, signature: wire(signature) };
    this.rows.set(id, signed);
    return signed;
  }

  async recordOutcome(userId: string, businessKey: string, outcome: VenueSubmitOutcome) {
    const id = this.id(userId, businessKey);
    const row = this.rows.get(id);
    if (!row) throw new Error(`no prepared venue action under ${businessKey}`);
    // A definite answer is never replaced by a not-definite one, and a definite accept by nothing: the order is live.
    if (row.lastOutcome?.definite && (!outcome.definite || row.lastOutcome.accepted)) return row.lastOutcome;
    const next = { ...row, lastOutcome: wire(outcome) };
    this.rows.set(id, next);
    return next.lastOutcome;
  }

  async claimSend(userId: string, businessKey: string, at: Date, until: Date) {
    const id = this.id(userId, businessKey);
    const held = this.claims.get(id);
    if (held !== undefined && held > at.getTime()) return false;
    this.claims.set(id, until.getTime());
    return true;
  }

  async releaseSend(userId: string, businessKey: string) {
    this.claims.delete(this.id(userId, businessKey));
  }

  async listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
  ) {
    return [...this.rows.values()]
      .filter(
        (r) =>
          r.userId === userId &&
          r.signature !== null &&
          r.prepared.intent.kind === 'place_order' &&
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

  async listByPrefix(userId: string, prefix: string) {
    return [...this.rows.values()].filter((r) => r.userId === userId && r.businessKey.startsWith(prefix));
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

  async placedOrder(userId: string, venueClientOrderId: string) {
    const id = venueClientOrderId.toLowerCase();
    const rows = [...this.rows.values()]
      .filter((r) => r.userId === userId && placesOrder(r, id))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
    // A close retried under its own client id after the venue refused it (J-derivatives-33 #5) is one order: the send the
    // venue took, else the first.
    return rows.find((r) => tookOrder(r, id)) ?? rows[0] ?? null;
  }

  async builderFeeOrders(venueId: string, venueClientOrderIds: readonly string[]) {
    const wanted = new Set(venueClientOrderIds);
    const out = new Map<string, Amount>();
    for (const row of this.rows.values()) {
      if (row.prepared.venueId !== venueId) continue;
      for (const [id, rate] of builderFeeRates(row)) if (wanted.has(id) && !out.has(id)) out.set(id, rate);
    }
    return out;
  }

  async sentBuilderFeeOrders(
    venueId: string,
    account: { owner: string; subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ) {
    const wanted = new Set(venueClientOrderIds);
    const out = new Set<string>();
    for (const row of this.rows.values()) for (const id of sentWithOurFee(row, venueId, account)) if (wanted.has(id)) out.add(id);
    return out;
  }

  async orderLabels(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    const rows = [...this.rows.values()]
      .filter((r) => r.userId === userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.businessKey.localeCompare(b.businessKey));
    return notesFromRows(rows, account);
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
  last_outcome: unknown;
  builder_fee_bases?: unknown;
}

function fromRow(row: Row): StoredVenueAction {
  return {
    userId: row.user_id,
    businessKey: row.business_key,
    createdAt: new Date(row.created_at),
    prepared: decodeVenueWire<PreparedVenueAction>(row.prepared),
    signature: row.signature ? decodeVenueWire<VenueSignature>(row.signature) : null,
    lastOutcome: row.last_outcome ? decodeVenueWire<VenueSubmitOutcome>(row.last_outcome) : null,
    builderFeeBases: row.builder_fee_bases ? builderFeeBasesOf(row.builder_fee_bases) : null,
  };
}

/** The stored map of decimal strings back to amounts; anything else is a row this code did not write. */
function builderFeeBasesOf(value: unknown): Readonly<Record<string, Amount>> {
  const parsed = z.record(z.string(), z.string()).parse(value);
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

export class SqlPreparedActionStore implements PreparedActionStore {
  constructor(private readonly sql: Sql) {}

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
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome, builder_fee_bases
      FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND business_key = ${businessKey}`;
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async insertOnce(
    userId: string,
    businessKey: string,
    prepared: PreparedVenueAction,
    at: Date,
    builderFeeBases: Readonly<Record<string, Amount>> | null = null,
  ) {
    const json = encodeVenueWire(prepared) as Parameters<Sql['json']>[0];
    const bases = builderFeeBases ? Object.fromEntries(Object.entries(builderFeeBases).map(([k, v]) => [k, formatAmount(v)])) : null;
    await this.sql`
      INSERT INTO trade.user_venue_actions (user_id, business_key, venue_id, kind, prepared, digest, created_at, builder_fee_bases)
      VALUES (${userId}, ${businessKey}, ${prepared.venueId}, ${prepared.intent.kind}, ${this.sql.json(json)}::jsonb, ${prepared.digest}, ${at}, ${bases && this.sql.json(bases)}::jsonb)
      ON CONFLICT (user_id, business_key) DO NOTHING`;
    const stored = await this.find(userId, businessKey);
    if (!stored) throw new Error(`the prepared venue action under ${businessKey} was not stored`);
    return stored;
  }

  async signOnce(userId: string, businessKey: string, signature: VenueSignature, at: Date) {
    const json = encodeVenueWire(signature) as Parameters<Sql['json']>[0];
    await this.sql`
      UPDATE trade.user_venue_actions SET signature = ${this.sql.json(json)}::jsonb, signed_at = ${at}
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND signature IS NULL`;
    const stored = await this.find(userId, businessKey);
    if (!stored) throw new Error(`no prepared venue action under ${businessKey}`);
    return stored;
  }

  async recordOutcome(userId: string, businessKey: string, outcome: VenueSubmitOutcome, at: Date) {
    const json = encodeVenueWire(outcome) as Parameters<Sql['json']>[0];
    await this.sql`
      UPDATE trade.user_venue_actions SET last_outcome = ${this.sql.json(json)}::jsonb, submitted_at = ${at}
      WHERE user_id = ${userId} AND business_key = ${businessKey}
        AND (last_outcome IS NULL OR last_outcome->>'definite' IS DISTINCT FROM 'true'
          OR (${outcome.definite} AND last_outcome->>'accepted' IS DISTINCT FROM 'true'))`;
    const stored = await this.find(userId, businessKey);
    if (!stored?.lastOutcome) throw new Error(`no prepared venue action under ${businessKey}`);
    return stored.lastOutcome;
  }

  async claimSend(userId: string, businessKey: string, _at: Date, until: Date) {
    const rows = await this.sql`
      UPDATE trade.user_venue_actions SET sending_until = ${until}
      WHERE user_id = ${userId} AND business_key = ${businessKey} AND (sending_until IS NULL OR sending_until <= ${until})
      RETURNING 1`;
    return rows.length === 1;
  }

  async releaseSend(userId: string, businessKey: string) {
    await this.sql`
      UPDATE trade.user_venue_actions SET sending_until = NULL WHERE user_id = ${userId} AND business_key = ${businessKey}`;
  }

  async listSignedOrders(
    userId: string,
    account: { venueId: string; owner: string },
    after: { createdAt: Date; businessKey: string } | null,
    limit: number,
  ) {
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND kind = 'place_order' AND signature IS NOT NULL AND venue_id = ${account.venueId}
        AND prepared->'account'->>'owner' = ${account.owner}
        AND (${after === null} OR (created_at, business_key) > (${after?.createdAt ?? new Date(0)}, ${after?.businessKey ?? ''}))
      ORDER BY created_at, business_key
      LIMIT ${limit}`;
    return rows.map(fromRow);
  }

  async listByPrefix(userId: string, prefix: string) {
    // starts_with, not LIKE: a key may hold `_` or `%`, which LIKE would read as wildcards.
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND starts_with(business_key, ${prefix})
      ORDER BY created_at, business_key`;
    return rows.map(fromRow);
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
    // Orders signed together carry no one client id of their own: each of their orders is matched in ordersOf.
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ${id}) OR kind IN ('place_orders', 'replace_order'))
      ORDER BY created_at, business_key`;
    const placed = rows.map(fromRow).filter((r) => placesOrder(r, id));
    return placed.find((r) => tookOrder(r, id)) ?? placed[0] ?? null;
  }

  async builderFeeOrders(venueId: string, venueClientOrderIds: readonly string[]) {
    const out = new Map<string, Amount>();
    if (venueClientOrderIds.length === 0) return out;
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ANY(${this.sql.array([...venueClientOrderIds])}))
          OR kind IN ('place_orders', 'replace_order'))
      ORDER BY created_at, user_id, business_key`;
    const wanted = new Set(venueClientOrderIds);
    // Orders signed together carry no one client id of their own: each of their orders is matched in ordersOf.
    for (const row of rows.map(fromRow))
      for (const [id, rate] of builderFeeRates(row)) if (wanted.has(id) && !out.has(id)) out.set(id, rate);
    return out;
  }

  async sentBuilderFeeOrders(
    venueId: string,
    account: { owner: string; subAccount: string | null },
    venueClientOrderIds: readonly string[],
  ) {
    const out = new Set<string>();
    if (venueClientOrderIds.length === 0) return out;
    const rows = await this.sql<Row[]>`
      SELECT user_id, business_key, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE venue_id = ${venueId} AND signature IS NOT NULL
        AND ((kind = 'place_order' AND prepared->>'venueClientOrderId' = ANY(${this.sql.array([...venueClientOrderIds])}))
          OR kind IN ('place_orders', 'replace_order'))
        AND lower(prepared->'account'->>'owner') = lower(${account.owner})`;
    const wanted = new Set(venueClientOrderIds);
    for (const row of rows.map(fromRow)) for (const id of sentWithOurFee(row, venueId, account)) if (wanted.has(id)) out.add(id);
    return out;
  }

  async orderLabels(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    const StoredRow = z.object({
      user_id: z.string(),
      business_key: z.string(),
      created_at: z.date(),
      prepared: z.unknown(),
      signature: z.unknown(),
      last_outcome: z.unknown(),
    });
    const rows = StoredRow.array().parse(
      await this.sql`
      SELECT user_id, business_key, created_at, prepared, signature, last_outcome FROM trade.user_venue_actions
      WHERE user_id = ${userId} AND venue_id = ${account.venueId} AND signature IS NOT NULL
        AND kind IN ('place_order', 'place_orders', 'replace_order')
        AND lower(prepared->'account'->>'owner') = lower(${account.owner})
      ORDER BY created_at, business_key`,
    );
    return notesFromRows(rows.map(fromRow), account);
  }

  async unsettledAgentCapActions(userId: string, account: { venueId: string; owner: string; subAccount: string | null }) {
    const subMatch =
      account.subAccount === null
        ? this.sql`(prepared #>> '{account,subAccount}') IS NULL`
        : this.sql`lower(prepared #>> '{account,subAccount}') = lower(${account.subAccount})`;
    const StoredRow = z.object({
      user_id: z.string(),
      business_key: z.string(),
      created_at: z.date(),
      prepared: z.unknown(),
      signature: z.unknown(),
      last_outcome: z.unknown(),
    });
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
    const StoredRow = z.object({
      user_id: z.string(),
      business_key: z.string(),
      created_at: z.date(),
      prepared: z.unknown(),
      signature: z.unknown(),
      last_outcome: z.unknown(),
    });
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
