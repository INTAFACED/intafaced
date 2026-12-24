import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { EdgeTrust } from '../edge-trust.js';
import type { PreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import type { VenueWalletConnectionGate } from './wallet-connection.js';

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;
/**
 * What the app asks about a wallet before the step that connects it to the account. A wallet that isn't theirs is answered like one that
 * allowed nothing yet (`isUnconnected`), so nobody is kept from that step and nothing is told about its account.
 */
const BEFORE_CONNECTING: ReadonlySet<string> = new Set([
  'GET /api/v1/venue/session',
  'GET /api/v1/venue/builder-fee-approval',
  'GET /api/v1/venue/protection-agent',
]);
const unconnected = new WeakSet<object>();
/** Whether this request names a wallet on a play-money exchange that isn't the person's own. */
export const isUnconnected = (req: object): boolean => unconnected.has(req);

const REMEMBERED_MS = 60_000;
const MOST_REMEMBERED = 10_000;

interface NamedAccount {
  readonly owner: string;
  readonly subAccount: string | null;
}

const fromJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/** Every account a request names, wherever it stands: in the address, in a body, or in one of several calls sent together. */
export function accountsNamed(req: Pick<FastifyRequest, 'query' | 'body' | 'url'>): NamedAccount[] {
  const found = new Map<string, NamedAccount>();
  const todo: unknown[] = [req.query, typeof req.body === 'string' ? fromJson(req.body) : req.body];
  for (const input of new URL(req.url, 'http://service').searchParams.getAll('input')) todo.push(fromJson(input));
  while (todo.length > 0) {
    const value = todo.pop();
    if (typeof value !== 'object' || value === null) continue;
    const fields = new Map<string, unknown>(Object.entries(value));
    for (const said of [fields.get('owner')].flat()) {
      const address = typeof said === 'string' ? said.trim().toLowerCase() : '';
      if (!ADDRESS_RE.test(address)) continue;
      for (const sub of [fields.get('subAccount')].flat()) {
        const named = { owner: address, subAccount: typeof sub === 'string' ? sub : null };
        found.set(`${named.owner}|${named.subAccount ?? ''}`, named);
      }
    }
    todo.push(...fields.values());
  }
  return [...found.values()];
}

interface OwnWalletDeps {
  readonly connection: Pick<VenueWalletConnectionGate, 'assertLive'> | undefined;
  readonly signed: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  readonly now: () => number;
}

/** Whether a wallet is this person's: connected to their account (also when that has run out), or they signed with it here. */
export function ownWalletCheck(deps: OwnWalletDeps): (userId: string, owner: string, venueId: string) => Promise<boolean> {
  const known = new Map<string, number>();
  const asking = new Map<string, Promise<boolean>>();

  const signedHere = async (userId: string, owner: string, venueId: string) =>
    (await deps.signed.ownerSignedAccounts(userId, venueId)).some((a) => a.owner.toLowerCase() === owner);

  async function ask(userId: string, owner: string, venueId: string): Promise<boolean> {
    if (!deps.connection) return true;
    try {
      await deps.connection.assertLive(userId, owner);
      return true;
    } catch (error) {
      if (!(error instanceof UserVenueDoorError)) throw error;
      if (error.code === 'trade.wallet_connection_expired') return true;
      if (await signedHere(userId, owner, venueId)) return true;
      if (error.status >= 500) throw error;
      return false;
    }
  }

  return async (userId, owner, venueId) => {
    const key = `${userId}|${owner}|${venueId}`;
    if ((known.get(key) ?? 0) > deps.now()) return true;
    const running = asking.get(key) ?? ask(userId, owner, venueId).finally(() => asking.delete(key));
    asking.set(key, running);
    const own = await running;
    if (own) {
      if (known.size >= MOST_REMEMBERED) known.clear();
      known.set(key, deps.now() + REMEMBERED_MS);
    }
    return own;
  };
}

interface PracticeAccountGateDeps {
  readonly refuse: (reply: FastifyReply, error: unknown) => unknown;
  readonly edgeSecret?: string | undefined;
  readonly edgeTrust?: EdgeTrust;
  readonly serviceName: string;
  readonly doors: readonly Pick<UserVenueDoor, 'venue' | 'readableAccount'>[];
  readonly owns: (userId: string, owner: string, venueId: string) => Promise<boolean>;
}

/**
 * A real exchange publishes every account by its wallet address. One that trades play money publishes none, so a request may
 * only name a wallet of the person who asks. This stands before every route and every typed call, like the assistant key's gate.
 */
export function installPracticeAccountGate(app: FastifyInstance, deps: PracticeAccountGateDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });

  async function refuseOthers(principal: Principal, named: readonly NamedAccount[], req: FastifyRequest): Promise<void> {
    for (const door of deps.doors) {
      const { venue } = await door.venue();
      if (venue.practice !== true) continue;
      for (const { owner, subAccount } of named) {
        const own = await deps.owns(principal.userId, owner, venue.id);
        if (!own && subAccount === null && BEFORE_CONNECTING.has(`${req.method} ${req.routeOptions.url ?? ''}`)) {
          unconnected.add(req);
          continue;
        }
        if (!own)
          throw new UserVenueDoorError(
            `an account on ${venue.displayName} is shown only to the person whose wallet it is; connect this wallet to your account first`,
            'trade.wallet_connection_none',
            412,
          );
        if (subAccount !== null) await door.readableAccount(owner, subAccount);
      }
    }
  }

  app.addHook('preHandler', async (req: FastifyRequest, reply: FastifyReply) => {
    const named = accountsNamed(req);
    if (named.length === 0) return;
    const principal = edgeContext(req).principal;
    if (!principal) return;
    try {
      await refuseOthers(principal, named, req);
    } catch (error) {
      return deps.refuse(reply, error);
    }
  });
}
