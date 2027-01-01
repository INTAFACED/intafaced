import type { FastifyInstance } from 'fastify';
import { add, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import {
  PRACTICE_VENUE_ID,
  VenueRefusalError,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenue,
} from '@intafaced/venue-contracts';
import { paydayAttempt, paydayState } from './payday-attempt.js';
import { settledNet } from './profit-lock-net.js';
import type { PreparedActionStore } from './prepared-action-store.js';

const INTERNAL_REALISED_CALLERS: ReadonlySet<string> = new Set(['svc-bank']);
const USER_ID = /^[A-Za-z0-9_:.@-]{1,128}$/;
const ASSET = /^[A-Z0-9]{2,12}$/;

export interface RealisedRead {
  readonly basis?: 'net';
  readonly venueId: string;
  readonly asset: string;
  readonly since: string;
  readonly until: string;
  readonly asOf: string;
  readonly realised: string;
  readonly accounts: readonly { readonly owner: string; readonly realised: string; readonly asOf: string }[];
  /** How many times something was bought or sold on these accounts in that time. Not counted where `net`. */
  readonly trades?: number;
}

export interface RealisedVenue extends Pick<UserVenue, 'fundingPayments' | 'practiceEarnings'> {
  readonly venue: { readonly id: string };
  markets(scope: null): Promise<{ readonly value: readonly { readonly symbol: string; readonly quoteAsset: string }[] }>;
  fills(
    account: UserVenueAccount,
    since: Date,
  ): Promise<{ readonly value: readonly UserVenueFill[]; readonly asOf: Date; readonly account?: string }>;
}

export interface RealisedDeps {
  readonly venue: () => Promise<RealisedVenue>;
  readonly store: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  readonly now: () => Date;
}

export async function readRealised(
  deps: RealisedDeps,
  { userId, asset, since, until, net }: { userId: string; asset: string; since: Date; until: Date; net: boolean },
): Promise<RealisedRead> {
  const venue = await deps.venue();
  const venueId = venue.venue.id;
  if (net && venueId !== PRACTICE_VENUE_ID) throw new Error('Practice accounts only');
  const signed = await deps.store.ownerSignedAccounts(userId, venueId);
  const accounts = net
    ? [...new Set(signed.map((a) => a.owner.toLowerCase()))].map((owner) => ({ owner }))
    : signed.filter((a) => a.subAccount === null);
  // No signed account means zero earnings. Still check the venue before closing the week.
  if (net && !accounts.length) await venue.markets(null);
  const quoteOf = new Map<string, string>();
  if (!net && accounts.length > 0) for (const m of (await venue.markets(null)).value) quoteOf.set(m.symbol, m.quoteAsset);
  let total: Amount = ZERO;
  let oldest: Date | null = null;
  const lines: { owner: string; realised: string; asOf: string }[] = [];
  let trades = 0;
  for (const { owner } of accounts) {
    const account = { venueId, owner, subAccount: null };
    let realised: Amount = ZERO;
    let asOf: Date;
    if (net) {
      const result = await settledNet(venue, account, { since, until, asset });
      asOf = result.asOf;
      realised = result.profit;
    } else {
      const read = await venue.fills(account, since);
      asOf = read.asOf;
      for (const f of read.value) {
        if (f.filledAt < since || f.filledAt >= until) continue;
        trades++;
        if (f.realisedPnl === null) continue;
        if (quoteOf.get(f.symbol) !== asset) continue;
        realised = add(realised, f.realisedPnl);
      }
    }
    total = add(total, realised);
    if (!oldest || asOf < oldest) oldest = asOf;
    lines.push({ owner: owner.toLowerCase(), realised: formatAmount(realised), asOf: asOf.toISOString() });
  }
  lines.sort((a, b) => a.owner.localeCompare(b.owner));
  return {
    ...(net ? { basis: 'net' as const } : { trades }),
    venueId,
    asset,
    since: since.toISOString(),
    until: until.toISOString(),
    asOf: (oldest ?? deps.now()).toISOString(),
    realised: formatAmount(total),
    accounts: lines,
  };
}

/** Recover a signed Friday move even when its browser closed before the bank received a reply.
 * Only the practice exchange can confirm the matching withdrawal and its transaction. */
export async function completedPayday(
  stored: Awaited<ReturnType<PreparedActionStore['find']>>,
  venue: Pick<UserVenue, 'withdrawal'> & { venue: { id: string } },
  { userId, key }: { userId: string; key: string },
) {
  const retry = stored?.businessKey.startsWith(key + ':retry:') && /^[0-9]+$/.test(stored.businessKey.slice(key.length + 7));
  if (
    !stored ||
    stored.userId !== userId ||
    (stored.businessKey !== key && !retry) ||
    !stored.signature ||
    venue.venue.id !== PRACTICE_VENUE_ID
  )
    return null;
  const { account, intent, nonce } = stored.prepared;
  if (
    stored.prepared.venueId !== PRACTICE_VENUE_ID ||
    account.venueId !== PRACTICE_VENUE_ID ||
    account.subAccount != null ||
    intent.kind !== 'withdraw' ||
    intent.withdrawalKey !== key ||
    intent.asset !== 'USDC'
  )
    return null;
  const { value: move } = await venue.withdrawal(account, nonce);
  if (
    !move ||
    move.nonce !== nonce ||
    move.status !== 'done' ||
    !move.txHash ||
    move.amount !== intent.amount ||
    move.asset !== intent.asset ||
    move.destination?.toLowerCase() !== intent.destination.toLowerCase()
  )
    return null;
  return {
    userId,
    moveKey: key,
    owner: account.owner.toLowerCase(),
    nonce,
    amount: formatAmount(move.amount),
    destination: intent.destination.toLowerCase(),
    txHash: move.txHash,
  };
}

export function registerInternalRealised(
  app: FastifyInstance,
  deps: {
    realised: Omit<RealisedDeps, 'venue' | 'store'> & {
      store: Pick<PreparedActionStore, 'ownerSignedAccounts' | 'find' | 'listByPrefix'>;
      venue: (() => Promise<RealisedVenue & Pick<UserVenue, 'withdrawal'>>) | null;
    };
    secret: string;
    s2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
  },
): void {
  app.get<{ Querystring: { userId?: string; asset?: string; since?: string; until?: string; basis?: string; payday?: string } }>(
    '/internal/venue/realised',
    async (req, reply) => {
      let caller: string | null = null;
      try {
        caller =
          typeof deps.secret === 'string' && deps.secret.length > 0
            ? verifyServiceRequest(req, {
                verifier: deps.s2s?.verifier,
                mode: deps.s2s?.mode,
                legacySecret: deps.secret,
                bodyBindMode: 'require',
              }).service
            : null;
      } catch {
        caller = null;
      }
      if (caller === null) return reply.code(401).send({ error: 'service credentials required', code: 'trade.unauthenticated' });
      if (!INTERNAL_REALISED_CALLERS.has(caller))
        return reply.code(403).send({ error: 'this realised read is for svc-bank only', code: 'trade.realised_read_forbidden' });
      const userId = (req.query.userId ?? '').trim();
      if (req.query.payday !== undefined) {
        const key = req.query.payday;
        if (
          !USER_ID.test(userId) ||
          typeof key !== 'string' ||
          !/^pay-yourself:(?:rule:[0-9a-f-]{36}:[0-9]{1,16}|manual:[a-zA-Z0-9:._-]{1,133})$/.test(key)
        )
          return reply.code(400).send({ error: 'Check the account and week.' });
        if (!deps.realised.venue) return reply.code(503).send({ error: 'The venue is unavailable.' });
        try {
          const first = await deps.realised.store.find(userId, key);
          const later = key.startsWith('pay-yourself:rule:') ? await deps.realised.store.listByPrefix(userId, key + ':retry:') : [];
          const venue = await deps.realised.venue();
          const attempts = await Promise.all(
            [...(first ? [first] : []), ...later]
              .filter(({ prepared: { intent } }) => intent.kind === 'withdraw' && intent.withdrawalKey === key)
              .map(async (row) => ({ row, is: await paydayAttempt(row, venue) })),
          );
          const paid = attempts.filter(({ is }) => is === 'done');
          const proof = paid.length === 1 ? await completedPayday(paid[0]?.row ?? null, venue, { userId, key }) : null;
          const is = paydayState(attempts.map((one) => one.is));
          // What arrived and can't be shown to be this week's isn't told as anything else than still open.
          return { proof, state: is === 'done' && !proof ? 'on_its_way' : is };
        } catch {
          return reply.code(503).send({ error: 'The withdrawal could not be checked.' });
        }
      }
      const asset = (req.query.asset ?? '').trim();
      const since = new Date(req.query.since ?? '');
      const now = deps.realised.now();
      const until = req.query.until ? new Date(req.query.until) : now;
      if (!USER_ID.test(userId) || !ASSET.test(asset) || Number.isNaN(since.getTime()) || Number.isNaN(until.getTime()) || until < since)
        return reply
          .code(400)
          .send({ error: 'userId, an asset and a since time before until are required', code: 'trade.realised_read_input' });
      const venue = deps.realised.venue;
      if (!venue) return reply.code(503).send({ error: 'the venue door is off', code: 'trade.venue.door_off' });
      try {
        return await readRealised(
          { ...deps.realised, venue },
          { userId, asset, since, until: until > now ? now : until, net: req.query.basis === 'net' },
        );
      } catch (err) {
        const code = err instanceof VenueRefusalError ? `trade.venue.${err.refusal.code}` : 'trade.venue.venue_down';
        return reply.code(503).send({ error: 'the venue could not be read', code });
      }
    },
  );
}
