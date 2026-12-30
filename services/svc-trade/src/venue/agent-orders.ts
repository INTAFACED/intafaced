import { add, compare, div, formatAmount, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { isApiKeyPrincipal, type Principal } from '@intafaced/auth';
import type { StepUpCheck } from '@intafaced/contracts';
import type { TypedDataDefinition } from 'viem';
import {
  AgentCapError,
  CappedAgentSigner,
  VenueRefusalError,
  hasSubAccountReads,
  isTestVenue,
  type AgentCap,
  type AgentCapMarks,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UpdateLeverageIntent,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrder,
  type VenueRefusal,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import {
  AGENT_CONNECT_STEP_UP_SCOPE,
  AgentAccountError,
  assertPerson,
  capErrorAs,
  type AgentAccountValues,
  type NextSignature,
} from './agent-account.js';
import type { AgentAccountRecord, AgentAccountStore } from './agent-account-store.js';
import type { AgentConnectionRecord, AgentConnectionStore } from './agent-connection-store.js';
import { isConfinedAgentKey } from './agent-key-confinement.js';
import type { AgentKeyReader } from './agent-key-read-client.js';
import { agentKeyFor } from './agent-key.js';
import type { AccountFreezeRead } from '../quant/live-run/ports.js';
import { assertNotSelfFrozen, freezePrincipal } from './self-freeze.js';
import { dailyLossOf, startOfUtcDay } from './daily-loss.js';
import { refusedWords } from './door-refusal.js';
import { AGENT_ORDER_PREFIX, UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';

const AGENT_KEY_TRADE_SCOPES: ReadonlySet<string> = new Set(['trade:read', 'trade:write']);

export const agentOrderKey = (keyId: string, clientOrderId: string) => `${AGENT_ORDER_PREFIX}${keyId}:${clientOrderId}`;
const agentLeverageKey = (keyId: string, clientOrderId: string) => `agent:leverage:${keyId}:${clientOrderId}`;
export const agentRevokeKey = (accountId: string) => `agent:account:${accountId}:revoke`;
const agentRevokeCancelKey = (keyId: string, orderKey: string) => `agent:revoke:${keyId}:cancel:${orderKey}`;
const revokeCancelPrefix = (keyId: string) => `agent:revoke:${keyId}:cancel:`;
const ONE_X_BPS = 10_000;
const LEVERAGE_RE = /^[1-9][0-9]{0,2}$/;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT_ORDER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const DECIMAL_RE = /^[0-9]+(\.[0-9]+)?$/;
const TWO = parseAmount('2');

export class AgentVenueRefusal extends Error {
  constructor(
    readonly refusal: VenueRefusal,
    readonly venueName: string,
    readonly actionKey: string,
  ) {
    super(refusedWords(venueName, 'the order', refusal));
    this.name = 'AgentVenueRefusal';
  }
}

export interface AgentConnectionView {
  readonly keyId: string;
  readonly accountId: string;
  readonly subAccount: string | null;
  readonly connectedAt: Date;
  readonly expiry: { readonly known: true; readonly expiresAt: Date | null } | { readonly known: false };
}

export interface AgentRevokeView {
  readonly keyId: string;
  readonly accountId: string;
  readonly subAccount: string | null;
  readonly endedAt: Date;
  readonly cancels: readonly {
    readonly orderKey: string;
    readonly venueClientOrderId: string | null;
    readonly symbol: string;
    readonly state: 'cancelled' | 'refused' | 'unknown';
  }[];
  readonly agentKeyDropped: boolean;
  readonly agent: { readonly address: string; readonly onVenue: boolean };
  readonly next: NextSignature | null;
  readonly test: boolean;
}

export interface AgentOrderView {
  readonly actionKey: string;
  readonly clientOrderId: string;
  readonly origin: string;
  readonly venueId: string;
  readonly account: { readonly owner: string; readonly subAccount: string };
  readonly state: 'accepted' | 'unknown';
  readonly order: UserVenueOrder | null;
  readonly asOf: Date | null;
  readonly replayed: boolean;
  readonly test: boolean;
}

export interface AgentOrdersDeps {
  readonly door: UserVenueDoor;
  readonly accounts: AgentAccountStore;
  readonly connections: AgentConnectionStore;
  readonly keys: AgentKeyReader;
  readonly stepUp: StepUpCheck;
  readonly values: AgentAccountValues;
  readonly freeze: AccountFreezeRead | null;
  readonly now: () => Date;
}

function uuid(value: unknown, label: string): string {
  const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!UUID_RE.test(v)) throw new AgentAccountError('agents.account_request_invalid', `${label} must be a UUID`, 400);
  return v;
}

function orderInvalid(message: string): never {
  throw new AgentAccountError('agents.order_request_invalid', message, 400);
}

function amountOf(value: unknown, label: string): Amount {
  let v: Amount;
  if (typeof value === 'bigint') v = value;
  else if (typeof value === 'string' && DECIMAL_RE.test(value.trim())) v = parseAmount(value.trim());
  else orderInvalid(`${label} must be a decimal string (never a JSON number)`);
  if (compare(v, ZERO) <= 0) orderInvalid(`${label} must be above zero`);
  return v;
}

function midOf(book: { bids: readonly { price: Amount }[]; asks: readonly { price: Amount }[] }) {
  const bid = book.bids[0]?.price;
  const ask = book.asks[0]?.price;
  return bid !== undefined && ask !== undefined
    ? { known: true as const, value: div(add(bid, ask), TWO, 'half-up') }
    : { known: false as const };
}

const EXITS_STILL_PASS = 'orders that only close (reduce-only on a perpetual, a sell on spot) still go through';

function addsRisk(order: Pick<PlaceUserOrderIntent, 'reduceOnly' | 'side'>, kind: 'spot' | 'perpetual'): boolean {
  return !order.reduceOnly && (order.side === 'buy' || kind !== 'spot');
}

export class AgentOrders {
  private readonly signers = new Map<string, CappedAgentSigner>();
  private readonly holdingMarks = new Map<string, Map<string, Amount | null>>();
  private readonly orderMarks = new Map<string, Map<string, Amount | null>>();
  /** How many orders of each account are being placed right now. */
  private readonly placing = new Map<string, number>();

  constructor(private readonly deps: AgentOrdersDeps) {}

  async connect(
    principal: Principal,
    accountId: string,
    req: { keyId?: unknown; stepUpApprovalId?: string | null },
  ): Promise<AgentConnectionView> {
    assertPerson(principal);
    const id = uuid(accountId, 'accountId');
    const keyId = uuid(req.keyId, 'keyId');
    const account = await this.deps.accounts.find(principal.userId, id);
    if (!account) throw new AgentAccountError('agents.account_unknown', `no agent account ${id} on this login`, 404);
    if (account.status !== 'open') {
      throw new AgentAccountError(
        'agents.account_not_open',
        `agent account ${id} is ${account.status}; only an open one can be connected`,
        409,
      );
    }
    await this.notRevoked(principal, account);
    await assertNotSelfFrozen(this.deps.freeze, principal.userId, 'connecting an assistant to an agent account');
    const key = await this.deps.keys.read(principal.userId, keyId);
    if (key === null) {
      throw new AgentAccountError(
        'agents.key_read_unavailable',
        'the key could not be checked with identity just now; nothing was connected',
        503,
      );
    }
    if (key.state === 'none') throw new AgentAccountError('agents.key_unknown', `no API key ${keyId} on this login`, 404);
    if (key.revoked) throw new AgentAccountError('agents.key_revoked', `API key ${keyId} is revoked or past its end date`, 409);
    if (key.kind !== 'agent') {
      throw new AgentAccountError(
        'agents.key_not_agent',
        'only a key tagged Agent can trade an agent account; make one as an agent key',
        422,
      );
    }
    const extra = key.scopes.filter((s) => !AGENT_KEY_TRADE_SCOPES.has(s));
    if (extra.length > 0 || !key.scopes.includes('trade:write')) {
      throw new AgentAccountError(
        'agents.key_scope_not_trade',
        extra.length > 0
          ? `an assistant's key holds trade scopes only; this one also holds ${extra.join(', ')}`
          : "an assistant's key needs trade:write to place orders",
        422,
        { scopes: key.scopes },
      );
    }
    const expiresAt = key.expiresAt ? new Date(key.expiresAt) : null;
    const existing = await this.deps.connections.active(keyId);
    if (existing) return this.connectedOrRefused(existing, principal.userId, id, account, expiresAt);
    if (expiresAt !== null) await this.withinVenueAgentMax(expiresAt);
    await this.deps.stepUp.require({
      scope: AGENT_CONNECT_STEP_UP_SCOPE,
      userId: principal.userId,
      sessionId: principal.sid,
      approvalId: req.stepUpApprovalId,
      fields: { keyId, accountId: id },
      requestId: `venue.agentConnect:${keyId}`,
    });
    const stored = await this.deps.connections.connectOnce({
      keyId,
      userId: principal.userId,
      accountId: id,
      createdAt: this.deps.now(),
      endedAt: null,
    });
    return this.connectedOrRefused(stored, principal.userId, id, account, expiresAt);
  }

  private async withinVenueAgentMax(expiresAt: Date): Promise<void> {
    const venue = (await this.deps.door.venue()).venue;
    const maxMs = venue.agentValidityMaxMs;
    if (maxMs === undefined || !Number.isSafeInteger(maxMs) || maxMs <= 0) {
      throw new AgentAccountError(
        'agents.venue_agent_expiry_max_unknown',
        `${venue.displayName} declares no longest agent permission, so a key with an end date can't be connected; make the key without one or try another venue`,
        422,
        { venue: venue.displayName },
      );
    }
    const latest = new Date(this.deps.now().getTime() + maxMs);
    if (expiresAt.getTime() > latest.getTime()) {
      const days = maxMs / 86_400_000;
      const max = Number.isInteger(days) ? `${days} days` : `${Math.floor(maxMs / 1000)} seconds`;
      throw new AgentAccountError(
        'agents.key_expiry_above_venue_max',
        `${venue.displayName} lets an agent permission last at most ${max}; this key ends ${expiresAt.toISOString()}, after the latest allowed end date ${latest.toISOString()}`,
        422,
        { venue: venue.displayName, maxDays: days, latestExpiresAt: latest.toISOString(), expiresAt: expiresAt.toISOString() },
      );
    }
  }

  private connectedOrRefused(
    c: AgentConnectionRecord,
    userId: string,
    accountId: string,
    a: AgentAccountRecord,
    expiresAt: Date | null,
  ): AgentConnectionView {
    if (c.userId !== userId || c.accountId !== accountId) {
      throw new AgentAccountError('agents.key_already_connected', `API key ${c.keyId} already trades another agent account`, 409);
    }
    return {
      keyId: c.keyId,
      accountId: c.accountId,
      subAccount: a.subAccount,
      connectedAt: c.createdAt,
      expiry: { known: true, expiresAt },
    };
  }

  async connections(principal: Principal): Promise<readonly AgentConnectionView[]> {
    assertPerson(principal);
    const rows = await this.deps.connections.listActive(principal.userId);
    const out: AgentConnectionView[] = [];
    for (const c of rows) {
      const a = await this.deps.accounts.find(principal.userId, c.accountId);
      const key = await this.deps.keys.read(principal.userId, c.keyId);
      const expiry: AgentConnectionView['expiry'] =
        key?.state === 'found' && key.expiresAt !== undefined
          ? { known: true, expiresAt: key.expiresAt === null ? null : new Date(key.expiresAt) }
          : { known: false };
      out.push({ keyId: c.keyId, accountId: c.accountId, subAccount: a?.subAccount ?? null, connectedAt: c.createdAt, expiry });
    }
    return out;
  }

  /**
   * The assistants that may still open something. Once its key is ended one sends nothing new, and it is on its way as long as an order of it is being
   * placed or rests at the exchange, or the end of its permission isn't written down yet.
   */
  async acting(principal: Principal): Promise<readonly { readonly id: string; readonly isOnItsWay: boolean }[]> {
    assertPerson(principal);
    const { connections, accounts, door } = this.deps;
    const [active, ended] = await Promise.all([connections.listActive(principal.userId), connections.listEnded(principal.userId)]);
    const newest = ended.filter((one, at) => ended.findIndex(({ accountId }) => accountId === one.accountId) === at);
    const venue = await door.venue();
    const left = await Promise.all(
      newest.map(async ({ keyId, accountId }) => {
        const a = await accounts.find(principal.userId, accountId);
        if (!a || a.status !== 'open' || a.subAccount === null || a.venueId !== venue.venue.id) return null;
        const isLeft =
          (this.placing.get(accountId) ?? 0) > 0 ||
          (await door.stored(principal, agentRevokeKey(accountId))) === null ||
          (await venue.openOrders({ venueId: a.venueId, owner: a.owner, subAccount: a.subAccount })).value.some((o) => !o.reduceOnly);
        return isLeft ? { id: keyId, isOnItsWay: true } : null;
      }),
    );
    return [...active.map(({ keyId }) => ({ id: keyId, isOnItsWay: false })), ...left.filter((one) => one !== null)];
  }

  private async whilePlacing<T>(accountId: string, does: () => Promise<T>): Promise<T> {
    this.placing.set(accountId, (this.placing.get(accountId) ?? 0) + 1);
    try {
      return await does();
    } finally {
      this.placing.set(accountId, (this.placing.get(accountId) ?? 1) - 1);
    }
  }

  async confined(principal: Principal): Promise<boolean> {
    return isConfinedAgentKey(this.deps.connections, principal);
  }

  private async boundAccount(principal: Principal): Promise<{ keyId: string; account: AgentAccountRecord & { subAccount: string } }> {
    if (!isApiKeyPrincipal(principal) || principal.sub_account) {
      throw new AgentAccountError(
        'agents.order_needs_agent_key',
        "this route is the assistant's: it is called with the agent API key connected to an agent account",
        403,
      );
    }
    const keyId = (principal.kid ?? '').toLowerCase();
    const c = UUID_RE.test(keyId) ? await this.deps.connections.active(keyId) : null;
    if (!c || c.userId !== principal.userId) {
      throw new AgentAccountError('agents.key_not_connected', 'this API key is not connected to an agent account', 403);
    }
    const a = await this.deps.accounts.find(principal.userId, c.accountId);
    if (!a || a.status !== 'open' || a.subAccount === null) {
      throw new AgentAccountError(
        'agents.account_not_open',
        `the agent account this key trades is ${a?.status ?? 'gone'}; nothing is placed`,
        409,
        { accountId: c.accountId },
      );
    }
    await this.notRevoked(principal, a);
    return { keyId, account: a as AgentAccountRecord & { subAccount: string } };
  }

  private async notRevoked(principal: Principal, a: AgentAccountRecord): Promise<void> {
    if (await this.deps.door.stored(principal, agentRevokeKey(a.accountId))) {
      throw new AgentAccountError(
        'agents.agent_revoked',
        `the assistant on agent account ${a.accountId} was revoked; its agent key signs nothing more`,
        409,
        { accountId: a.accountId },
      );
    }
  }

  async revokesWaiting(principal: Principal): Promise<readonly { readonly keyId: string; readonly accountId: string }[]> {
    assertPerson(principal);
    const out: { keyId: string; accountId: string }[] = [];
    const seen = new Set<string>();
    for (const c of await this.deps.connections.listEnded(principal.userId)) {
      if (seen.has(c.accountId)) continue;
      seen.add(c.accountId);
      const stored = await this.deps.door.stored(principal, agentRevokeKey(c.accountId));
      if (!stored) continue;
      const taken = stored.lastOutcome?.definite === true && stored.lastOutcome.accepted;
      if (!taken) out.push({ keyId: c.keyId, accountId: c.accountId });
    }
    return out;
  }

  async revoke(
    principal: Principal,
    keyIdRaw: string,
    req: { actionKey?: unknown; signature?: VenueSignature } = {},
  ): Promise<AgentRevokeView> {
    assertPerson(principal);
    const keyId = uuid(keyIdRaw, 'keyId');
    const c = await this.deps.connections.latest(keyId);
    if (!c || c.userId !== principal.userId) {
      throw new AgentAccountError('agents.key_not_connected', `API key ${keyId} trades no agent account of this login`, 404);
    }
    const a = await this.deps.accounts.find(principal.userId, c.accountId);
    if (!a || a.subAccount === null) {
      throw new AgentAccountError('agents.account_unknown', `the agent account of API key ${keyId} is not on this login`, 404);
    }
    const sub: UserVenueAccount = { venueId: a.venueId, owner: a.owner, subAccount: a.subAccount };
    const revokeKey = agentRevokeKey(a.accountId);
    if (req.signature !== undefined && req.actionKey !== revokeKey) {
      throw new AgentAccountError(
        'agents.account_action_unknown',
        `${JSON.stringify(req.actionKey ?? null)} is not this assistant's revoke; it is ${revokeKey}`,
        404,
      );
    }
    const endedAt = c.endedAt ?? (await this.deps.connections.end(keyId, this.deps.now()))?.endedAt;
    if (!endedAt) throw new Error(`the connection of key ${keyId} did not end`);

    const venue = await this.deps.door.venue();
    if (a.venueId !== venue.venue.id) {
      throw new AgentAccountError('agents.account_not_open', `agent account ${a.accountId} is on ${a.venueId}, not ${venue.venue.id}`, 409);
    }
    const dropped = (await this.deps.door.stored(principal, revokeKey)) !== null;
    if (!dropped) await this.cancelResting(principal, a as AgentAccountRecord & { subAccount: string }, keyId, venue, sub);
    if (!dropped) {
      await this.deps.door.prepare(
        principal,
        {
          owner: a.owner,
          subAccount: a.subAccount,
          signer: { role: 'owner', address: a.owner },
          intent: { kind: 'revoke_agent', agentAddress: a.agentAddress },
          actionKey: revokeKey,
        },
        { agentAccount: true },
      );
    }
    this.signers.delete(a.agentAddress);
    this.holdingMarks.delete(a.agentAddress);
    this.orderMarks.delete(a.agentAddress);
    if (req.signature !== undefined) await this.deps.door.submit(principal, revokeKey, req.signature, { agentAccount: true });

    if (!hasSubAccountReads(venue)) throw new Error(`${venue.venue.displayName} offers no sub-account reads`);
    const onVenue = (await venue.agents(sub)).value.some((x) => x.address.toLowerCase() === a.agentAddress);
    const stored = await this.deps.door.stored(principal, revokeKey);
    const cancels = (await this.deps.door.storedByPrefix(principal, revokeCancelPrefix(keyId)))
      .slice()
      .sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || x.businessKey.localeCompare(y.businessKey))
      .map((row) => {
        const intent = row.prepared.intent;
        const o = row.lastOutcome;
        return {
          orderKey: row.businessKey.slice(revokeCancelPrefix(keyId).length),
          venueClientOrderId: row.prepared.venueClientOrderId ?? null,
          symbol: intent.kind === 'cancel_order' ? intent.symbol : '',
          state: o?.definite ? (o.accepted ? ('cancelled' as const) : ('refused' as const)) : ('unknown' as const),
        };
      });
    return {
      keyId,
      accountId: a.accountId,
      subAccount: a.subAccount,
      endedAt,
      cancels,
      agentKeyDropped:
        stored !== null &&
        !this.signers.has(a.agentAddress) &&
        !this.holdingMarks.has(a.agentAddress) &&
        !this.orderMarks.has(a.agentAddress),
      agent: { address: a.agentAddress, onVenue },
      next:
        stored && onVenue
          ? { actionKey: revokeKey, step: 'revoke_agent', prepared: stored.prepared, signed: stored.signature !== null }
          : null,
      test: isTestVenue(venue.venue),
    };
  }

  async applySelfFreeze(userId: string): Promise<{ readonly connections: number; readonly accounts: number }> {
    const principal = freezePrincipal(userId, 'none');
    const now = this.deps.now();
    const connections = await this.deps.connections.listActive(userId);
    for (const c of connections) await this.deps.connections.end(c.keyId, now);
    for (const c of connections) {
      try {
        await this.revoke(principal, c.keyId);
      } catch (error) {
        if (error instanceof AgentAccountError && (error.code === 'agents.account_unknown' || error.code === 'agents.account_not_open'))
          continue;
        throw error;
      }
    }
    let accounts = 0;
    const venue = await this.deps.door.venue();
    for (const a of await this.deps.accounts.list(userId)) {
      if (a.status !== 'open' || a.subAccount === null || a.venueId !== venue.venue.id) continue;
      accounts += 1;
      const revokeKey = agentRevokeKey(a.accountId);
      if ((await this.deps.door.stored(principal, revokeKey)) === null) {
        await this.deps.door.prepare(
          principal,
          {
            owner: a.owner,
            subAccount: a.subAccount,
            signer: { role: 'owner', address: a.owner },
            intent: { kind: 'revoke_agent', agentAddress: a.agentAddress },
            actionKey: revokeKey,
          },
          { agentAccount: true },
        );
      }
      this.signers.delete(a.agentAddress);
      this.holdingMarks.delete(a.agentAddress);
      this.orderMarks.delete(a.agentAddress);
    }
    return { connections: connections.length, accounts };
  }

  private async cancelResting(
    principal: Principal,
    a: AgentAccountRecord & { subAccount: string },
    keyId: string,
    venue: UserVenue,
    sub: UserVenueAccount,
  ): Promise<void> {
    const resting = (await venue.openOrders(sub)).value;
    if (resting.length === 0) return;
    const mine = new Map(
      (await this.deps.door.storedByPrefix(principal, `${AGENT_ORDER_PREFIX}${keyId}:`))
        .filter((row) => row.prepared.intent.kind === 'place_order' && row.prepared.venueClientOrderId)
        .map((row) => [row.prepared.venueClientOrderId as string, row.businessKey]),
    );
    const seed = this.deps.values.keySeed;
    for (const order of resting) {
      const orderKey = order.venueClientOrderId ? mine.get(order.venueClientOrderId) : undefined;
      if (!orderKey) continue;
      const key = agentRevokeCancelKey(keyId, orderKey);
      const stored = await this.deps.door.stored(principal, key);
      if (stored?.lastOutcome?.definite) continue;
      let signature = stored?.signature ?? null;
      if (!signature) {
        if (seed === null)
          throw new AgentAccountError(
            'agents.agent_key_unset',
            'the agent key secret is not set (owner value blank), so the cancel is not signed',
            422,
          );
        const prepared = (
          await this.deps.door.prepare(
            principal,
            {
              owner: a.owner,
              subAccount: a.subAccount,
              signer: { role: 'agent', address: a.agentAddress },
              intent: { kind: 'cancel_order', symbol: order.symbol, clientOrderKey: orderKey },
              actionKey: key,
            },
            { agentAccount: true },
          )
        ).prepared;
        if (
          prepared.account.subAccount !== a.subAccount ||
          prepared.account.owner.toLowerCase() !== a.owner ||
          prepared.signer.address.toLowerCase() !== a.agentAddress
        ) {
          throw new Error(`revoke cancel ${key} was prepared outside its agent sub-account; nothing is signed`);
        }
        const cap: AgentCap = {
          account: sub,
          agentAddress: a.agentAddress,
          asset: a.asset,
          cap: a.cap,
          validUntil: null,
          revokedAt: this.deps.now(),
        };
        await this.notRevoked(principal, a);
        ({ signature } = await this.signerFor(a, venue, seed).sign(prepared, cap));
      }
      await this.deps.door.submit(principal, key, signature, { agentAccount: true });
    }
  }

  private signerFor(a: AgentAccountRecord, venue: UserVenue, seed: string): CappedAgentSigner {
    let s = this.signers.get(a.agentAddress);
    if (!s) {
      const holding = new Map<string, Amount | null>();
      const priced = new Map<string, Amount | null>();
      const look =
        (m: Map<string, Amount | null>): AgentCapMarks =>
        (asset) => {
          const v = m.get(asset);
          return v === undefined || v === null ? { known: false } : { known: true, value: v };
        };
      const key = agentKeyFor(seed, a.userId, a.accountId);
      if (key.address.toLowerCase() !== a.agentAddress)
        throw new Error(`agent key of account ${a.accountId} does not derive to its approved address`);
      s = new CappedAgentSigner({
        sign: async (prepared: PreparedVenueAction): Promise<VenueSignature> => ({
          digest: prepared.digest,
          signature: await key.signTypedData(prepared.typedData as TypedDataDefinition),
          signedBy: key.address.toLowerCase(),
        }),
        venue,
        marks: look(holding),
        priceMarks: look(priced),
        bounds: this.deps.values.bounds,
        pending: (account) => this.deps.door.pendingAgentActions(a.userId, account),
        now: this.deps.now,
      });
      this.signers.set(a.agentAddress, s);
      this.holdingMarks.set(a.agentAddress, holding);
      this.orderMarks.set(a.agentAddress, priced);
    }
    return s;
  }

  private async refreshMarks(a: AgentAccountRecord, venue: UserVenue, sub: UserVenueAccount, symbol: string, baseAsset: string) {
    const holding = this.holdingMarks.get(a.agentAddress);
    const priced = this.orderMarks.get(a.agentAddress);
    if (!holding || !priced) {
      throw new AgentAccountError(
        'agents.agent_revoked',
        `the assistant on agent account ${a.accountId} was revoked; its agent key signs nothing more`,
        409,
        { accountId: a.accountId },
      );
    }
    const [markets, balances] = await Promise.all([venue.markets(sub), venue.balances(sub)]);
    const orderMid = midOf((await venue.book(symbol, 1)).value);
    priced.set(baseAsset, orderMid.known ? orderMid.value : null);
    for (const b of balances.value) {
      if (b.asset === a.asset || compare(b.total, ZERO) === 0) continue;
      const m = markets.value.find((x) => x.kind === 'spot' && x.baseAsset === b.asset && x.quoteAsset === a.asset);
      const mid = m ? midOf((await venue.book(m.symbol, 1)).value) : { known: false as const };
      holding.set(b.asset, mid.known ? mid.value : null);
    }
  }

  async place(principal: Principal, req: Record<string, unknown>): Promise<AgentOrderView> {
    await assertNotSelfFrozen(this.deps.freeze, principal.userId, "an assistant's order");
    const { account } = await this.boundAccount(principal);
    return this.whilePlacing(account.accountId, () => this.placeOn(principal, req));
  }

  private async placeOn(principal: Principal, req: Record<string, unknown>): Promise<AgentOrderView> {
    // Read once more, now that whoever ends the key sees that an order is being placed.
    const { keyId, account: a } = await this.boundAccount(principal);
    const seed = this.deps.values.keySeed;
    if (seed === null)
      throw new AgentAccountError(
        'agents.agent_key_unset',
        'the agent key secret is not set (owner value blank), so nothing is signed',
        422,
      );
    const clientOrderId = typeof req.clientOrderId === 'string' ? req.clientOrderId.trim() : '';
    if (!CLIENT_ORDER_ID_RE.test(clientOrderId))
      orderInvalid('clientOrderId must be 1 to 64 letters, digits, - or _ that the assistant chose once for this order');
    const side = req.side;
    if (side !== 'buy' && side !== 'sell') orderInvalid('side must be buy or sell');
    const type = req.type ?? 'limit';
    if (type !== 'limit' && type !== 'market') orderInvalid('type must be limit or market');
    const timeInForce = req.timeInForce ?? (type === 'market' ? 'IOC' : 'GTC');
    if (timeInForce !== 'GTC' && timeInForce !== 'IOC' && timeInForce !== 'ALO') orderInvalid('timeInForce must be GTC, IOC or ALO');
    const symbol = typeof req.symbol === 'string' ? req.symbol.trim() : '';
    if (!/^\S{1,64}$/.test(symbol)) orderInvalid('symbol must be a venue market symbol');
    const amount = amountOf(req.amount, 'amount');
    const price = amountOf(req.price, 'price (on a market order, the worst price accepted)');
    if (req.reduceOnly !== undefined && typeof req.reduceOnly !== 'boolean') orderInvalid('reduceOnly must be true or false');
    const reduceOnly = req.reduceOnly === true;
    if (req.leverage !== undefined && (typeof req.leverage !== 'string' || !LEVERAGE_RE.test(req.leverage.trim())))
      orderInvalid('leverage must be a whole number of times, as a string ("3" is 3x)');
    const leverageBps = typeof req.leverage === 'string' ? Number(req.leverage.trim()) * ONE_X_BPS : null;

    const key = agentOrderKey(keyId, clientOrderId);
    const venue = await this.deps.door.venue();
    const sub: UserVenueAccount = { venueId: venue.venue.id, owner: a.owner, subAccount: a.subAccount };
    if (a.venueId !== venue.venue.id) {
      throw new AgentAccountError('agents.account_not_open', `agent account ${a.accountId} is on ${a.venueId}, not ${venue.venue.id}`, 409);
    }

    const stored = await this.deps.door.stored(principal, key);
    if (stored?.signature) {
      const was = stored.prepared.intent;
      const same =
        was.kind === 'place_order' &&
        was.symbol === symbol &&
        was.side === side &&
        was.type === type &&
        was.amount === amount &&
        was.price === price &&
        was.timeInForce === timeInForce &&
        was.reduceOnly === reduceOnly;
      if (!same) {
        throw new UserVenueDoorError(
          `the clientOrderId ${clientOrderId} was already used for a different order; a new order needs a new clientOrderId`,
          'idempotency.conflict',
          409,
        );
      }
      return this.readBackOrResend(principal, a, keyId, clientOrderId, key, stored.signature, venue);
    }

    const market = (await venue.markets(sub)).value.find((m) => m.symbol === symbol);
    if (!market)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'unknown_market',
        detail: `${symbol} is not listed on ${venue.venue.displayName}`,
      });
    const perp = market.kind === 'perpetual';
    if (!perp && market.kind !== 'spot') orderInvalid(`${symbol} is a ${market.kind} market; an assistant trades spot and perpetuals`);
    if (!perp && reduceOnly) orderInvalid('reduceOnly is not taken on a spot order');
    if (!perp && leverageBps !== null) orderInvalid('leverage is not taken on a spot order');
    if (perp && !reduceOnly && leverageBps === null)
      orderInvalid('an opening perpetual order names its leverage ("leverage": "3"); it opens isolated on the agent account');
    if (perp && reduceOnly && leverageBps !== null) orderInvalid("a reduce-only order closes at the position's own leverage");
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol,
      side,
      type,
      amount,
      price,
      timeInForce,
      reduceOnly,
      clientOrderKey: key,
      builderFee: null,
    };
    this.withinAccountLimits(a, intent, leverageBps);
    if (addsRisk(intent, market.kind)) await this.withinDailyLoss(a, venue, sub);
    await this.notRevoked(principal, a);
    const signer = this.signerFor(a, venue, seed);
    const cap: AgentCap = { account: sub, agentAddress: a.agentAddress, asset: a.asset, cap: a.cap, validUntil: null, revokedAt: null };
    if (perp && leverageBps !== null) {
      await this.refreshMarks(a, venue, sub, symbol, market.baseAsset);
      await this.isolatedAt(
        principal,
        a,
        signer,
        cap,
        venue,
        sub,
        {
          kind: 'update_leverage',
          symbol,
          leverageBps,
          marginMode: 'isolated',
        },
        agentLeverageKey(keyId, clientOrderId),
      );
    }
    let prepared: PreparedVenueAction;
    try {
      prepared = (
        await this.deps.door.prepare(
          principal,
          { owner: a.owner, subAccount: a.subAccount, signer: { role: 'agent', address: a.agentAddress }, intent },
          { agentAccount: true },
        )
      ).prepared;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    if (
      prepared.account.venueId !== sub.venueId ||
      prepared.account.owner.toLowerCase() !== a.owner ||
      prepared.account.subAccount !== a.subAccount ||
      prepared.signer.role !== 'agent' ||
      prepared.signer.address.toLowerCase() !== a.agentAddress
    ) {
      throw new Error(`agent order ${key} was prepared outside its agent sub-account; nothing is signed`);
    }

    await this.notRevoked(principal, a);
    await this.refreshMarks(a, venue, sub, symbol, market.baseAsset);
    await this.notRevoked(principal, a);
    let signature: VenueSignature;
    try {
      ({ signature } = await signer.sign(prepared, cap));
    } catch (error) {
      await this.deps.door.abandon(principal, key);
      throw this.signRefusal(error, venue, key);
    }
    // Its key may have been ended since. The last look before it leaves.
    if (!(await this.deps.connections.active(keyId))) {
      await this.deps.door.abandon(principal, key);
      throw new AgentAccountError('agents.key_not_connected', 'this API key is not connected to an agent account any more', 403);
    }
    return this.send(principal, a, keyId, clientOrderId, key, signature, venue, false);
  }

  async placeOnAccount(
    principal: Principal,
    accountId: string,
    key: string,
    order: { symbol: string; side: 'buy' | 'sell'; amount: Amount; price: Amount; timeInForce: 'GTC' | 'IOC' },
  ): Promise<AgentOrderView> {
    const seed = this.deps.values.keySeed;
    if (seed === null)
      throw new AgentAccountError(
        'agents.agent_key_unset',
        'the agent key secret is not set (owner value blank), so nothing is signed',
        422,
      );
    const a = await this.deps.accounts.find(principal.userId, accountId);
    if (!a || a.status !== 'open' || a.subAccount === null) {
      throw new AgentAccountError(
        'agents.account_not_open',
        `agent account ${accountId} is ${a?.status ?? 'gone'}; nothing is placed`,
        409,
        {
          accountId,
        },
      );
    }
    const account = a as AgentAccountRecord & { subAccount: string };
    await this.notRevoked(principal, account);
    if (compare(order.amount, ZERO) <= 0 || compare(order.price, ZERO) <= 0) orderInvalid('amount and price must be above zero');
    const venue = await this.deps.door.venue();
    if (account.venueId !== venue.venue.id) {
      throw new AgentAccountError(
        'agents.account_not_open',
        `agent account ${accountId} is on ${account.venueId}, not ${venue.venue.id}`,
        409,
      );
    }
    const sub: UserVenueAccount = { venueId: venue.venue.id, owner: account.owner, subAccount: account.subAccount };
    const tag = key.split(':')[0] ?? 'copy';
    const stored = await this.deps.door.stored(principal, key);
    if (stored?.signature) {
      const was = stored.prepared.intent;
      if (
        was.kind !== 'place_order' ||
        was.symbol !== order.symbol ||
        was.side !== order.side ||
        was.amount !== order.amount ||
        was.price !== order.price ||
        was.timeInForce !== order.timeInForce
      ) {
        throw new UserVenueDoorError(`the key ${key} was already used for a different order`, 'idempotency.conflict', 409);
      }
      return this.readBackOrResend(principal, account, tag, key, key, stored.signature, venue);
    }
    const market = (await venue.markets(sub)).value.find((m) => m.symbol === order.symbol);
    if (!market)
      throw new VenueRefusalError({
        venueId: venue.venue.id,
        code: 'unknown_market',
        detail: `${order.symbol} is not listed on ${venue.venue.displayName}`,
      });
    if (market.kind !== 'spot') orderInvalid(`${order.symbol} is a ${market.kind} market; this path places spot orders only`);
    const intent: PlaceUserOrderIntent = {
      kind: 'place_order',
      symbol: order.symbol,
      side: order.side,
      type: 'limit',
      amount: order.amount,
      price: order.price,
      timeInForce: order.timeInForce,
      reduceOnly: false,
      clientOrderKey: key,
      builderFee: null,
    };
    this.withinAccountLimits(account, intent, null);
    if (addsRisk(intent, market.kind)) await this.withinDailyLoss(account, venue, sub);
    await this.notRevoked(principal, account);
    const signer = this.signerFor(account, venue, seed);
    const cap: AgentCap = {
      account: sub,
      agentAddress: account.agentAddress,
      asset: account.asset,
      cap: account.cap,
      validUntil: null,
      revokedAt: null,
    };
    let prepared: PreparedVenueAction;
    try {
      prepared = (
        await this.deps.door.prepare(
          principal,
          { owner: account.owner, subAccount: account.subAccount, signer: { role: 'agent', address: account.agentAddress }, intent },
          { agentAccount: true },
        )
      ).prepared;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    if (
      prepared.account.venueId !== sub.venueId ||
      prepared.account.owner.toLowerCase() !== account.owner ||
      prepared.account.subAccount !== account.subAccount ||
      prepared.signer.role !== 'agent' ||
      prepared.signer.address.toLowerCase() !== account.agentAddress
    ) {
      throw new Error(`order ${key} was prepared outside its agent sub-account; nothing is signed`);
    }
    await this.notRevoked(principal, account);
    await this.refreshMarks(account, venue, sub, order.symbol, market.baseAsset);
    await this.notRevoked(principal, account);
    let signature: VenueSignature;
    try {
      ({ signature } = await signer.sign(prepared, cap));
    } catch (error) {
      await this.deps.door.abandon(principal, key);
      throw this.signRefusal(error, venue, key);
    }
    return this.send(principal, account, tag, key, key, signature, venue, false);
  }

  private withinAccountLimits(a: AgentAccountRecord, intent: PlaceUserOrderIntent, leverageBps: number | null): void {
    const { maxOrderNotional, maxLeverage } = a.limits;
    if (maxOrderNotional !== null) {
      const notional = mul(intent.amount, intent.price, 'ceil');
      if (compare(notional, maxOrderNotional) > 0) {
        throw new AgentAccountError(
          'agents.order_size_cap_exceeded',
          `this order is ${formatAmount(notional)} ${a.asset}; your per-order size cap for this assistant is ${formatAmount(maxOrderNotional)} ${a.asset}`,
          422,
          { cap: formatAmount(maxOrderNotional), notional: formatAmount(notional) },
        );
      }
    }
    if (maxLeverage !== null && leverageBps !== null && leverageBps > maxLeverage * ONE_X_BPS) {
      throw new AgentAccountError(
        'agents.leverage_cap_exceeded',
        `this order opens at ${leverageBps / ONE_X_BPS}x; your leverage cap for this assistant is ${maxLeverage}x`,
        422,
        { cap: String(maxLeverage), leverage: String(leverageBps / ONE_X_BPS) },
      );
    }
  }

  private async withinDailyLoss(a: AgentAccountRecord, venue: UserVenue, sub: UserVenueAccount): Promise<void> {
    const cap = a.limits.maxDailyLoss;
    if (cap === null) return;
    const since = startOfUtcDay(this.deps.now());
    const loss = dailyLossOf((await venue.fills(sub, since)).value, a.asset);
    if (loss === null) {
      throw new AgentAccountError(
        'agents.daily_loss_uncounted',
        `this agent account's loss today (UTC) can't be counted in ${a.asset}: a fill paid its fee in an asset with no ${a.asset} price here, so your daily-loss cap of ${formatAmount(cap)} ${a.asset} can't be checked and no order that adds risk is placed today; open positions are left as they are, and ${EXITS_STILL_PASS}`,
        422,
        { cap: formatAmount(cap), since: since.toISOString() },
      );
    }
    if (compare(loss, cap) >= 0) {
      throw new AgentAccountError(
        'agents.daily_loss_cap_reached',
        `this agent account has lost ${formatAmount(loss)} ${a.asset} today (UTC); your daily-loss cap for this assistant is ${formatAmount(cap)} ${a.asset}, so no order that adds risk is placed today; open positions are left as they are, and ${EXITS_STILL_PASS}`,
        422,
        { cap: formatAmount(cap), loss: formatAmount(loss), since: since.toISOString() },
      );
    }
  }

  private signRefusal(error: unknown, venue: UserVenue, key: string): unknown {
    if (error instanceof AgentCapError) capErrorAs(error);
    if (error instanceof VenueRefusalError && error.refusal.code.startsWith('agent_cap')) {
      return new AgentAccountError(
        error.refusal.code === 'agent_cap_exceeded' ? 'agents.order_cap_exceeded' : 'agents.order_cap_refused',
        error.refusal.detail,
        422,
        { capCode: error.refusal.code },
      );
    }
    return this.venueNamed(error, venue, key);
  }

  private async isolatedAt(
    principal: Principal,
    a: AgentAccountRecord & { subAccount: string },
    signer: CappedAgentSigner,
    cap: AgentCap,
    venue: UserVenue,
    sub: UserVenueAccount,
    want: UpdateLeverageIntent,
    key: string,
  ): Promise<void> {
    const now = (await venue.leverage(sub, want.symbol)).value;
    if (now && now.leverageBps === want.leverageBps && now.marginMode === want.marginMode) return;
    let signature = (await this.deps.door.stored(principal, key))?.signature ?? null;
    if (!signature) {
      let prepared: PreparedVenueAction;
      try {
        prepared = (
          await this.deps.door.prepare(
            principal,
            { owner: a.owner, subAccount: a.subAccount, signer: { role: 'agent', address: a.agentAddress }, intent: want, actionKey: key },
            { agentAccount: true },
          )
        ).prepared;
      } catch (error) {
        throw this.venueNamed(error, venue, key);
      }
      if (
        prepared.account.venueId !== sub.venueId ||
        prepared.account.owner.toLowerCase() !== a.owner ||
        prepared.account.subAccount !== a.subAccount ||
        prepared.signer.role !== 'agent' ||
        prepared.signer.address.toLowerCase() !== a.agentAddress
      ) {
        throw new Error(`agent leverage ${key} was prepared outside its agent sub-account; nothing is signed`);
      }
      await this.notRevoked(principal, a);
      try {
        ({ signature } = await signer.sign(prepared, cap));
      } catch (error) {
        throw this.signRefusal(error, venue, key);
      }
    }
    let outcome: VenueSubmitOutcome;
    try {
      outcome = (await this.deps.door.submit(principal, key, signature, { agentAccount: true })).outcome;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    const nonce = (await this.deps.door.stored(principal, key))?.prepared.nonce;
    if (!outcome.definite) {
      throw new AgentAccountError(
        'agents.order_leverage_unknown',
        `${venue.venue.displayName} has not answered the leverage setting yet; nothing was ordered. Send the same clientOrderId again`,
        503,
      );
    }
    if (nonce) signer.settle(nonce);
    if (!outcome.accepted) throw new AgentVenueRefusal(outcome.refusal, venue.venue.displayName, key);
  }

  private async send(
    principal: Principal,
    a: AgentAccountRecord & { subAccount: string },
    keyId: string,
    clientOrderId: string,
    key: string,
    signature: VenueSignature,
    venue: UserVenue,
    replayed: boolean,
  ): Promise<AgentOrderView> {
    let outcome: VenueSubmitOutcome;
    let wasReplay = replayed;
    try {
      const sent = await this.deps.door.submit(principal, key, signature, { agentAccount: true });
      outcome = sent.outcome;
      wasReplay = wasReplay || sent.replayed;
    } catch (error) {
      throw this.venueNamed(error, venue, key);
    }
    const stored = await this.deps.door.stored(principal, key);
    const cloid = stored?.prepared.venueClientOrderId ?? null;
    if (outcome.definite) {
      if (cloid) this.signers.get(a.agentAddress)?.settle(cloid);
      if (!outcome.accepted) throw new AgentVenueRefusal(outcome.refusal, venue.venue.displayName, key);
      return this.view(a, keyId, clientOrderId, key, venue, 'accepted', outcome.order ?? null, outcome.asOf, wasReplay);
    }
    return this.view(a, keyId, clientOrderId, key, venue, 'unknown', null, null, wasReplay);
  }

  private async readBackOrResend(
    principal: Principal,
    a: AgentAccountRecord & { subAccount: string },
    keyId: string,
    clientOrderId: string,
    key: string,
    signature: VenueSignature,
    venue: UserVenue,
  ): Promise<AgentOrderView> {
    const read = await this.deps.door.orderByKey(principal, key);
    const cloid = read.venueClientOrderId;
    if (read.state === 'accepted') {
      if (cloid) this.signers.get(a.agentAddress)?.settle(cloid);
      return this.view(a, keyId, clientOrderId, key, venue, 'accepted', read.order, read.asOf, true);
    }
    if (read.state === 'refused' && read.refusal) {
      if (cloid) this.signers.get(a.agentAddress)?.settle(cloid);
      throw new AgentVenueRefusal(read.refusal, venue.venue.displayName, key);
    }
    return this.send(principal, a, keyId, clientOrderId, key, signature, venue, true);
  }

  private venueNamed(error: unknown, venue: UserVenue, key: string): unknown {
    if (error instanceof VenueRefusalError && error.refusal.code !== 'venue_down') {
      return new AgentVenueRefusal(error.refusal, venue.venue.displayName, key);
    }
    return error;
  }

  private view(
    a: AgentAccountRecord & { subAccount: string },
    keyId: string,
    clientOrderId: string,
    key: string,
    venue: UserVenue,
    state: AgentOrderView['state'],
    order: UserVenueOrder | null,
    asOf: Date | null,
    replayed: boolean,
  ): AgentOrderView {
    return {
      actionKey: key,
      clientOrderId,
      origin: `agent:${keyId}`,
      venueId: venue.venue.id,
      account: { owner: a.owner, subAccount: a.subAccount },
      state,
      order,
      asOf,
      replayed,
      test: isTestVenue(venue.venue),
    };
  }
}
