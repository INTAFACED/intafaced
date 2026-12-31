import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { privateKeyToAccount } from 'viem/accounts';
import { expect, it, vi } from 'vitest';
import type { Context } from '@intafaced/contracts/trpc';
import { parseAmount } from '@intafaced/ledger-client/money';
import { partial } from '@intafaced/service-kit/testing';
import type { AccountCopyMade, UserVenueAccountCopy, UserVenuePracticeRuns } from '@intafaced/venue-contracts';
import { userVenueHandler } from '@intafaced/venue-hyperliquid';
import { PRACTICE_VENUE_ID, PracticeStore, PracticeVenue } from '@intafaced/venue-practice';
import { CopiesSeen, type AccountCopyDoor, type CopyClosed } from './account-copy.js';
import { HttpUserVenue } from './http-user-venue.js';
import { practiceRunsRouter, type RunOwner } from './practice-runs.js';
import { stillWorking } from './still-working.js';

type Venue = Awaited<ReturnType<AccountCopyDoor['venue']>>;
type Working = Parameters<typeof stillWorking>[0];

const PERSON = '11111111-1111-4111-8111-1111111111d1';
const OWNER = '0x00000000000000000000000000000000000000F2';
const WHOSE: RunOwner = { userId: PERSON, venueId: 'practice', owner: OWNER.toLowerCase() };
const CONTEXT = {
  principal: partial<NonNullable<Context['principal']>>({ userId: PERSON, scopes: ['trade:read', 'trade:write'], tier: 'basic' }),
  service: null,
  region: 'XX',
  requestId: 'r',
} as Context;
const THEN = new Date('2026-12-30T00:00:00.000Z');

function desk({ practice = true, copied = false, working = 0 } = {}) {
  let no = 1;
  const part = { worth: parseAmount('4000.5'), made: parseAmount('0.5'), open: 1 };
  const run = (one: number) => ({
    run: String(one),
    startedAt: THEN,
    start: parseAmount('10000'),
    added: 0n,
    worth: parseAmount('12.5'),
    made: parseAmount('-9987.5'),
    coins: [{ coin: 'BTC', size: parseAmount('0.001') }],
    open: 0,
    strategies: { accounts: 2, ...part, whole: { ...part, worth: null, made: null } },
  });
  const as = <T>(value: T) => ({ venueId: 'practice', value, asOf: THEN, reportedAt: THEN });
  const view = (): UserVenuePracticeRuns => ({
    stands: String(no),
    turn: `${no}-5`,
    now: run(no),
    kept: no > 1 ? [{ ...run(no - 1), keptAt: THEN }] : [],
    least: parseAmount('10000'),
    most: parseAmount('1000000'),
    add: { nth: 0, least: parseAmount('100'), most: parseAmount('1000000') },
    holds: null,
    refused: null,
  });
  const next = vi.fn(async () => (no++, as(view())));
  const venue = partial<Venue>({
    venue: partial<Venue['venue']>(practice ? { practice } : {}),
    practiceRuns: async () => as(view()),
    startRun: next,
    bringRunBack: next,
    accountCopy: async () =>
      as(
        partial<UserVenueAccountCopy>({
          stands: String(no),
          copy: copied && no === 1 ? partial<AccountCopyMade>({ copiedAt: THEN }) : null,
        }),
      ),
  });
  const door = partial<AccountCopyDoor>({
    venue: async () => venue,
    account: async (owner: string) => ({ venueId: 'practice', owner, subAccount: null }),
  });
  const told = {
    leaves: vi.fn(async (_whose: RunOwner, _turn: { from: string; to: string | null }) => undefined),
    stands: vi.fn(async (_whose: RunOwner, _now: { account: string; isFresh: boolean }) => undefined),
  };
  const closed = vi.fn(async (_copy: CopyClosed) => undefined);
  const caller = practiceRunsRouter(door, { working: async () => working, told }, new CopiesSeen(closed)).createCaller(CONTEXT);
  return { caller, next, told, closed };
}

// Catches: a day's loss limit of the lost account that still stops the fresh one, and a press that is sent twice and opens two.
it('hands a fresh start on once, and lets go of what was told about the account before', async () => {
  const { caller, next, told, closed } = desk({ copied: true });
  const first = await caller.get({ owner: OWNER });
  expect(first).toMatchObject({ stands: '1', now: { worth: '12.5', made: '-9987.5', coins: [{ coin: 'BTC', size: '0.001' }] }, kept: [] });
  // What stands with strategies is told beside it, and a sum that lacks a price is told as not known.
  expect(first.now.strategies).toEqual({ accounts: 2, worth: '4000.5', made: '0.5', open: 1, whole: { worth: null, made: null, open: 1 } });
  const press = { owner: OWNER, turn: first.turn, start: '25000' };
  expect(await caller.start(press)).toMatchObject({ stands: '2', kept: [{ run: '1', keptAt: THEN.toISOString() }], refused: null });
  expect(next).toHaveBeenCalledWith(expect.anything(), { turn: '1-5', start: parseAmount('25000') });
  expect(told.leaves).toHaveBeenCalledExactlyOnceWith(WHOSE, { from: '1', to: null });
  expect(told.stands).toHaveBeenCalledExactlyOnceWith(WHOSE, { account: '2', isFresh: true });
  expect(closed).toHaveBeenCalledOnce();

  expect(await caller.start(press)).toMatchObject({ stands: '2', refused: null });
  expect(await caller.back({ owner: OWNER, turn: first.turn, run: '1' })).toMatchObject({ stands: '2' });
  expect(next).toHaveBeenCalledOnce();
  expect(told.stands).toHaveBeenCalledOnce();
});

// Catches: a recurring buy or a stop of ours from the account before that spends the dollars of the fresh one.
it('leaves no account while something still trades by itself there', async () => {
  const { caller, next, told } = desk({ working: 1 });
  const { turn, holds } = await caller.get({ owner: OWNER });
  expect(holds).toBe('still_working');
  expect(await caller.start({ owner: OWNER, turn, start: '10000' })).toMatchObject({ stands: '1', refused: 'still_working' });
  expect(await caller.back({ owner: OWNER, turn, run: '1' })).toMatchObject({ stands: '1', refused: 'still_working' });
  expect(next).not.toHaveBeenCalled();
  expect(told.leaves).not.toHaveBeenCalled();
  expect(told.stands).not.toHaveBeenCalled();
});

// Catches: money from nowhere on an exchange that isn't play money, whatever it says it can do.
it('exists on play money only', async () => {
  const { caller, next } = desk({ practice: false });
  await expect(caller.get({ owner: OWNER })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  await expect(caller.start({ owner: OWNER, turn: '1-5', start: '10000' })).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  expect(next).not.toHaveBeenCalled();
});

// Catches: a sum or a time that our service can't read any more once it came over HTTP: "$10,000" told as a tiny fraction, and a start that never opens.
it('says and does the same over HTTP with the exchange itself', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'practice-runs-'));
  const store = new PracticeStore(join(dir, 'accounts.sqlite'));
  let server: http.Server | null = null;
  try {
    const wallet = privateKeyToAccount(`0x${'5a'.repeat(32)}`);
    const owner = wallet.address.toLowerCase();
    const venue = new PracticeVenue({
      id: PRACTICE_VENUE_ID,
      displayName: 'Practice',
      appEnv: 'test',
      chainId: 421_614,
      deposit: null,
      clock: () => THEN,
      store,
      markets: [
        { coin: 'BTC', dex: null, szDecimals: 5, maxLeverage: 40, onlyIsolated: false, marginTiers: [{ from: '0', maxLeverage: 40 }] },
      ],
      start: parseAmount('10000'),
      addresses: null,
      history: {
        candles: async () => [],
        candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
        fundingHistory: async () => [],
        wideBook: async () => Promise.reject(new Error('no book is read here')),
      },
    });
    server = http.createServer(userVenueHandler(venue, { chainId: 421_614, deposit: null }));
    await new Promise<void>((listens) => server!.listen(0, '127.0.0.1', listens));
    const { port } = server.address() as AddressInfo;
    const over = await HttpUserVenue.connect({ baseUrl: `http://127.0.0.1:${port}`, timeoutMs: 5000 });
    const account = { venueId: PRACTICE_VENUE_ID, owner, subAccount: null };
    const earned = await over.practiceEarnings(account, { since: new Date(0), until: THEN, asset: 'USDC' });
    expect(earned.value).toBe(parseAmount('0'));
    const door: AccountCopyDoor = { venue: async () => over, account: async () => account };
    const caller = practiceRunsRouter(
      door,
      { working: async () => 0, told: { leaves: async () => undefined, stands: async () => undefined } },
      new CopiesSeen(null),
    ).createCaller(CONTEXT);

    const first = await caller.get({ owner });
    expect(first).toMatchObject({ least: '10000', most: '1000000', now: { start: '10000', worth: '10000', made: '0' }, kept: [] });
    venue.credit(account, { asset: 'USDC', amount: parseAmount('5.25'), ref: 'test:paid-in' });
    // two windows that saw the same account, and a call that is sent again: dollars on top come once, and are no profit
    const more = { owner, turn: first.turn, nth: first.add.nth, dollars: '5000' };
    const [one, two] = await Promise.all([caller.add(more), caller.add({ ...more, dollars: '7000' })]);
    expect([one.add.nth, two.add.nth]).toEqual([1, 1]);
    expect(await caller.add(more)).toMatchObject({
      turn: first.turn,
      add: { nth: 1 },
      now: { added: '5000', worth: '15005.25', made: '0' },
    });
    expect(await caller.add({ ...more, nth: 1, dollars: '99' })).toMatchObject({ refused: 'not_an_amount', now: { added: '5000' } });
    const next = await caller.start({ owner, turn: first.turn, start: '25000' });
    const was = { run: first.stands, start: '10000', added: '5000', worth: '15005.25', made: '0', keptAt: THEN.toISOString() };
    expect(next).toMatchObject({ refused: null, now: { start: '25000', worth: '25000' }, kept: [was] });
    expect(await caller.start({ owner, turn: next.turn, start: '9999' })).toMatchObject({ refused: 'not_an_amount', stands: next.stands });
    const back = await caller.back({ owner, turn: next.turn, run: first.stands });
    expect(back).toMatchObject({ refused: null, stands: first.stands, now: { worth: '15005.25' } });
  } finally {
    server?.closeAllConnections();
    server?.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

type Rule = Awaited<ReturnType<Working['recurring']['listForUser']>>[number];
type Run = Awaited<ReturnType<Working['liveRuns']['listForUser']>>[number];
type Plan = Awaited<ReturnType<Working['plans']['runningFor']>>[number];

it('counts what trades by itself on this wallet, and nothing that ended, only stopped for now, or stands on another one', async () => {
  const mine = { venueId: 'practice', owner: OWNER };
  const others = { venueId: 'practice', owner: '0x00000000000000000000000000000000000000f3' };
  const count = (over: Partial<Working>) =>
    stillWorking({
      uses: [null],
      waitingFor: async () => 0,
      recurring: { listForUser: async () => [] },
      liveRuns: { listForUser: async () => [] },
      plans: { runningFor: async () => [] },
      ...over,
    })(WHOSE);
  const rules = (...all: Partial<Rule>[]) => ({ recurring: { listForUser: async () => all.map((one) => partial<Rule>(one)) } });
  const runs = (...all: Partial<Run>[]) => ({ liveRuns: { listForUser: async () => all.map((one) => partial<Run>(one)) } });
  const guards = (owner: string) => ({
    plans: { runningFor: async () => [partial<Plan>({ rules: { kind: 'stop', owner, distancePct: '5' } })] },
  });
  expect(await count({})).toBe(0);
  expect(await count({ uses: [{ uses: async () => 2 }, null], waitingFor: async () => 1 })).toBe(3);
  expect(await count(rules({ ...mine, status: 'active' }, { ...mine, status: 'suspended_insufficient_funds' }))).toBe(2);
  expect(await count(rules({ ...mine, status: 'paused' }, { ...mine, status: 'terminated' }, { ...others, status: 'active' }))).toBe(0);
  expect(await count(runs({ ...mine, state: 'running' }, { ...mine, state: 'stopped' }, { ...others, state: 'running' }))).toBe(1);
  expect(await count(guards(OWNER))).toBe(1);
  expect(await count(guards(others.owner))).toBe(0);
});
