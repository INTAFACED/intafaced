import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { groupInviteSchema, type GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { GroupInApp } from '@intafaced/partner-desk-contract';
import { partial } from '@intafaced/service-kit/testing';
import { DeskRefused, DeskUnavailable, withLeadersPart, type DeskGroups } from './desk-terms.js';
import { Groups, attachGroupRoutes, inviteOf, type GroupsDeps } from './groups.js';

const a = parseAmount;
const OURS = '0x00000000000000000000000000000000000000b1';
const LEADER = '0x00000000000000000000000000000000000000d1';
const OWNER = '0x00000000000000000000000000000000000000AA';
const LED_BY = '0x00000000000000000000000000000000000000e1';
const CODE = 'F3VgSKeCTZf1anc5';
const group = (over: Partial<GroupInApp['terms']> = {}): GroupInApp => ({
  code: CODE,
  name: 'Night desk',
  ledBy: 'nightdesk',
  leader: LED_BY,
  terms: {
    deskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    version: 3,
    builder: OURS,
    agreedMaxTenthsBp: 25,
    recipients: [{ address: LEADER, share: 60_000 }],
    ...over,
  },
});
const fee = (oursBps: Amount | null, mostBps = oursBps) => ({ builder: OURS, exchangeBps: a('4.5'), oursBps, mostBps });

describe('what the page says a trade costs', () => {
  // Catches: a page that names another cost than the order carries, or a group that makes a trade dearer.
  it.each([
    ['0.5', 25, 60_000],
    ['2.5', 25, 60_000],
    ['2.5', 5, 33_333],
    ['0.7', 100, 1],
  ])('with a fee of %s, a yes to %i tenths and %i parts for the leader it is what the order carries', (ours, agreedMaxTenthsBp, share) => {
    const { terms } = group({ agreedMaxTenthsBp, recipients: [{ address: LEADER, share }] });
    const { cost } = inviteOf({ ...group(), terms }, fee(a(ours)))!;
    const carried = withLeadersPart({ builder: OURS, feeBps: a(ours) }, { basis: 'answered', terms });
    expect(a(cost.leaderBps) + a(cost.appBps)).toBe(carried.feeBps);
    expect(a(cost.leaderBps)).toBe((carried.feeBps * BigInt(share)) / 100_000n);
    expect([cost.aloneBps, cost.mostBps]).toEqual([ours, ours]);
    expect(cost.exchangeBps).toBe('4.5');
  });

  it('says nothing where nothing true can be said: without a fee of ours, or for a leader the exchange couldn’t pay', () => {
    expect(inviteOf(group(), fee(null))).toBeNull();
    expect(inviteOf(group(), fee(0n))).toBeNull();
    expect(inviteOf(group({ builder: LEADER }), fee(a('0.5')))).toBeNull();
  });
});

const apps: { close(): Promise<unknown> }[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.close();
});

/** The routes with a desk behind them that knows one group. `state` is what a test changes. */
function open(over: Partial<{ ours: Amount | null; most: Amount; signed: Amount; fails: Error | null }> = {}) {
  const state = {
    ours: a('0.5') as Amount | null,
    most: a('2'),
    signed: a('2'),
    fails: null as Error | null,
    group: group(),
    part: 25_000 as number | null,
    ...over,
  };
  const members = new Map<string, GroupInApp>();
  const joins: Parameters<DeskGroups['join']>[0][] = [];
  const told: [string, boolean][] = [];
  const answer = <T>(value: T): T => {
    if (state.fails) throw state.fails;
    return value;
  };
  const desk: DeskGroups = {
    byCode: async (code) => answer(code === CODE ? state.group : null),
    ofAccount: async (account) => answer(members.get(account) ?? null),
    join: async (ask) => {
      answer(null);
      joins.push(ask);
      members.set(ask.account, { ...state.group, terms: { ...state.group.terms, agreedMaxTenthsBp: ask.agreedMaxTenthsBp } });
      return members.get(ask.account)!;
    },
    leave: async ({ account, code }) => {
      if (answer(members.get(account))?.code === code) members.delete(account);
      return members.get(account) ?? null;
    },
    leadersPart: async () => answer(state.part),
  };
  const known = <T>(value: T) => ({ known: true as const, value });
  const door = partial<GroupsDeps['door']>({
    publishedBuilderAddress: () => OURS,
    mostOfOurFee: () => state.most,
    publicFees: async () =>
      ({ value: { markets: [{ symbol: 'BTC-PERP', takerFeeBps: known(a('4.5')), builderFeeBps: known(state.ours) }] } }) as never,
    readableAccount: async (owner: string) => ({ venueId: 'intafaced-practice', owner, subAccount: null }) as never,
    venue: async () => ({ builderFeeApproval: async () => ({ value: state.signed }) }) as never,
  });
  const app = Fastify();
  apps.push(app);
  attachGroupRoutes(app, new Groups({ desk, door, leaderParts: { told: (owner, terms) => void told.push([owner, terms !== null]) } }), {
    requirePrincipal: () => partial<Principal>({ sub: 'a', scopes: ['trade:read', 'trade:write'] }),
    requireTradeJurisdiction: () => true,
  });
  const ask = async (method: 'GET' | 'POST', url: string, payload?: object) => {
    const reply = await app.inject({ method, url, ...(payload ? { payload } : {}) });
    const body = reply.json() as { invite?: GroupInvite | null; group?: GroupInvite | null; intafacedCode?: string; message?: string };
    return { status: reply.statusCode, ...body };
  };
  const invite = async () => groupInviteSchema.parse((await ask('GET', `/api/v1/groups/invites/${CODE}`)).invite);
  const join = ({ code, version, cost }: GroupInvite) => ask('POST', '/api/v1/groups/mine', { owner: OWNER, code, version, cost });
  const mine = () => ask('GET', `/api/v1/groups/mine?owner=${OWNER}`);
  const leave = (code = CODE) => ask('POST', '/api/v1/groups/leave', { owner: OWNER, code });
  return { state, joins, told, ask, invite, join, mine, leave };
}

describe('in and out of a group inside the app', () => {
  it('reads the invitation, joins on it, and leaves; the next order hears of both', async () => {
    const { joins, told, invite, join, mine, leave } = open();
    const read = await invite();
    expect(read.cost).toEqual({ exchangeBps: '4.5', leaderBps: '0.3', appBps: '0.2', aloneBps: '0.5', mostBps: '2' });
    expect(await mine()).toMatchObject({ status: 200, group: null });
    expect(await join(read)).toMatchObject({ status: 200, group: read });
    expect(joins).toEqual([{ account: OWNER.toLowerCase(), code: CODE, version: 3, agreedMaxTenthsBp: 20 }]);
    expect(await mine()).toMatchObject({ group: read });
    // A late press on another group's button ends nothing.
    expect(await leave('anothergroup')).toMatchObject({ status: 200, group: read });
    expect(await leave()).toMatchObject({ status: 200, group: null });
    expect(told).toEqual([
      [OWNER, true],
      [OWNER, true],
      [OWNER, false],
    ]);
  });

  // Catches: a leader's address, or anything else that isn't on the page, in an answer that anybody can ask for.
  it('gives the page what it shows, and no address but the leader’s own', async () => {
    const { ask } = open();
    const answer = await ask('GET', `/api/v1/groups/invites/${CODE}`);
    expect(JSON.stringify(answer).match(/0x[\da-f]+/gi)).toEqual([LED_BY]);
    expect(await ask('GET', '/api/v1/groups/invites/cut')).toMatchObject({ status: 200, invite: null });
  });

  // Catches: a part ten times too large on the page about fees, and a zero where nobody set one or nobody could say.
  it('says a leader’s usual part of our fee, to anybody', async () => {
    const { state, ask } = open();
    const read = () => ask('GET', '/api/v1/groups/leaders-part');
    expect(await read()).toMatchObject({ status: 200, usual: '0.25' });
    state.part = 12_345;
    expect(await read()).toMatchObject({ usual: '0.12345' });
    state.part = null;
    expect(await read()).toMatchObject({ status: 200, usual: null });
    state.fails = new DeskUnavailable('away');
    expect(await read()).toMatchObject({ status: 503, intafacedCode: 'trade.group_unread' });
  });

  // Catches: a page that names less than the wallet signs for all its orders, or somebody who joins at a price they never read.
  it('joins nobody on other costs than they read, nor without their wallet’s yes', async () => {
    const { state, joins, invite, join } = open();
    const read = await invite();
    state.ours = a('0.8');
    expect(await join(read)).toMatchObject({ status: 409, intafacedCode: 'trade.group_changed' });
    state.ours = a('0.5');
    state.group = group({ version: 4 });
    expect(await join(read)).toMatchObject({ status: 409, intafacedCode: 'trade.group_changed' });
    state.group = group();
    state.most = a('3');
    expect(await join(read)).toMatchObject({ status: 409, intafacedCode: 'trade.group_changed' });
    state.most = a('2');
    // Enough for a trade, and not for what the page says is signed.
    state.signed = a('0.5');
    expect(await join(read)).toMatchObject({ status: 409, intafacedCode: 'trade.group_refused' });
    expect(joins).toEqual([]);
  });

  it('is closed until the app has a fee, and whoever is in still gets out', async () => {
    const { state, ask, invite, join, leave } = open();
    await join(await invite());
    state.ours = null;
    expect(await ask('GET', `/api/v1/groups/invites/${CODE}`)).toMatchObject({ status: 503, intafacedCode: 'trade.group_off' });
    expect(await leave()).toMatchObject({ status: 200, group: null });
  });

  it('a desk that is away is no answer about the person, and its no comes in words', async () => {
    const { state, mine, invite, join } = open();
    const read = await invite();
    state.fails = new DeskUnavailable('TEST: away');
    expect(await mine()).toMatchObject({ status: 503, intafacedCode: 'trade.group_unread' });
    state.fails = new DeskRefused('TEST: no', 'member.already_in_a_desk');
    expect(await join(read)).toMatchObject({ status: 409, message: 'You trade in another group now. Leave that one first.' });
  });
});
