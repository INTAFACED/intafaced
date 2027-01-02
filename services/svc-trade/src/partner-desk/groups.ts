/**
 * Trading groups inside the app: what a leader's link says, which group somebody trades in, and the way in and out. Who is in which group is
 * svc-partner-desk's; what a trade costs is worked out here, by the same function that puts the leader's part on an order.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import { groupCodeSchema, groupJoinSchema, groupLeaveSchema, type GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import {
  groupPageAskSchema,
  groupPageWriteSchema,
  groupStartSchema,
  type GroupPage,
  type GroupResults,
  type LedGroup,
} from '@intafaced/contracts/trade-group-page';
import { formatAmount, max, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { groupName, leaderName, tidyName, type GroupInApp } from '@intafaced/partner-desk-contract';
import type { z } from 'zod';
import { privateRead, privateWrite, publicRead } from '../route-inventory.js';
import { UserVenueDoorError, type UserVenueDoor } from '../venue/user-venue-door.js';
import { venueRefusalReply } from '../venue/user-venue-rest.js';
import { DeskRefused, DeskUnavailable, withLeadersPart, type DeskGroups, type LeaderParts } from './desk-terms.js';
import { readGroupResults } from './group-results.js';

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
  'desk.not_found': 'You don’t lead this group. Nothing was changed.',
  'page.changed': 'This page was changed on another device. Look at it as it is now, then change it.',
  'desk.name_taken': 'You already have a group with this name. Choose another one.',
  'desk.name_not_yours': 'Members would take this name for INTAFACED or the exchange. Choose a name of your own.',
  'desk.name_someone_elses': 'Another group or leader goes by this name already. Choose another one.',
  'account.not_on_venue': 'Your wallet has no account at the exchange yet. Put money in first, then start your group.',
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

/** A page that many members open at once asks the exchange for its leader's trades once a minute. */
const RESULTS_KEPT_MS = 60_000;
const RESULTS_KEPT_MOST = 500;

export class Groups {
  private readonly results = new Map<string, { at: number; read: Promise<GroupResults> }>();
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

  /** What stands on the group's page, to its leader and its members of now. Who that is, svc-partner-desk answers each time. */
  page = async (owner: string, code: string): Promise<GroupPage | null> =>
    (await this.deps.desk.page({ account: owner.toLowerCase(), code })).page;
  async change({ owner, code, version, change }: z.output<typeof groupPageWriteSchema>): Promise<GroupPage | null> {
    return (await this.deps.desk.changePage({ account: owner.toLowerCase(), code, version, change })).page;
  }

  /** The groups this wallet leads. */
  led = (owner: string): Promise<readonly LedGroup[]> => this.deps.desk.led(owner.toLowerCase());
  async start({ owner, name, ledBy }: z.output<typeof groupStartSchema>): Promise<readonly LedGroup[]> {
    const [called, by] = [groupName.safeParse(tidyName(name)), leaderName.nullable().safeParse(ledBy === null ? null : tidyName(ledBy))];
    if (!called.success)
      throw no('refused', 409, 'A group’s name has at most 60 letters, numbers and plain signs, and begins with a letter or a number.');
    if (!by.success) throw no('refused', 409, 'Your own name here has at most 40 letters, numbers and plain signs.');
    const made = await this.deps.desk.start({ account: owner.toLowerCase(), name: called.data, ledBy: by.data });
    return [made, ...(await this.led(owner)).filter((one) => one.code !== made.code)];
  }

  /** How the leader trades: to members only while the leader shows it, and to the leader always, so that they see first what would be shown. */
  async howTheyTrade(owner: string, code: string): Promise<{ shown: boolean; results: GroupResults | null }> {
    const { page, leader } = await this.deps.desk.page({ account: owner.toLowerCase(), code });
    if (!page || !leader || !(page.results || page.leads)) return { shown: false, results: null };
    return { shown: page.results, results: await this.resultsOf(leader) };
  }
  private resultsOf(leader: string): Promise<GroupResults> {
    const now = Date.now(),
      kept = this.results.get(leader);
    if (kept && now - kept.at < RESULTS_KEPT_MS) return kept.read;
    const read = (async () => {
      const { door } = this.deps;
      return readGroupResults(await door.venue(), await door.readableAccount(leader, null), new Date(now));
    })();
    const one = { at: now, read };
    read.catch(() => this.results.get(leader) === one && this.results.delete(leader));
    if (this.results.size >= RESULTS_KEPT_MOST) this.results.clear();
    this.results.set(leader, one);
    return read;
  }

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
    return answer(reply, async (on) => {
      const owner = read(groupLeaveSchema.shape.owner, req.query.owner);
      const [group, led] = await Promise.all([on.mine(owner), on.led(owner)]);
      return { group, led };
    });
  });
  app.get('/api/v1/groups/page', readsTheirs, async (req, reply) => {
    if (!admit(req, reply, 'trade:read')) return;
    return answer(reply, async (on) => {
      const { owner, code } = read(groupPageAskSchema, req.query);
      return { page: await on.page(owner, code) };
    });
  });
  app.get('/api/v1/groups/results', readsTheirs, async (req, reply) => {
    if (!admit(req, reply, 'trade:read')) return;
    return answer(reply, async (on) => {
      const { owner, code } = read(groupPageAskSchema, req.query);
      return on.howTheyTrade(owner, code);
    });
  });
  // The body holds a whole desk at most: `GROUP_DESK_SIZE_MAX`.
  app.post('/api/v1/groups/page', { ...changesTheirs, bodyLimit: 200_000 }, async (req, reply) => {
    if (!admit(req, reply, 'trade:write')) return;
    return answer(reply, async (on) => ({ page: await on.change(read(groupPageWriteSchema, req.body)) }));
  });
  app.post('/api/v1/groups/led', changesTheirs, async (req, reply) => {
    if (!admit(req, reply, 'trade:write')) return;
    return answer(reply, async (on) => ({ led: await on.start(read(groupStartSchema, req.body)) }));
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
