/**
 * Trading groups inside the app: what a leader's link says, which group somebody trades in, and the way in and out. Who is in which group is
 * svc-partner-desk's; what a trade costs is worked out here, by the same function that puts the leader's part on an order.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { groupCodeSchema, groupJoinSchema, groupLeaveSchema, type GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import { formatAmount, max, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { GroupInApp } from '@intafaced/partner-desk-contract';
import type { z } from 'zod';
import { privateRead, privateWrite, publicRead } from '../route-inventory.js';
import { UserVenueDoorError, type UserVenueDoor } from '../venue/user-venue-door.js';
import { venueRefusalReply } from '../venue/user-venue-rest.js';
import { DeskRefused, DeskUnavailable, withLeadersPart, type DeskGroups, type LeaderParts } from './desk-terms.js';

/** The market a newcomer lands on. Its fee is what the page names. */
const FIRST_MARKET = 'BTC-PERP';
const WHOLE = 100_000n;
const TENTHS_PER_BP = parseAmount('10');
const ONE = parseAmount('1');

const no = (code: 'off' | 'changed' | 'unread' | 'refused', status: number, words: string) =>
  new UserVenueDoorError(words, `trade.group_${code}`, status);
const UNREAD = 'Groups can’t be read right now. Nothing was changed. Try again in a moment.';
const NO_GROUP = 'This link leads to no group. Ask whoever sent it for the whole link, and open that one.';
const REFUSED: Readonly<Record<string, string>> = {
  'invite.not_found': NO_GROUP,
  'member.earns_from_desk': 'This group pays your wallet, so you can’t trade in it yourself.',
  'member.already_in_a_desk': 'You trade in another group now. Leave that one first.',
};
const CHANGED = 'What a trade costs changed after you opened this. Read it again, then join.';

function inWords(error: unknown): unknown {
  if (error instanceof DeskUnavailable) return no('unread', 503, UNREAD);
  if (!(error instanceof DeskRefused)) return error;
  if (error.code === 'invite.terms_changed') return no('changed', 409, CHANGED);
  const words = error.code === null ? undefined : REFUSED[error.code];
  return words ? no('refused', 409, words) : no('unread', 503, UNREAD);
}

export interface Fee {
  readonly builder: string;
  /** What the exchange takes for an order that fills at once, and what we do, in basis points. Null: we take none. */
  readonly exchangeBps: Amount;
  readonly oursBps: Amount | null;
  /** What a wallet signs: the most of ours that any order carries. Selling a coin can cost more than a trade. */
  readonly mostBps: Amount | null;
}

/** What the person reads. Null where nothing true can be said: without a fee of ours, or when the exchange couldn't pay this leader. */
export function inviteOf({ code, name, ledBy, leader, terms }: GroupInApp, fee: Fee): GroupInvite | null {
  if (fee.oursBps === null || fee.oursBps <= 0n) return null;
  const carried = withLeadersPart({ builder: fee.builder, feeBps: fee.oursBps }, { basis: 'answered', terms });
  if (!carried.shares) return null;
  const leaderBps = carried.shares.reduce((sum, one) => sum + (carried.feeBps * BigInt(one.perHundredThousand)) / WHOLE, 0n);
  return {
    code,
    name,
    ledBy,
    leader,
    version: terms.version,
    cost: {
      exchangeBps: formatAmount(fee.exchangeBps),
      leaderBps: formatAmount(leaderBps),
      appBps: formatAmount(carried.feeBps - leaderBps),
      aloneBps: formatAmount(fee.oursBps),
      mostBps: formatAmount(max(fee.oursBps, fee.mostBps ?? fee.oursBps)),
    },
  };
}

export interface GroupsDeps {
  readonly desk: DeskGroups;
  readonly leaderParts: Pick<LeaderParts, 'told'>;
  readonly door: Pick<UserVenueDoor, 'mostOfOurFee' | 'publicFees' | 'publishedBuilderAddress' | 'readableAccount' | 'venue'>;
}

export class Groups {
  constructor(private readonly deps: GroupsDeps) {}

  private async fee(): Promise<Fee> {
    const builder = this.deps.door.publishedBuilderAddress();
    const market = (await this.deps.door.publicFees()).value.markets.find((m) => m.symbol === FIRST_MARKET);
    if (!builder || !market?.takerFeeBps.known) throw no('unread', 503, UNREAD);
    return {
      builder,
      exchangeBps: market.takerFeeBps.value,
      oursBps: market.builderFeeBps.known ? (market.builderFeeBps.value ?? null) : null,
      mostBps: this.deps.door.mostOfOurFee(),
    };
  }

  private async shown(group: GroupInApp | null): Promise<GroupInvite | null> {
    if (!group) return null;
    const invite = inviteOf(group, await this.fee());
    if (!invite) throw no('off', 503, 'Groups aren’t open right now. Nothing was changed.');
    return invite;
  }

  invite = async (code: string): Promise<GroupInvite | null> => this.shown(await this.deps.desk.byCode(code));
  mine = async (owner: string): Promise<GroupInvite | null> => this.shown(await this.deps.desk.ofAccount(owner.toLowerCase()));

  /** The part of our fee that a leader gets where nothing else was agreed, as a share of one. */
  leadersPart = async (): Promise<string | null> => {
    const usual = await this.deps.desk.leadersPart();
    return usual === null ? null : formatAmount((parseAmount('1') * BigInt(usual)) / WHOLE);
  };

  /** On the words that were read, and with the most that their wallet has really signed at the exchange. */
  async join({ owner, code, version, cost }: z.output<typeof groupJoinSchema>): Promise<GroupInvite | null> {
    const now = await this.invite(code);
    if (!now) throw no('refused', 409, NO_GROUP);
    if (now.version !== version || JSON.stringify(now.cost) !== JSON.stringify(cost)) throw no('changed', 409, CHANGED);
    const { door, desk, leaderParts } = this.deps;
    const account = await door.readableAccount(owner, null);
    const signed = (await (await door.venue()).builderFeeApproval(account, (await this.fee()).builder)).value;
    const most = parseAmount(now.cost.mostBps);
    if (signed < most) throw no('refused', 409, 'Your wallet hasn’t agreed to the fee yet. Press join again, and sign it.');
    const group = await desk.join({
      account: owner.toLowerCase(),
      code,
      version,
      agreedMaxTenthsBp: Number((most * TENTHS_PER_BP) / ONE / ONE),
    });
    leaderParts.told(owner, group?.terms ?? null);
    return this.shown(group);
  }

  /** Counts from this answer on. It works without a fee too: whoever wants out gets out. */
  async leave({ owner, code }: z.output<typeof groupLeaveSchema>): Promise<GroupInvite | null> {
    const after = await this.deps.desk.leave({ account: owner.toLowerCase(), code });
    this.deps.leaderParts.told(owner, after?.terms ?? null);
    return this.shown(after);
  }
}

/**
 * Whose wallet an `owner` is, the guard in front of every route has settled before one of these runs (`own-wallets.ts`). An exchange may show every account
 * to anybody; which group somebody trades in, and the way in and out, stay theirs all the same.
 */
const THEIRS = { neverPublic: true } as const;
const readsTheirs = { config: { ...privateRead.config, ...THEIRS } };
const changesTheirs = { config: { ...privateWrite.config, ...THEIRS } };
/** Whoever signed with this wallet here before still gets out of a group. */
const getsOut = { config: { ...changesTheirs.config, takesBack: () => true } };
export function attachGroupRoutes(
  app: FastifyInstance,
  groups: Groups | null,
  deps: {
    requirePrincipal(req: FastifyRequest, reply: FastifyReply): Principal | null;
    requireTradeJurisdiction(req: FastifyRequest, reply: FastifyReply, principal: Principal): boolean;
  },
): void {
  const answer = async <T>(reply: FastifyReply, run: (on: Groups) => Promise<T>) => {
    try {
      if (!groups) throw no('off', 404, 'Groups aren’t open here.');
      return await reply.code(200).send(await run(groups));
    } catch (error) {
      return venueRefusalReply(reply, inWords(error));
    }
  };
  const read = <S extends z.ZodType>(schema: S, value: unknown): z.output<S> => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new UserVenueDoorError('This isn’t a request about a group.', 'trade.venue_request_invalid', 400);
    return parsed.data;
  };
  const admit = (req: FastifyRequest, reply: FastifyReply, scope: Scope): boolean => {
    const principal = deps.requirePrincipal(req, reply);
    if (!principal) return false;
    try {
      requireScope(principal, scope);
    } catch (error) {
      void venueRefusalReply(reply, error);
      return false;
    }
    return deps.requireTradeJurisdiction(req, reply, principal);
  };

  app.get<{ Params: { code: string } }>('/api/v1/groups/invites/:code', publicRead, async (req, reply) =>
    answer(reply, async (on) => {
      // A link that was cut off on its way leads nowhere, like any other wrong one.
      const code = groupCodeSchema.safeParse(req.params.code);
      return { invite: code.success ? await on.invite(code.data) : null };
    }),
  );
  app.get('/api/v1/groups/leaders-part', publicRead, async (_req, reply) =>
    answer(reply, async (on) => ({ usual: await on.leadersPart() })),
  );
  app.get<{ Querystring: { owner?: string } }>('/api/v1/groups/mine', readsTheirs, async (req, reply) => {
    if (!admit(req, reply, 'trade:read')) return;
    return answer(reply, async (on) => ({ group: await on.mine(read(groupLeaveSchema.shape.owner, req.query.owner)) }));
  });
  app.post('/api/v1/groups/mine', changesTheirs, async (req, reply) => {
    if (!admit(req, reply, 'trade:write')) return;
    return answer(reply, async (on) => ({ group: await on.join(read(groupJoinSchema, req.body)) }));
  });
  app.post('/api/v1/groups/leave', getsOut, async (req, reply) => {
    if (!admit(req, reply, 'trade:write')) return;
    return answer(reply, async (on) => ({ group: await on.leave(read(groupLeaveSchema, req.body)) }));
  });
}
