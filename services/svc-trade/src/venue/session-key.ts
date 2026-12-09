import type { Principal } from '@intafaced/auth';
import type { AsOf, UserVenueAgent, UserVenueDescriptor, VenueRefusal, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import type { PreparedActionStore, StoredVenueAction } from './prepared-action-store.js';
import {
  SESSION_KEY_END_PREFIX,
  SESSION_KEY_PREFIX,
  UserVenueDoorError,
  assertInteractive,
  type PreparedAnswer,
  type UserVenueDoor,
} from './user-venue-door.js';

/**
 * THE TRADING SESSION'S KEY (J-wallet-22 #8; slice D-venue-09, project-state operation-zero/modules/derivatives/specs/
 * deriv-venue.md): one owner approval per session for a key that trades and never withdraws.
 *
 *   · The key is made fresh on the person's device, beside their wallet provider's client, and never reaches us in a
 *     form that can sign: these routes take its ADDRESS only.
 *   · The owner wallet signs `approve_agent` for it once (after the person's passkey, at their provider), under one of
 *     the names in `SESSION_KEY_NAMES`, on the person's main venue account, with this session's expiry. We store only what the door stores for any action: the
 *     prepared approval (the agent address and its expiry), its signature, and the venue's answer, under the business
 *     key `session-key:<accountId>:<venueId>:<sessionId>`. `accountId` is the person's INTAFACED account; `sessionId` is
 *     their sign-in (the token's `fam`, one per sign-in, kept across refreshes) and the count of trading sessions
 *     started in it (`<fam>.<n>`).
 *   · Orders in the session are prepared through the plain door with `signer: { role: 'agent' }` and signed on the
 *     device by the session key, with no passkey. Withdrawals and approvals stay owner-only: the door refuses them from
 *     an agent key `agent_not_permitted` before anything else (user-venue.ts `OWNER_ONLY_INTENTS`).
 *   · Ending the session signs `revoke_agent` (under `session-key-end:` with the same tail), or the expiry ends it. A
 *     venue with no revoke of its own (Hyperliquid) builds it as a replacement under the same name. A
 *     sign-out ends it for the device: the next sign-in is a new `sessionId`, so the old key is never this session's.
 *   · A new session always approves a new key. An address once used as a session key is refused for good
 *     (`trade.venue_session_key_reused`), on these routes and on the plain door (user-venue.ts:177-180: a venue that
 *     prunes nonces could accept a replay of an old key's actions).
 *   · One session key per sign-in, each sign-in (a device) under its own name. Hyperliquid's "Nonces and API
 *     wallets": an agent approved under an existing name deregisters the one before it, an expiry is taken only as
 *     part of a name, and a main account holds at most the venue's declared `namedAgentsOnMain` named agents. So a sign-in's new session
 *     takes the name its own last key held (replacing only its own key), else a name no live key holds: a phone and a
 *     laptop trade side by side. Only when every name is taken does a new session replace another's key: the oldest
 *     one, which `SessionStatus.next` names before anything is signed, and that session's status then says `replaced`.
 *     Another named agent (the assistant's key, J-agents-21, on its own sub-account) is never replaced by a session
 *     key, which is always named from `SESSION_KEY_NAMES` and always on the main account.
 *
 * The venue is the record: every state below is read against the venue's own `agents()` list, with its time.
 */

/** How long a session key's approval lasts on the venue. A sign-out or End session ends it sooner. */
export const SESSION_KEY_TTL_MS = 8 * 60 * 60 * 1000;

/**
 * The names session keys are approved under, one per sign-in at a time: a new session in a sign-in replaces
 * only that sign-in's own last key. The first is the name every session key had before, so a key approved then is
 * still read as one. Each is at most the 15 characters Hyperliquid takes in a name with an expiry (#14834).
 */
export const SESSION_KEY_NAMES: readonly string[] = ['trading-session', 'trade-session2', 'trade-session3'];
export const SESSION_KEY_NAME = 'trading-session';

/** An agent's name as the venue lists it, without the expiry the venue reads out of it (`<name> valid_until <ms>`). */
const baseName = (name: string) => name.replace(/ valid_until \d+$/, '').trim();
const isSessionName = (name: string) => SESSION_KEY_NAMES.includes(name);

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

export type SessionKeyState =
  /** Prepared; the owner wallet has not signed the approval yet. Nothing was sent. */
  | 'awaiting_signature'
  /** Signed and sent, with no definite answer yet, and the venue does not list the key: re-send the stored approval. */
  | 'approving'
  /** The venue lists the key and its expiry is ahead. Orders may be signed by it. */
  | 'live'
  /** The expiry passed (the venue's own record, or the approval's). */
  | 'expired'
  /** Ended by the person (`revoke_agent` accepted), or the venue no longer lists it and no later session explains why. */
  | 'ended'
  /** A later session's key, on this device or another, took the session key's name on the account. */
  | 'replaced'
  /** The venue refused the approval. Nothing is approved. */
  | 'refused';

export interface SessionKeyView {
  readonly sessionId: string;
  readonly actionKey: string;
  readonly endActionKey: string;
  readonly venueId: string;
  readonly owner: string;
  readonly agentAddress: string;
  /** The name the key is approved under (`SESSION_KEY_NAMES`): its revoke is a stand-in under the same name. */
  readonly agentName: string;
  readonly validUntil: Date | null;
  readonly state: SessionKeyState;
  /** Set when `state` is `replaced`: whether the session that replaced it was started in this sign-in or another. */
  readonly replacedBy: 'this_sign_in' | 'another_sign_in' | null;
  readonly refusal: VenueRefusal | null;
  /** The approval's last answer from the venue, as stored. */
  readonly venueAnswer: VenueSubmitOutcome | null;
  /** The venue's own entry for the key, when it lists it. */
  readonly onVenue: UserVenueAgent | null;
}

/** Another session a new start in this sign-in would end, because every session key name on the account is taken. */
export interface SessionReplaced {
  readonly sessionId: string;
  /** When that session's approval was prepared: the one fact that tells the person which device it was. */
  readonly startedAt: Date;
  readonly validUntil: Date | null;
  readonly startedIn: 'this_sign_in' | 'another_sign_in';
}

/**
 * The venue's named-agent places on the main account, as a new session key would find them. The session key is
 * named, so it takes a place unless a key under a session key name is live there (it then replaces that one). When every place
 * is held by other named agents (the protections, grid and auto top-up keys, an assistant's), the venue refuses the
 * approval: Start refuses first, naming them, and nothing is put to the wallet.
 */
export interface SessionPlaces {
  /** How many named agents the venue keeps on a main account (`namedAgentsOnMain`); `null` when it declares none. */
  readonly limit: number | null;
  /** The names of the live named agents that hold places other than the trading session's own, as the venue lists them. */
  readonly heldBy: readonly string[];
  /** True when a new session key would need a place and none is free: Start is refused `trade.venue_session_places_full`. */
  readonly full: boolean;
}

export interface SessionStatus {
  readonly venueId: string;
  readonly owner: string;
  /** The latest trading session of THIS sign-in, or `null` when none was started in it. */
  readonly current: SessionKeyView | null;
  /** What starting a new session in this sign-in would do: `replaces` is the live session it would end, or `null`. */
  readonly next: { readonly replaces: SessionReplaced | null };
  /** The named-agent places a new session key would need, read from the same `agents()` list. */
  readonly places: SessionPlaces;
  /** When the venue's `agents()` list was read. */
  readonly asOf: Date;
}

export interface SessionKeysDeps {
  readonly door: UserVenueDoor;
  readonly store: Pick<PreparedActionStore, 'listByPrefix' | 'recordOutcome'>;
  readonly now: () => Date;
}

interface Parsed {
  row: StoredVenueAction;
  /** The venue account (owner wallet) it approves a key on. */
  readonly owner: string;
  readonly sid: string;
  readonly n: number;
  readonly agentAddress: string;
  readonly validUntil: Date | null;
  readonly agentName: string;
}

const sameAddress = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The places a new session key would need on this account, read against the venue's list at its own time. */
function sessionPlaces(venue: Pick<UserVenueDescriptor, 'namedAgentsOnMain'>, agents: AsOf<readonly UserVenueAgent[]>): SessionPlaces {
  const declared = venue.namedAgentsOnMain;
  const limit = declared !== undefined && Number.isSafeInteger(declared) && declared >= 0 ? declared : null;
  // An expired agent signs nothing, so it holds no place; the one unnamed agent never holds a named place.
  const live = agents.value.filter(
    (a) => a.name.trim() !== '' && (a.validUntil === null || a.validUntil.getTime() > agents.asOf.getTime()),
  );
  // A live key under a session key name can be replaced by the new one (`slot`), which takes its place.
  if (live.some((a) => isSessionName(baseName(a.name)))) return { limit, heldBy: [], full: false };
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

  private sid(principal: Principal): string {
    // The sign-in (`fam`: one per sign-in, the same across its refreshes; `sid` changes on every refresh). An API key or a
    // sub-account token has no sign-in of its own, and may never approve an agent.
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

  /** This person's session-key approvals on this venue, on every venue account (wallet) they own, oldest first. */
  private async approvals(principal: Principal, venueId: string): Promise<Parsed[]> {
    const prefix = this.prefix(principal, venueId);
    const rows = await this.deps.store.listByPrefix(principal.userId, prefix);
    const out: Parsed[] = [];
    for (const row of rows) {
      const intent = row.prepared.intent;
      if (intent.kind !== 'approve_agent') continue;
      const m = /^(.+)\.(\d+)$/.exec(row.businessKey.slice(prefix.length));
      if (!m) continue;
      out.push({
        row,
        owner: row.prepared.account.owner.toLowerCase(),
        sid: m[1]!,
        n: Number(m[2]),
        agentAddress: intent.agentAddress.toLowerCase(),
        validUntil: intent.validUntil,
        agentName: intent.agentName,
      });
    }
    // Oldest first, by when the venue prepared each one, then by sign-in and count: the same order from every store.
    return out.sort(
      (a, b) =>
        a.row.prepared.preparedAt.getTime() - b.row.prepared.preparedAt.getTime() ||
        (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0) ||
        a.n - b.n,
    );
  }

  /** This sign-in's latest trading session, or `null`. */
  private latestOf(all: readonly Parsed[], sid: string): Parsed | null {
    let latest: Parsed | null = null;
    for (const p of all) if (p.sid === sid && (!latest || p.n > latest.n)) latest = p;
    return latest;
  }

  /** Whether the venue took this approval: a definite yes, or the venue lists the key now. */
  private landed(p: Parsed, listed: ReadonlyMap<string, UserVenueAgent>): boolean {
    const answer = p.row.lastOutcome;
    return listed.has(p.agentAddress) || (answer?.definite === true && answer.accepted);
  }

  private view(
    p: Parsed,
    all: readonly Parsed[],
    ends: ReadonlyMap<string, StoredVenueAction>,
    agents: AsOf<readonly UserVenueAgent[]>,
  ): SessionKeyView {
    const listed = new Map(agents.value.map((a) => [a.address.toLowerCase(), a]));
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
    // The venue's own list first: a key it lists is on, whatever a later re-send of its approval was answered.
    if (onVenue) return { ...base, state: expiredBy(base.validUntil) ? 'expired' : 'live' };
    if (answer?.definite && !answer.accepted) return { ...base, state: 'refused', refusal: answer.refusal };
    // Not on the venue, and past its expiry: whatever became of the approval, it can sign nothing now.
    if (expiredBy(base.validUntil)) return { ...base, state: 'expired' };
    // A later session's key that landed under this one's name: the venue keeps one agent per name. `all` is oldest first
    // (the store's order), so "later" is a later place in it.
    const after = all.slice(all.indexOf(p) + 1).filter((q) => this.landed(q, listed));
    const later = after.find((q) => q.agentName === p.agentName);
    if (!this.landed(p, listed)) {
      // Never known to have landed, and a later session under its name (or a later one of its own sign-in) has: its bytes
      // are never re-sent, since that could put this superseded key back on the venue over the newer one. It ends here.
      if (later || after.some((q) => q.sid === p.sid)) return { ...base, state: 'ended' };
      // Not on the venue and never landed: the approval is still out. Re-send the stored bytes and read back.
      return { ...base, state: 'approving' };
    }
    // It landed and is gone: the later session replaced it.
    if (later) return { ...base, state: 'replaced', replacedBy: later.sid === p.sid ? 'this_sign_in' : 'another_sign_in' };
    return { ...base, state: 'ended' };
  }

  /**
   * The name a new session in sign-in `sid` takes, and the live session of ours it would end, if any: this
   * sign-in's own name while no other key holds it; else a name no live key holds, while the account has room for
   * another named agent; else the name of a key that is no session of ours (a revoke's keyless stand-in), ending
   * nobody's session; else the name of the oldest live session key, which that session loses.
   */
  private slot(sid: string, all: readonly Parsed[], on: { agents: AsOf<readonly UserVenueAgent[]>; limit: number | null }) {
    const { agents, limit } = on;
    const asOf = agents.asOf.getTime();
    const live = agents.value.filter((a) => a.validUntil === null || a.validUntil.getTime() > asOf);
    const holderOf = (name: string) => live.find((a) => baseName(a.name) === name) ?? null;
    const own = this.latestOf(all, sid);
    if (own && isSessionName(own.agentName)) {
      const holder = holderOf(own.agentName);
      if (!holder || sameAddress(holder.address, own.agentAddress)) return { name: own.agentName, replaces: null };
    }
    const named = live.filter((a) => baseName(a.name) !== '').length;
    const free = SESSION_KEY_NAMES.find((name) => !holderOf(name));
    if (free && (limit === null || named < limit)) return { name: free, replaces: null };
    const held = SESSION_KEY_NAMES.flatMap((name) => {
      const holder = holderOf(name);
      return holder ? [{ name, holder, session: all.filter((p) => sameAddress(p.agentAddress, holder.address)).at(-1) ?? null }] : [];
    });
    const notOurs = held.find((h) => h.session === null);
    if (notOurs) return { name: notOurs.name, replaces: null };
    const oldest = held
      .flatMap((h) => (h.session ? [{ name: h.name, holder: h.holder, session: h.session }] : []))
      .sort((a, b) => all.indexOf(a.session) - all.indexOf(b.session))[0];
    if (!oldest) return { name: free ?? SESSION_KEY_NAME, replaces: null };
    const p = oldest.session;
    const replaces: SessionReplaced = {
      sessionId: `${p.sid}.${p.n}`,
      startedAt: p.row.prepared.preparedAt,
      validUntil: oldest.holder.validUntil ?? p.validUntil,
      startedIn: p.sid === sid ? 'this_sign_in' : 'another_sign_in',
    };
    return { name: oldest.name, replaces };
  }

  private async read(principal: Principal, ownerAddress: string) {
    const venue = await this.deps.door.venue();
    const account = await this.deps.door.account(ownerAddress);
    const endPrefix = this.prefix(principal, venue.venue.id, true);
    const [every, endRows, agents] = await Promise.all([
      this.approvals(principal, venue.venue.id),
      this.deps.store.listByPrefix(principal.userId, endPrefix),
      venue.agents(account),
    ]);
    // Each revoke by the session it ends (`<sid>.<n>`, the tail both keys share).
    const ends = new Map(endRows.map((row) => [row.businessKey.slice(endPrefix.length), row]));
    // `all`: this venue account's sessions. `every`: the person's on every account, which numbers a new session, since
    // one sign-in's sessions share one count whichever wallet they are on.
    const all = every.filter((p) => p.owner === account.owner);
    // A signed approval whose answer was lost, and that the venue lists now, landed: record it so, definitely. Once the
    // venue drops it (a later session's key replaced it), it must read `replaced` from then on, never `approving`, and its
    // stored bytes must never be re-sent: that would put a key the person moved on from back on the venue.
    const listedNow = new Set(agents.value.map((a) => a.address.toLowerCase()));
    for (const p of all) {
      if (!p.row.signature || p.row.lastOutcome?.definite || !listedNow.has(p.agentAddress)) continue;
      const landed: VenueSubmitOutcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: agents.asOf };
      p.row = { ...p.row, lastOutcome: await this.deps.store.recordOutcome(principal.userId, p.row.businessKey, landed, this.deps.now()) };
    }
    return { venue, account, all, every, ends, agents };
  }

  /** The latest trading session of this sign-in, read against the venue's agent list now. */
  async status(principal: Principal, owner: string): Promise<SessionStatus> {
    const sid = this.sid(principal);
    const { venue, account, all, ends, agents } = await this.read(principal, owner);
    const latest = this.latestOf(all, sid);
    const places = sessionPlaces(venue.venue, agents);
    return {
      venueId: venue.venue.id,
      owner: account.owner,
      current: latest ? this.view(latest, all, ends, agents) : null,
      next: { replaces: this.slot(sid, all, { agents, limit: places.limit }).replaces },
      places,
      asOf: agents.asOf,
    };
  }

  /**
   * Prepare the owner's one approval for a fresh session key. The same key asked again while its approval is out is the
   * same stored approval (one prompt); a key used before, or already on the venue, is refused; an approval that was
   * sent and has no answer yet must be read back (re-sent) before another session starts.
   */
  async start(principal: Principal, owner: string, agentAddress: string): Promise<PreparedAnswer & { sessionId: string }> {
    const sid = this.sid(principal);
    const address = (agentAddress ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(address)) {
      throw new UserVenueDoorError('agentAddress must be the session key’s address (0x and 40 hex)', 'trade.venue_request_invalid', 400);
    }
    const { venue, account, all, every, ends, agents } = await this.read(principal, owner);
    if (sameAddress(address, account.owner)) {
      throw new UserVenueDoorError('the owner wallet cannot be its own session key', 'trade.venue_request_invalid', 400);
    }
    const latest = this.latestOf(all, sid);
    const latestView = latest ? this.view(latest, all, ends, agents) : null;
    const signer = { role: 'owner' as const, address: account.owner };
    const again = (p: Parsed) =>
      this.deps.door.prepare(
        principal,
        {
          owner: account.owner,
          signer,
          // The stored approval as it was prepared, its name included: asking again is the same action.
          intent: { kind: 'approve_agent', agentAddress: p.agentAddress, agentName: p.agentName, validUntil: p.validUntil },
          actionKey: p.row.businessKey,
        },
        { sessionKey: true },
      );

    // Every named-agent place held by another agent: the venue would refuse this approval, so it is never put to the wallet.
    const places = sessionPlaces(venue.venue, agents);
    // This sign-in's latest approval for this very key, still out or live: the same stored action, never a second prompt.
    // One already signed and sent is read back as it is; one not yet signed is not offered while no place is free.
    if (
      latest &&
      latest.agentAddress === address &&
      (latestView?.state === 'awaiting_signature' || latestView?.state === 'approving' || latestView?.state === 'live')
    ) {
      if (latestView.state === 'awaiting_signature' && places.full) refusePlacesFull(places);
      return { ...(await again(latest)), sessionId: `${latest.sid}.${latest.n}` };
    }
    // A key approved before under any key, on any account, is refused by the door's one check (user-venue-door.ts
    // `prepare`). A key the venue already lists here (approved outside INTAFACED) is refused here.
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
    const validUntil = new Date(this.deps.now().getTime() + SESSION_KEY_TTL_MS);
    const answer = await this.deps.door.prepare(
      principal,
      {
        owner: account.owner,
        signer,
        intent: {
          kind: 'approve_agent',
          agentAddress: address,
          agentName: this.slot(sid, all, { agents, limit: places.limit }).name,
          validUntil,
        },
        actionKey: key,
      },
      { sessionKey: true },
    );
    return { ...answer, sessionId: `${sid}.${n}` };
  }

  /**
   * Prepare the owner's `revoke_agent` for this sign-in's session key on the venue: the latest one the venue lists (a
   * newer session whose approval was never signed does not hide it). Ending when none is on the venue is refused.
   */
  async end(principal: Principal, owner: string): Promise<PreparedAnswer & { sessionId: string }> {
    const sid = this.sid(principal);
    const { account, all, ends, agents } = await this.read(principal, owner);
    const status = { owner: account.owner };
    const listed = new Set(agents.value.map((a) => a.address.toLowerCase()));
    const mine = all.filter((p) => p.sid === sid && listed.has(p.agentAddress)).sort((a, b) => b.n - a.n)[0];
    const current = mine ? this.view(mine, all, ends, agents) : null;
    if (!current || !current.onVenue) {
      throw new UserVenueDoorError('this sign-in has no trading session on the venue to end', 'trade.venue_session_none', 409);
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
