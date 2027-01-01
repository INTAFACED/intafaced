import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import type { UserVenueDescriptor } from '@intafaced/venue-contracts';
import { isExplicitDevOrTest } from '@intafaced/config';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueRefusalReply } from './user-venue-rest.js';
import type { PreparedActionStore } from './prepared-action-store.js';
import type { VenueWalletConnectionGate } from './wallet-connection.js';

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
/** How long a wallet that was found to be this person's is not asked about again. */
const ASK_AGAIN_MS = 60_000;
/** How long the last yes still counts while nobody answers, so that a person's own money doesn't leave their screen. */
const KEPT_MS = 60 * 60_000;
const KEPT_MAX = 20_000;
const WALLETS_PER_REQUEST = 8;

export interface OwnWalletsDeps {
  readonly doors: readonly { venue(): Promise<{ readonly venue: Pick<UserVenueDescriptor, 'id' | 'publicAccounts'> }> }[];
  readonly signed: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  readonly connection: Pick<VenueWalletConnectionGate, 'assertLive'> | undefined;
  readonly appEnv: string | undefined;
  readonly now: () => Date;
}

const refusedWith = (err: unknown, code: string) => err instanceof UserVenueDoorError && err.code === code;

/** Whose wallet is it? A venue's accounts are shown to their own person, unless the venue itself shows every account to everybody. */
export class OwnWallets {
  private readonly found = new Map<string, number>();
  /** A page that opens reads some twenty things of one account at once: while one of them asks whose it is, the others wait for that answer. */
  private readonly asking = new Map<string, Promise<void>>();
  /** `UserVenueDescriptor.publicAccounts` is static per connected venue; cache once resolved, never caching transient errors. */
  private readonly doorPublic = new WeakMap<OwnWalletsDeps['doors'][number], boolean>();
  private allPublicResolved: boolean | null = null;

  constructor(private readonly deps: OwnWalletsDeps) {}

  /** One venue that doesn't say so is enough to ask: a request may name one venue and be answered by another. */
  private async allPublic(): Promise<boolean> {
    if (this.allPublicResolved !== null) return this.allPublicResolved;
    for (const door of this.deps.doors) {
      let isPublic = this.doorPublic.get(door);
      if (isPublic === undefined) {
        const venue = await door.venue().catch(() => null);
        if (venue === null) return false;
        isPublic = venue.venue.publicAccounts === true;
        this.doorPublic.set(door, isPublic);
      }
      if (!isPublic) {
        this.allPublicResolved = false;
        return false;
      }
    }
    this.allPublicResolved = true;
    return true;
  }

  /** `neverPublic`: also where the exchange shows every account to anybody. */
  async assertOwn(userId: string, owner: string, { neverPublic = false }: { readonly neverPublic?: boolean } = {}): Promise<void> {
    if (!neverPublic && (await this.allPublic())) return;
    const { connection, appEnv } = this.deps;
    if (!connection) {
      if (isExplicitDevOrTest(appEnv)) return;
      throw new UserVenueDoorError(
        'whose wallet this is cannot be checked here (PROTOCOL_URL is unset), so its account is not shown',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
    const key = `${userId}:${owner}`;
    const now = this.deps.now().getTime();
    const age = now - (this.found.get(key) ?? Number.NEGATIVE_INFINITY);
    if (age < ASK_AGAIN_MS) return;
    const asked = this.asking.get(key);
    if (asked) return asked;
    const asks = this.ask(connection, { userId, owner, key, now, age }).finally(() => this.asking.delete(key));
    this.asking.set(key, asks);
    return asks;
  }

  private async ask(
    connection: Pick<VenueWalletConnectionGate, 'assertLive'>,
    { userId, owner, key, now, age }: { userId: string; owner: string; key: string; now: number; age: number },
  ): Promise<void> {
    try {
      await connection.assertLive(userId, owner);
    } catch (err) {
      // An expired connection was this person's own signature: they still see the account, and sign again before they trade.
      if (!refusedWith(err, 'trade.wallet_connection_expired')) {
        if (refusedWith(err, 'trade.wallet_connection_unavailable') && age < KEPT_MS) return;
        this.found.delete(key);
        throw err;
      }
    }
    this.found.delete(key);
    this.found.set(key, now);
    const oldest = this.found.keys().next().value;
    if (this.found.size > KEPT_MAX && oldest !== undefined) this.found.delete(oldest);
  }

  /** Whether this person signed something with this very wallet before, so that an order or a permission of theirs may stand there. */
  async hasSigned(userId: string, owner: string): Promise<boolean> {
    for (const door of this.deps.doors) {
      const { venue } = await door.venue();
      const accounts = await this.deps.signed.ownerSignedAccounts(userId, venue.id);
      if (accounts.some((account) => account.owner === owner)) return true;
    }
    return false;
  }
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Every wallet these parts of a request name as an `owner`, at any depth. A tRPC input arrives as JSON inside a string. */
export function walletsNamed(...parts: readonly unknown[]): readonly string[] {
  const wallets = new Set<string>();
  const open: { value: unknown; owner: boolean }[] = [];
  for (const value of parts) if (value !== undefined && value !== null) open.push({ value, owner: false });
  for (let next = open.pop(); next; next = open.pop()) {
    const { value, owner } = next;
    if (typeof value === 'string') {
      const word = value.trim();
      if (owner && word.length === 42) {
        const lowered = word.toLowerCase();
        if (ADDRESS_RE.test(lowered)) wallets.add(lowered);
      } else if (word.startsWith('{') || word.startsWith('[')) open.push({ value: parsed(word), owner });
    } else if (Array.isArray(value)) for (const one of value) open.push({ value: one, owner });
    else if (typeof value === 'object' && value !== null)
      for (const [name, one] of Object.entries(value)) open.push({ value: one, owner: owner || name === 'owner' });
  }
  return [...wallets];
}

const CONTROL_CHAR_RE = /[\t\r\n]/;

function hasAnyOwnKey(obj: object): boolean {
  for (const key in obj) if (Object.hasOwn(obj, key)) return true;
  return false;
}

/** A REST route reads Fastify's query, a tRPC call the address itself: this looks at both, skipping redundant URL parsing when safe. */
const queriesOf = (req: FastifyRequest): readonly unknown[] => {
  const queryObj: object | null = typeof req.query === 'object' && req.query !== null ? req.query : null;
  const qIndex = req.url.indexOf('?');
  if (qIndex === -1) return queryObj !== null ? [queryObj] : [];
  const rawQuery = req.url.slice(qIndex + 1);
  if (rawQuery.length === 0) return queryObj !== null ? [queryObj] : [];
  if (
    queryObj !== null &&
    rawQuery.length <= 2048 &&
    !rawQuery.includes('%') &&
    !rawQuery.includes('#') &&
    !CONTROL_CHAR_RE.test(rawQuery) &&
    hasAnyOwnKey(queryObj)
  ) {
    return [queryObj];
  }
  const out: unknown[] = queryObj !== null ? [queryObj] : [];
  for (const [name, value] of new URL(req.url, 'http://svc-trade').searchParams) {
    const existing = queryObj !== null ? Object.getOwnPropertyDescriptor(queryObj, name) : undefined;
    if (existing !== undefined && existing.value === value) continue;
    out.push({ [name]: value });
  }
  return out;
};

const NOT_CONNECTED = ['trade.wallet_connection_none', 'trade.wallet_sanctioned', 'trade.wallet_sanctions_unset'];

/**
 * The one place that decides whose account a request may see. It stands in front of every route and every tRPC call that names a wallet,
 * so a new one is covered without saying so. A request without a signed-in person is left to its route, which refuses it.
 * A route says for itself what holds before a wallet is connected (`beforeConnecting`), when it takes something back (`takesBack`), and that it is
 * nobody else's even where accounts are public (`neverPublic`).
 */
export function installOwnWalletGuard(
  app: FastifyInstance,
  deps: {
    readonly wallets: Pick<OwnWallets, 'assertOwn' | 'hasSigned'>;
    readonly principalOf: (req: FastifyRequest) => Pick<Principal, 'userId'> | null;
  },
): void {
  app.addHook('preHandler', async (req, reply) => {
    const named = walletsNamed(...queriesOf(req), req.params, req.body);
    if (named.length === 0) return;
    const principal = deps.principalOf(req);
    if (!principal) return;
    const { beforeConnecting, takesBack, neverPublic } = req.routeOptions.config;
    try {
      if (named.length > WALLETS_PER_REQUEST)
        throw new UserVenueDoorError(`a request names at most ${WALLETS_PER_REQUEST} wallets`, 'trade.venue_request_invalid', 400);
      for (const owner of named)
        await deps.wallets.assertOwn(principal.userId, owner, { neverPublic }).catch(async (err: unknown) => {
          if (!takesBack?.(req.body) || !(await deps.wallets.hasSigned(principal.userId, owner))) throw err;
        });
    } catch (err) {
      const [owner, other] = named;
      if (beforeConnecting && owner && !other && NOT_CONNECTED.some((code) => refusedWith(err, code)))
        return reply.send(await beforeConnecting(owner));
      return venueRefusalReply(reply, err);
    }
  });
}
