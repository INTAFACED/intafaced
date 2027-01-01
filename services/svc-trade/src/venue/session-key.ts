import type { Principal } from '@intafaced/auth';
import { TRADING_SESSION_HOURS } from '@intafaced/contracts/protocol-trading-session';
import { SESSION_KEY_NAME, SESSION_KEY_NAMES } from '@intafaced/contracts/trade-venue-door';
import type { AsOf, UserVenueAgent, UserVenueDescriptor, VenueRefusal, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import type { PreparedActionStore, StoredVenueAction } from './prepared-action-store.js';
import type { LiveSignIns, LiveSignInsRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { CLOSING_KEY_MS, closingKey, closingKeyOf, endsSoon } from './closing-key.js';
import { serverAgentKindOf } from './server-agent-approvals.js';
import {
  SESSION_KEY_END_PREFIX,
  SESSION_KEY_PREFIX,
  UserVenueDoorError,
  assertInteractive,
  type PreparedAnswer,
  type UserVenueDoor,
} from './user-venue-door.js';

export const SESSION_KEY_TTL_MS = TRADING_SESSION_HOURS * 60 * 60 * 1000;

const baseName = (name: string) => name.replace(/ valid_until \d+$/, '').trim();
const isSessionName = (name: string) => SESSION_KEY_NAMES.includes(name);

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
const SESSION_KEY_COMMON_PREFIX = SESSION_KEY_PREFIX.slice(0, -1);

export type SessionKeyState = 'awaiting_signature' | 'approving' | 'live' | 'expired' | 'ended' | 'replaced' | 'refused';

export interface SessionKeyView {
  readonly sessionId: string;
  readonly actionKey: string;
  readonly endActionKey: string;
  readonly venueId: string;
  readonly owner: string;
  readonly agentAddress: string;
  readonly agentName: string;
  readonly validUntil: Date | null;
  readonly state: SessionKeyState;
  readonly replacedBy: 'this_sign_in' | 'another_sign_in' | null;
  readonly refusal: VenueRefusal | null;
  readonly venueAnswer: VenueSubmitOutcome | null;
  readonly onVenue: UserVenueAgent | null;
}

export interface SessionReplaced {
  readonly sessionId: string;
  readonly startedAt: Date;
  /** Its last order or last visit, whichever came later. */
  readonly lastUsedAt: Date;
  readonly validUntil: Date | null;
  readonly startedIn: 'this_sign_in' | 'another_sign_in';
}

export interface SessionPlaces {
  readonly limit: number | null;
  readonly heldBy: readonly string[];
  readonly full: boolean;
}

/** A key that another sign-in of the same person started for this wallet, and that the venue still lists. */
export interface SessionElsewhere {
  readonly sessionId: string;
  readonly startedAt: Date;
  readonly validUntil: Date | null;
  readonly agentAddress: string;
  /** False: that sign-in has ended, so we take no order from its key any more. Null: nobody could say. */
  readonly signedIn: boolean | null;
}

/** A permission this account gave to a program that is not ours. It takes one of the places, and only its person ends it. */
export interface SessionOther {
  readonly agentAddress: string;
  readonly name: string;
  readonly validUntil: Date | null;
}

export interface SessionStatus {
  readonly venueId: string;
  readonly owner: string;
  readonly current: SessionKeyView | null;
  readonly elsewhere: readonly SessionElsewhere[];
  readonly others: readonly SessionOther[];
  readonly next: { readonly replaces: SessionReplaced | null };
  readonly places: SessionPlaces;
  readonly lastsSeconds: number;
  /** The browser may keep the key, so that a reload or another day asks for no new one. Only ever true on the beta. */
  readonly keptInBrowser: boolean;
  readonly asOf: Date;
}

export interface SessionKeysDeps {
  readonly door: UserVenueDoor;
  readonly store: Pick<PreparedActionStore, 'listByPrefix' | 'recordOutcome' | 'lastOrdersSignedBy' | 'agentApprovals'>;
  readonly now: () => Date;
  readonly liveSignIns: LiveSignInsRead;
  /** How long a new trading key lives where the browser is remembered (the beta, `betaShortcuts`). Null: SESSION_KEY_TTL_MS. */
  readonly rememberSeconds?: number | null;
  /** What the key that closes in a freeze is made from. Blank: none is made. */
  readonly agentKeySeed?: string;
}

/** With less left than this, a close could arrive too late, so it is confirmed anew. */
const LAST_OF_IT_MS = 30_000;
type ClosingStarted = PreparedAnswer & { readonly sessionId: string; readonly agentAddress: string; readonly closesUntil: Date };

interface SlotFacts {
  readonly userId: string;
  readonly agents: AsOf<readonly UserVenueAgent[]>;
  readonly limit: number | null;
  readonly live: LiveSignIns | 'unknown';
  /** The keys our own service signs with. They may stand under a browser's name, and no browser ever takes that place. */
  readonly ours: ReadonlySet<string>;
}

/** The browser whose place a permission of our own service takes, by the name it holds at the exchange. */
export interface PlaceMade {
  readonly name: string;
  /** Null: nobody trades with it any more, because it is signed out or its sign-in is not known here. */
  readonly replaces: SessionReplaced | null;
}

interface Parsed {
  row: StoredVenueAction;
  readonly owner: string;
  readonly sid: string;
  readonly n: number;
  readonly agentAddress: string;
  readonly validUntil: Date | null;
  readonly agentName: string;
}

interface HeldBy {
  readonly name: string;
  readonly holder: UserVenueAgent;
  readonly session: Parsed;
}

interface SessionViewContext {
  readonly all: readonly Parsed[];
  readonly ends: ReadonlyMap<string, StoredVenueAction>;
  readonly agents: AsOf<readonly UserVenueAgent[]>;
  readonly listed: ReadonlyMap<string, UserVenueAgent>;
}

function parseSessionRows(
  rows: readonly StoredVenueAction[],
  match: { readonly approvePrefix: string; readonly endPrefix: string; readonly owner: string },
): { readonly every: Parsed[]; readonly all: Parsed[]; readonly ends: Map<string, StoredVenueAction> } {
  const every: Parsed[] = [];
  const ends = new Map<string, StoredVenueAction>();
  for (const row of rows) {
    if (row.businessKey.startsWith(match.endPrefix)) {
      ends.set(row.businessKey.slice(match.endPrefix.length), row);
      continue;
    }
    if (!row.businessKey.startsWith(match.approvePrefix)) continue;
    const intent = row.prepared.intent;
    if (intent.kind !== 'approve_agent') continue;
    const m = /^(.+)\.(\d+)$/.exec(row.businessKey.slice(match.approvePrefix.length));
    const sid = m?.[1];
    const nText = m?.[2];
    if (sid === undefined || nText === undefined) continue;
    every.push({
      row,
      owner: row.prepared.account.owner.toLowerCase(),
      sid,
      n: Number(nText),
      agentAddress: intent.agentAddress.toLowerCase(),
      validUntil: intent.validUntil,
      agentName: intent.agentName,
    });
  }
  every.sort(
    (a, b) =>
      a.row.prepared.preparedAt.getTime() - b.row.prepared.preparedAt.getTime() ||
      (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0) ||
      a.n - b.n,
  );
  const all = every.filter((p) => p.owner === match.owner);
  return { every, all, ends };
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function sessionPlaces(
  venue: Pick<UserVenueDescriptor, 'namedAgentsOnMain'>,
  agents: AsOf<readonly UserVenueAgent[]>,
  ours: ReadonlySet<string>,
): SessionPlaces {
  const declared = venue.namedAgentsOnMain;
  const limit = declared !== undefined && Number.isSafeInteger(declared) && declared >= 0 ? declared : null;
  const live = agents.value.filter(
    (a) => a.name.trim() !== '' && (a.validUntil === null || a.validUntil.getTime() > agents.asOf.getTime()),
  );
  if (live.some((a) => isSessionName(baseName(a.name)) && !ours.has(a.address.toLowerCase()))) return { limit, heldBy: [], full: false };
  const heldBy = live.map((a) => baseName(a.name)).sort();
  return { limit, heldBy, full: limit !== null && heldBy.length >= limit };
}

function refusePlacesFull(places: SessionPlaces): never {
  throw new UserVenueDoorError(
    `every named-agent place on this account is held (${places.limit}: ${places.heldBy.join(', ')}); turn one of those off before starting a trading session`,
    'trade.venue_session_places_full',
    409,
  );
}

export class SessionKeys {
  constructor(private readonly deps: SessionKeysDeps) {}

  private get remembered(): number | null {
    return this.deps.rememberSeconds ?? null;
  }

  private get ttlMs(): number {
    return this.remembered === null ? SESSION_KEY_TTL_MS : this.remembered * 1000;
  }

  private sid(principal: Principal): string {
    assertInteractive(principal, 'approve_agent');
    const sid = (principal.fam ?? '').trim();
    if (!sid || !/^[A-Za-z0-9_-]{1,128}$/.test(sid)) {
      throw new UserVenueDoorError(
        'a trading session belongs to a signed-in session, and this credential names none',
        'trade.venue_session_unavailable',
        403,
      );
    }
    return sid;
  }

  private prefix(principal: Principal, venueId: string, end = false) {
    return `${end ? SESSION_KEY_END_PREFIX : SESSION_KEY_PREFIX}${principal.userId}:${venueId}:`;
  }

  private latestOf(all: readonly Parsed[], sid: string): Parsed | null {
    let latest: Parsed | null = null;
    for (const p of all) if (p.sid === sid && (!latest || p.n > latest.n)) latest = p;
    return latest;
  }

  private landed(p: Parsed, listed: ReadonlyMap<string, UserVenueAgent>): boolean {
    const answer = p.row.lastOutcome;
    return listed.has(p.agentAddress) || (answer?.definite === true && answer.accepted);
  }

  private view(p: Parsed, { all, ends, agents, listed }: SessionViewContext): SessionKeyView {
    const onVenue = listed.get(p.agentAddress) ?? null;
    const sessionId = `${p.sid}.${p.n}`;
    const tail = p.row.businessKey.slice(SESSION_KEY_PREFIX.length);
    const answer = p.row.lastOutcome;
    const expiredBy = (until: Date | null) => until !== null && until.getTime() <= agents.asOf.getTime();
    const base = {
      sessionId,
      actionKey: p.row.businessKey,
      endActionKey: `${SESSION_KEY_END_PREFIX}${tail}`,
      venueId: p.row.prepared.venueId,
      owner: p.row.prepared.account.owner.toLowerCase(),
      agentAddress: p.agentAddress,
      agentName: p.agentName,
      validUntil: onVenue ? onVenue.validUntil : p.validUntil,
      replacedBy: null,
      refusal: null,
      venueAnswer: answer,
      onVenue,
    } satisfies Omit<SessionKeyView, 'state'>;
    const end = ends.get(sessionId);
    const endAnswer = end?.lastOutcome;
    if (endAnswer?.definite && endAnswer.accepted && !onVenue) return { ...base, state: 'ended' };
    if (!p.row.signature) return { ...base, state: 'awaiting_signature' };
    if (onVenue) return { ...base, state: expiredBy(base.validUntil) ? 'expired' : 'live' };
    if (answer?.definite && !answer.accepted) return { ...base, state: 'refused', refusal: answer.refusal };
    if (expiredBy(base.validUntil)) return { ...base, state: 'expired' };
    const after = all.slice(all.indexOf(p) + 1).filter((q) => this.landed(q, listed));
    const later = after.find((q) => q.agentName === p.agentName);
    if (!this.landed(p, listed)) {
      if (later || after.some((q) => q.sid === p.sid)) return { ...base, state: 'ended' };
      return { ...base, state: 'approving' };
    }
    if (later) return { ...base, state: 'replaced', replacedBy: later.sid === p.sid ? 'this_sign_in' : 'another_sign_in' };
    return { ...base, state: 'ended' };
  }

  private async slot(sid: string, all: readonly Parsed[], on: SlotFacts) {
    const { agents, limit } = on;
    const signedOut = (p: Parsed) => on.live !== 'unknown' && on.live.has(sid) && !on.live.has(p.sid);
    const asOf = agents.asOf.getTime();
    const live = agents.value.filter((a) => a.validUntil === null || a.validUntil.getTime() > asOf);
    const holderOf = (name: string) => live.find((a) => baseName(a.name) === name) ?? null;
    const latest =
      all.findLast((p) => {
        const holder = p.sid === sid ? holderOf(p.agentName) : null;
        return holder !== null && sameAddress(holder.address, p.agentAddress);
      }) ?? this.latestOf(all, sid);
    const own = latest && isSessionName(latest.agentName) ? { ...latest, holder: holderOf(latest.agentName) } : null;
    if (own?.holder && sameAddress(own.holder.address, own.agentAddress)) return { name: own.agentName, replaces: null };
    const held = SESSION_KEY_NAMES.flatMap((name) => {
      const holder = holderOf(name);
      return holder && !on.ours.has(holder.address.toLowerCase())
        ? [{ name, holder, session: all.filter((p) => sameAddress(p.agentAddress, holder.address)).at(-1) ?? null }]
        : [];
    });
    const left = held.find((h) => h.session !== null && signedOut(h.session));
    if (left) return { name: left.name, replaces: null };
    const named = live.filter((a) => baseName(a.name) !== '').length;
    if (own && !own.holder && (limit === null || named < limit)) return { name: own.agentName, replaces: null };
    const free = SESSION_KEY_NAMES.find((name) => !holderOf(name));
    if (free && (limit === null || named < limit)) return { name: free, replaces: null };
    const notOurs = held.find((h) => h.session === null);
    if (notOurs) return { name: notOurs.name, replaces: null };
    const others = held
      .flatMap((h) => (h.session ? [{ name: h.name, holder: h.holder, session: h.session }] : []))
      .sort((a, b) => all.indexOf(a.session) - all.indexOf(b.session));
    if (others.length === 0) return { name: free ?? SESSION_KEY_NAME, replaces: null };
    const { name, replaces } = await this.longestUnused(sid, all, { others, on });
    return { name, replaces };
  }

  /** Which of these browsers was used longest ago, counted from its last order or last visit. */
  private async longestUnused(
    sid: string,
    all: readonly Parsed[],
    { others, on }: { readonly others: readonly HeldBy[]; readonly on: SlotFacts },
  ): Promise<{ readonly name: string; readonly replaces: SessionReplaced }> {
    const first = others.reduce((a, b) => (all.indexOf(b.session) < all.indexOf(a.session) ? b : a));
    // Only read where a device has to go: nobody waits for it otherwise.
    const ordered = await this.deps.store.lastOrdersSignedBy(on.userId, {
      signers: others.map((h) => h.session.agentAddress),
      since: first.session.row.prepared.preparedAt,
    });
    const usedAt = ({ session: p }: HeldBy) =>
      Math.max(
        p.row.prepared.preparedAt.getTime(),
        ordered.get(p.agentAddress)?.getTime() ?? 0,
        (on.live === 'unknown' ? null : on.live.get(p.sid))?.getTime() ?? 0,
      );
    const unused = others.reduce((least, h) => (usedAt(h) < usedAt(least) ? h : least), first);
    const p = unused.session;
    const replaces: SessionReplaced = {
      sessionId: `${p.sid}.${p.n}`,
      startedAt: p.row.prepared.preparedAt,
      lastUsedAt: new Date(usedAt(unused)),
      validUntil: unused.holder.validUntil ?? p.validUntil,
      startedIn: p.sid === sid ? 'this_sign_in' : 'another_sign_in',
    };
    return { name: unused.name, replaces };
  }

  /**
   * The place a permission of our own service takes when the exchange has none left: of a signed-out browser, or else of the one used longest ago. Null:
   * none of them may go. This browser, the other permissions of our service and whatever a person gave to somebody else never do.
   */
  async placeFor(principal: Principal, owner: string): Promise<PlaceMade | null> {
    const sid = this.sid(principal);
    const { venue, all, agents, live, ours } = await this.read(principal, { owner, sid, includeLive: true });
    const at = agents.asOf.getTime();
    const held = agents.value.flatMap((holder) => {
      const name = baseName(holder.name);
      const isLive = holder.validUntil === null || holder.validUntil.getTime() > at;
      if (!isLive || !isSessionName(name) || ours.has(holder.address.toLowerCase())) return [];
      return [{ name, holder, session: all.filter((p) => sameAddress(p.agentAddress, holder.address)).at(-1) ?? null }];
    });
    const others = held.flatMap((h) => (h.session && h.session.sid !== sid ? [{ ...h, session: h.session }] : []));
    const left =
      others.find((h) => live !== 'unknown' && live.has(sid) && !live.has(h.session.sid)) ?? held.find((h) => h.session === null);
    if (left) return { name: left.name, replaces: null };
    if (others.length === 0) return null;
    const limit = sessionPlaces(venue.venue, agents, ours).limit;
    return this.longestUnused(sid, all, { others, on: { userId: principal.userId, agents, limit, live, ours } });
  }

  /** What holds a place and was asked for by nobody here: neither a browser of theirs, nor our service, nor anything else they started with us. */
  private async othersOf(userId: string, { value, asOf }: AsOf<readonly UserVenueAgent[]>): Promise<readonly SessionOther[]> {
    const named = value.filter((a) => {
      const name = baseName(a.name);
      return name !== '' && !isSessionName(name) && (a.validUntil === null || a.validUntil.getTime() > asOf.getTime());
    });
    const found = await Promise.all(
      named.map(async ({ address, name, validUntil }) => {
        const agentAddress = address.toLowerCase();
        const isHere = (await this.deps.store.agentApprovals(userId, agentAddress)).length > 0;
        return isHere ? [] : [{ agentAddress, name: baseName(name), validUntil }];
      }),
    );
    return found.flat();
  }

  /** Which of these keys our own service signs with. Only one that no browser of theirs started has to be looked up. */
  private async oursOf(userId: string, { all, agents }: { readonly all: readonly Parsed[]; readonly agents: readonly UserVenueAgent[] }) {
    const unknown = agents.filter((a) => isSessionName(baseName(a.name)) && !all.some((p) => sameAddress(p.agentAddress, a.address)));
    const found = await Promise.all(
      unknown.map(async ({ address }) => {
        const given = await this.deps.store.agentApprovals(userId, address.toLowerCase());
        return given.some((row) => serverAgentKindOf(row.businessKey) !== null) ? [address.toLowerCase()] : [];
      }),
    );
    return new Set(found.flat());
  }

  private async read(principal: Principal, ask: { readonly owner: string; readonly sid: string; readonly includeLive: boolean }) {
    const venue = await this.deps.door.venue();
    const account = await this.deps.door.account(ask.owner);
    const approvePrefix = this.prefix(principal, venue.venue.id);
    const endPrefix = this.prefix(principal, venue.venue.id, true);
    let livePromise: Promise<LiveSignIns | 'unknown'> | null = null;
    const rowsPromise = this.deps.store.listByPrefix(principal.userId, SESSION_KEY_COMMON_PREFIX).then((rows) => {
      const parsed = parseSessionRows(rows, { approvePrefix, endPrefix, owner: account.owner });
      if (ask.includeLive && parsed.all.some((p) => p.sid !== ask.sid)) {
        livePromise = this.deps.liveSignIns(principal.userId);
        livePromise.catch(() => undefined);
      }
      return parsed;
    });
    const [{ every, all, ends }, agents] = await Promise.all([rowsPromise, venue.agents(account)]);
    const listed = new Map(agents.value.map((a) => [a.address.toLowerCase(), a]));
    const needsLive = ask.includeLive && all.some((p) => p.sid !== ask.sid && listed.has(p.agentAddress));
    const pendingLanded = all.filter((p) => p.row.signature && !p.row.lastOutcome?.definite && listed.has(p.agentAddress));
    const unknownLive: LiveSignIns | 'unknown' = 'unknown';
    const [live, ours] = await Promise.all([
      needsLive ? (livePromise ?? this.deps.liveSignIns(principal.userId)) : Promise.resolve(unknownLive),
      this.oursOf(principal.userId, { all, agents: agents.value }),
      Promise.all(
        pendingLanded.map(async (p) => {
          const landed: VenueSubmitOutcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: agents.asOf };
          p.row = {
            ...p.row,
            lastOutcome: (await this.deps.store.recordOutcome(principal.userId, p.row.businessKey, landed, this.deps.now())).outcome,
          };
        }),
      ),
    ]);
    return { venue, account, all, every, ends, agents, listed, live, ours };
  }

  private runningOrLatest(sid: string, ctx: SessionViewContext): SessionKeyView | null {
    const latest = this.latestOf(ctx.all, sid);
    if (!latest) return null;
    const shown = this.view(latest, ctx);
    if (shown.state !== 'awaiting_signature') return shown;
    const running = ctx.all.filter((p) => p.sid === sid).map((p) => this.view(p, ctx));
    return running.findLast((one) => one.state === 'live') ?? shown;
  }

  async status(principal: Principal, owner: string): Promise<SessionStatus> {
    const sid = this.sid(principal);
    const { venue, account, all, ends, agents, listed, live, ours } = await this.read(principal, { owner, sid, includeLive: true });
    const ctx: SessionViewContext = { all, ends, agents, listed };
    const places = sessionPlaces(venue.venue, agents, ours);
    return {
      venueId: venue.venue.id,
      owner: account.owner,
      current: this.runningOrLatest(sid, ctx),
      elsewhere: all
        .filter((p) => p.sid !== sid && listed.has(p.agentAddress))
        .map((p) => ({ p, shown: this.view(p, ctx) }))
        .filter(({ shown }) => shown.state === 'live')
        .map(({ p, shown }) => ({
          sessionId: shown.sessionId,
          startedAt: p.row.prepared.preparedAt,
          validUntil: shown.validUntil,
          agentAddress: p.agentAddress,
          signedIn: live === 'unknown' ? null : live.has(p.sid),
        })),
      others: await this.othersOf(principal.userId, agents),
      next: { replaces: (await this.slot(sid, all, { userId: principal.userId, agents, limit: places.limit, live, ours })).replaces },
      places,
      lastsSeconds: this.ttlMs / 1000,
      keptInBrowser: this.remembered !== null,
      asOf: agents.asOf,
    };
  }

  /** The answer about a wallet that isn't connected yet: no session, and nothing about its account. Starting one asks to connect first. */
  async unconnected(owner: string): Promise<Omit<SessionStatus, 'places' | 'elsewhere' | 'others'>> {
    const { venue } = await this.deps.door.venue();
    return {
      venueId: venue.id,
      owner,
      current: null,
      next: { replaces: null },
      lastsSeconds: this.ttlMs / 1000,
      keptInBrowser: this.remembered !== null,
      asOf: this.deps.now(),
    };
  }

  /**
   * Somebody whose account is frozen gets out of a trade where the exchange takes no order from the wallet itself: one confirmation of it, and for a few
   * minutes our service closes what they press (`closing-key.ts`). One that still runs is given again, and the wallet isn't asked twice.
   */
  async startClosing(principal: Principal, owner: string): Promise<ClosingStarted> {
    const { door, now, agentKeySeed: seed = '' } = this.deps;
    const sid = this.sid(principal);
    const [gives, frozen] = [await door.givesClosingKeys(), await door.isFrozen(principal.userId).catch(() => null)];
    if (gives && frozen === null) {
      throw new UserVenueDoorError(
        'whether your account is frozen could not be read just now. Nothing was sent. Try again in a minute',
        'trade.account_restriction_unavailable',
        503,
      );
    }
    if (!gives || !frozen) {
      throw new UserVenueDoorError('a close needs the trading key of this sign-in here', 'trade.venue_session_none', 409);
    }
    const [account, { all }] = [await door.account(owner), await this.read(principal, { owner, sid, includeLive: false })];
    const last = this.latestOf(all, sid);
    const { intent } = last?.row.prepared ?? {};
    const isRunning =
      last &&
      intent &&
      closingKeyOf(seed, principal.userId, account, intent) &&
      endsSoon(last.validUntil, new Date(now().getTime() + LAST_OF_IT_MS))
        ? last.row.lastOutcome?.definite !== true || last.row.lastOutcome.accepted
        : false;
    const validUntil = isRunning && last?.validUntil ? last.validUntil : new Date(now().getTime() + CLOSING_KEY_MS);
    const { address } = closingKey(seed, { userId: principal.userId, account, validUntil });
    return { ...(await this.start(principal, owner, address, validUntil)), agentAddress: address.toLowerCase(), closesUntil: validUntil };
  }

  async start(principal: Principal, owner: string, agentAddress: string, until?: Date): Promise<PreparedAnswer & { sessionId: string }> {
    const sid = this.sid(principal);
    const address = (agentAddress ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(address)) {
      throw new UserVenueDoorError('agentAddress must be the session key’s address (0x and 40 hex)', 'trade.venue_request_invalid', 400);
    }
    const { venue, account, all, every, ends, agents, listed, live, ours } = await this.read(principal, { owner, sid, includeLive: true });
    if (sameAddress(address, account.owner)) {
      throw new UserVenueDoorError('the owner wallet cannot be its own session key', 'trade.venue_request_invalid', 400);
    }
    const ctx: SessionViewContext = { all, ends, agents, listed };
    const latest = this.latestOf(all, sid);
    const latestView = latest ? this.view(latest, ctx) : null;
    const signer = { role: 'owner' as const, address: account.owner };
    const again = (p: Parsed) =>
      this.deps.door.prepare(
        principal,
        {
          owner: account.owner,
          signer,
          intent: { kind: 'approve_agent', agentAddress: p.agentAddress, agentName: p.agentName, validUntil: p.validUntil },
          actionKey: p.row.businessKey,
        },
        { sessionKey: true },
      );

    const places = sessionPlaces(venue.venue, agents, ours);
    if (
      latest &&
      latest.agentAddress === address &&
      (latestView?.state === 'awaiting_signature' || latestView?.state === 'approving' || latestView?.state === 'live')
    ) {
      if (latestView.state === 'awaiting_signature' && places.full) refusePlacesFull(places);
      return { ...(await again(latest)), sessionId: `${latest.sid}.${latest.n}` };
    }
    if (agents.value.some((a) => sameAddress(a.address, address))) {
      throw new UserVenueDoorError(
        `${address} is already an agent on this account; a new session needs a new key, never one used before`,
        'trade.venue_session_key_reused',
        409,
      );
    }
    if (latestView?.state === 'approving') {
      throw new UserVenueDoorError(
        'the last session’s approval was sent and has no answer yet: send it again (the same signed approval) to read it back first',
        'trade.venue_session_pending',
        409,
      );
    }
    if (places.full) refusePlacesFull(places);
    const n = (this.latestOf(every, sid)?.n ?? 0) + 1;
    const key = `${this.prefix(principal, venue.venue.id)}${sid}.${n}`;
    const validUntil = until ?? new Date(this.deps.now().getTime() + this.ttlMs);
    const answer = await this.deps.door.prepare(
      principal,
      {
        owner: account.owner,
        signer,
        intent: {
          kind: 'approve_agent',
          agentAddress: address,
          agentName: (await this.slot(sid, all, { userId: principal.userId, agents, limit: places.limit, live, ours })).name,
          validUntil,
        },
        actionKey: key,
      },
      { sessionKey: true },
    );
    return { ...answer, sessionId: `${sid}.${n}` };
  }

  /** Ends the permission of a program that is not ours. The wallet signs it, and what that program has waiting at the exchange stays there. */
  async endOther(principal: Principal, owner: string, agentAddress: string): Promise<PreparedAnswer & { sessionId: string }> {
    this.sid(principal);
    const venue = await this.deps.door.venue();
    const account = await this.deps.door.account(owner);
    const others = await this.othersOf(principal.userId, await venue.agents(account, true));
    const meant = others.find((one) => sameAddress(one.agentAddress, agentAddress));
    if (!meant) {
      throw new UserVenueDoorError('no other program has that permission on the venue', 'trade.venue_session_none', 409);
    }
    const answer = await this.deps.door.prepare(
      principal,
      {
        owner: account.owner,
        signer: { role: 'owner', address: account.owner },
        intent: { kind: 'revoke_agent', agentAddress: meant.agentAddress },
        // The same program can be allowed again later, and then it is ended once more.
        actionKey: `${this.prefix(principal, venue.venue.id, true)}${meant.agentAddress}:${meant.validUntil?.getTime() ?? 0}`,
      },
      { sessionKey: true },
    );
    return { ...answer, sessionId: meant.agentAddress };
  }

  /** Ends this sign-in's key, or with `sessionId` the one another sign-in of the same person started for this wallet. The wallet signs either. */
  async end(principal: Principal, owner: string, sessionId?: string): Promise<PreparedAnswer & { sessionId: string }> {
    const sid = this.sid(principal);
    const { account, all, ends, agents, listed } = await this.read(principal, { owner, sid, includeLive: false });
    const status = { owner: account.owner };
    const meant = (p: Parsed) => (sessionId === undefined ? p.sid === sid : `${p.sid}.${p.n}` === sessionId);
    const mine = all.filter((p) => meant(p) && listed.has(p.agentAddress)).sort((a, b) => b.n - a.n)[0];
    const current = mine ? this.view(mine, { all, ends, agents, listed }) : null;
    if (!current || !current.onVenue) {
      throw new UserVenueDoorError(
        `${sessionId === undefined ? 'this sign-in' : 'that sign-in'} has no trading session on the venue to end`,
        'trade.venue_session_none',
        409,
      );
    }
    const answer = await this.deps.door.prepare(
      principal,
      {
        owner: status.owner,
        signer: { role: 'owner', address: status.owner },
        intent: { kind: 'revoke_agent', agentAddress: current.agentAddress },
        actionKey: current.endActionKey,
      },
      { sessionKey: true },
    );
    return { ...answer, sessionId: current.sessionId };
  }
}
