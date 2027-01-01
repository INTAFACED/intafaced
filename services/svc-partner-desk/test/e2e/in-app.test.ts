/**
 * The whole of what a leader's link is for: somebody joins inside INTAFACED's app, trades on the app's own practice exchange, and the leader reads
 * exactly what that paid. The exchange is the real one of the beta with a book that stands still; svc-trade's calls are signed as it signs them.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { parseAmount } from '@intafaced/money-math';
import {
  PARTNER_DESK_GROUP_BY_CODE,
  PARTNER_DESK_GROUP_OF_ACCOUNT,
  PARTNER_DESK_JOIN_FROM_APP,
  PARTNER_DESK_LEADERS_PART,
  PARTNER_DESK_LEAVE_FROM_APP,
  type DeskView,
  type GroupInApp,
  type OrdersPlacedElsewhere,
} from '@intafaced/partner-desk-contract';
import { PRACTICE_VENUE_ID, PracticeStore, PracticeVenue, hyperliquidInfo } from '@intafaced/venue-practice';
import type { ApiError, Person } from '../support/client.js';
import { SECRET, asService, tell } from '../support/elsewhere.js';
import { World } from '../support/world.js';

/** What the app takes, in tenths of a basis point: less than the desk's own page asks for, so that a mix-up of the two shows. */
const APP_FEE = 5;
const SHARE = 60_000;
/** Our fee account. On that exchange it begins without a cent, as on the beta. */
const OURS = `0x${'0f'.repeat(20)}`;

const ends: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0).reverse()) await end();
});

async function practiceExchange() {
  const folder = mkdtempSync(join(tmpdir(), 'partner-desk-in-app-'));
  const store = new PracticeStore(join(folder, 'accounts.sqlite'));
  const none = () => Promise.resolve([]);
  let ahead = 0;
  const now = () => Date.now() + ahead;
  const venue = new PracticeVenue({
    id: PRACTICE_VENUE_ID,
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit: null,
    clock: () => new Date(now()),
    store,
    markets: [
      {
        coin: 'BTC',
        dex: null,
        szDecimals: 5,
        maxLeverage: 40,
        onlyIsolated: false,
        marginTiers: [{ from: '0', maxLeverage: 40 }],
      },
    ],
    start: parseAmount('10000'),
    noStart: [OURS],
    addresses: null,
    warn: () => undefined,
    history: {
      candles: none,
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: none,
      wideBook: () => Promise.reject(new Error('no wide book here')),
    },
  });
  const prices = () => {
    venue.onBook({ coin: 'BTC', timeMs: now(), bids: [{ px: '50000', sz: '100' }], asks: [{ px: '50001', sz: '100' }] });
    venue.onPrices({
      coin: 'BTC',
      mark: '50000',
      oracle: '50000',
      dayOpen: null,
      funding: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
  };
  prices();
  const fresh = setInterval(prices, 500);
  const info = hyperliquidInfo(venue, (message) => console.error(`exchange: ${message}`));
  const server = createServer((req, res) => void info(req, res));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  ends.push(async () => {
    clearInterval(fresh);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    store.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const time = vi.spyOn(venue, 'now');
  /** Waits until the service has heard the new time: it goes by the last answer in between. */
  const aMinuteLater = async () => {
    ahead += 60_000;
    prices();
    const before = time.mock.calls.length;
    await until(
      'the service to ask for the time',
      () => time.mock.calls.length,
      (count) => count > before,
    );
  };
  return { venue, aMinuteLater, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const refused = (ask: Promise<unknown>) =>
  ask.then(
    () => 'answered',
    (error: ApiError) => `${error.status} ${error.code}`,
  );

async function open(more: Record<string, string> = {}) {
  const { venue, url, aMinuteLater } = await practiceExchange();
  const world = await World.open({
    INTERNAL_SERVICE_SECRET: SECRET,
    HL_API_URL: url,
    PARTNER_DESK_PRACTICE: 'on',
    PARTNER_DESK_APP_URL: 'https://app.test',
    PARTNER_DESK_BUILDER_ADDRESS: OURS,
    ...more,
  });
  ends.push(() => world.close());
  const leader = await world.person();
  const desk = await leader.createDesk('Night desk', [{ address: leader.address, share: SHARE }]);
  const group = (path: string, body: object) => asService<{ group: GroupInApp | null }>(world, path, body).then((a) => a.group);
  const code = desk.inviteCode;

  const send = async (who: Person, intent: Parameters<PracticeVenue['prepare']>[2]) => {
    const account = { venueId: PRACTICE_VENUE_ID, owner: who.address, subAccount: null };
    const prepared = await venue.prepare(account, { role: 'owner', address: who.address }, intent);
    const signature = await who.wallet.sign({ hash: prepared.digest as `0x${string}` });
    const outcome = await venue.submit(prepared, { digest: prepared.digest, signature, signedBy: who.address });
    if (!outcome.definite || !outcome.accepted) throw new Error(`the exchange said no: ${JSON.stringify(outcome)}`);
    return prepared;
  };
  let orders = 0;
  return {
    world,
    leader,
    desk,
    aMinuteLater,
    byCode: (one = code) => group(PARTNER_DESK_GROUP_BY_CODE.path, { code: one }),
    of: (who: Person) => group(PARTNER_DESK_GROUP_OF_ACCOUNT.path, { account: who.address }),
    joinAs: (who: Person, over: object = {}) =>
      group(PARTNER_DESK_JOIN_FROM_APP.path, { account: who.address, code, version: 1, agreedMaxTenthsBp: APP_FEE, ...over }),
    leaveAs: (who: Person) => group(PARTNER_DESK_LEAVE_FROM_APP.path, { account: who.address, code }),
    agree: (who: Person) => send(who, { kind: 'approve_builder_fee', builder: OURS, maxFeeBps: parseAmount('0.5') }),
    /** Buys on the app's exchange as svc-trade signs it, and gives back what svc-trade tells the desk of it. */
    async buy(
      who: Person,
      size: string,
      shares = [{ address: leader.address, perHundredThousand: SHARE }],
    ): Promise<OrdersPlacedElsewhere> {
      const prepared = await send(who, {
        kind: 'place_order',
        symbol: 'BTC-PERP',
        side: 'buy',
        type: 'market',
        timeInForce: 'IOC',
        price: parseAmount('50100'),
        amount: parseAmount(size),
        reduceOnly: false,
        clientOrderKey: `order:test:${(orders += 1)}`,
        builderFee: { builder: OURS, feeBps: parseAmount('0.5'), ...(shares.length > 0 ? { shares } : {}) },
      });
      return {
        network: PRACTICE_VENUE_ID,
        member: who.address,
        account: who.address,
        deskId: desk.id,
        termsVersion: 1,
        feeTenthsBp: APP_FEE,
        nonce: prepared.nonce,
        preparedAt: prepared.preparedAt.toISOString(),
        expiresAt: new Date(prepared.preparedAt.getTime() + 60_000).toISOString(),
        orders: [
          {
            cloid: prepared.venueClientOrderId!,
            // That exchange names its orders in letters: see `reportOf` in svc-trade.
            venueOrderId: null,
            coin: 'BTC',
            side: 'buy',
            size,
            limitPrice: '50100',
            tif: 'Ioc',
            reduceOnly: false,
            outcome: 'accepted',
          },
        ],
      };
    },
  };
}

// Catches: a leader who is told a wrong sum, or nothing at all, about a member who trades inside the app.
it('a trade in the app reaches the leader as exactly what it paid them, and says nothing about who or what', async () => {
  const { world, leader, desk, aMinuteLater, joinAs, leaveAs, of, agree, buy } = await open();
  // What the exchange had paid before the first trade is read by then: a statement compares with that.
  await until(
    'the first reading of what the exchange paid',
    () => world.sql`SELECT 1 FROM partner_desk.accrual_readings`,
    (rows) => rows.length > 0,
  );
  await aMinuteLater();
  // Catches: a desk that calls itself not ready over money that nobody there asks for.
  expect(await fetch(`${world.serviceUrl}/ready`).then((r) => r.json())).toMatchObject({ ok: true });
  const member = await world.person();
  await agree(member);
  expect(await joinAs(member)).toMatchObject({ name: 'Night desk', terms: { version: 1, agreedMaxTenthsBp: APP_FEE } });
  const told: OrdersPlacedElsewhere[] = [];
  for (const size of ['0.01272', '0.00031', '0.0333']) {
    told.push(await buy(member, size));
    expect(await tell(world, told.at(-1)!)).toEqual({ recorded: 1, known: 0 });
  }
  expect(await tell(world, told[0]!)).toEqual({ recorded: 0, known: 1 });

  // 0.5 of a basis point of each trade, and of every fee 60%, as the exchange splits it.
  const totals = { orders: 3, feeCharged: '0.115826', earned: '0.0694956' };
  const seen = await until(
    'the statement',
    () => leader.statement(desk.id),
    (s) => s.totals.orders === 3 && s.result !== 'pending',
  );
  expect(seen).toMatchObject({ result: 'adds_up', totals });

  const read = JSON.stringify(await leader.statementAsLeader(desk.id)).toLowerCase();
  for (const secret of [member.address, 'btc', '0.01272', ...told.flatMap((one) => one.orders.map((o) => o.cloid))])
    expect(read).not.toContain(secret);

  // On the beta nobody waits for the night: the leader closes the day by hand, and the exact pay stands there.
  const closed = await until(
    'the close',
    () => leader.closeToday(desk.id),
    (day) => day.state === 'closed',
  );
  expect(closed).toMatchObject({ result: 'matched', earned: '0.0694956', recipients: [{ address: leader.address, difference: '0' }] });
  // Who came in through the app has signed the fee before: nobody reads that it's still to do.
  expect((await leader.get<DeskView>(`/v1/desks/${desk.id}`)).members).toMatchObject([{ here: true, feeSigned: true, trades: true }]);

  // Whoever left pays their old leader nothing more, and what was earned stays.
  expect(await leaveAs(member)).toBeNull();
  expect(await of(member)).toBeNull();
  await buy(member, '0.02', []);
  await world.restart();
  const after = await until(
    'the statement after they left',
    () => leader.statement(desk.id),
    (s) => s.result !== 'pending',
  );
  expect(after).toMatchObject({ result: 'adds_up', totals });
});

// Catches: "could not be compared" on a leader's first day (seed 32 of the launch day). A service that has just started knows the exchange's clock only to
// within five minutes, so by the clock its first reading could hold the trade that came seconds later.
it('a leader whose first member trades at once after a start reads that it matched, to the last digit', async () => {
  const { world, leader, desk, joinAs, agree, buy } = await open({ VENUE_LAG_MS: '300000' });
  const member = await world.person();
  await agree(member);
  await joinAs(member);
  expect(await tell(world, await buy(member, '0.01272'))).toEqual({ recorded: 1, known: 0 });
  await until(
    'the trade',
    () => leader.statement(desk.id),
    (s) => s.totals.orders === 1,
  );
  const closed = await until(
    'the close',
    () => leader.closeToday(desk.id),
    (day) => day.state === 'closed',
  );
  expect(closed).toMatchObject({ result: 'matched', recipients: [{ address: leader.address, difference: '0' }] });
});

// Catches: somebody who is in a group on other terms than they read, in two at once, or in their own; and an order followed at the wrong exchange.
it('joins on what was read and on nothing else, once', async () => {
  const { world, leader, desk, byCode, joinAs, of, agree, buy } = await open();
  const member = await world.person();
  // What the app's page about fees says of a leader's part is the owner's setting, and no other number.
  expect(await asService<{ usual: number | null }>(world, PARTNER_DESK_LEADERS_PART.path, {})).toEqual({ usual: 80_000 });
  expect(await byCode()).toEqual({
    code: desk.inviteCode,
    name: 'Night desk',
    ledBy: null,
    leader: leader.address,
    terms: {
      deskId: desk.id,
      version: 1,
      builder: OURS,
      agreedMaxTenthsBp: 50,
      recipients: [{ address: leader.address, share: SHARE }],
    },
  });
  expect(await byCode('nobodysgroup')).toBeNull();
  expect(await refused(joinAs(member, { version: 2 }))).toMatch(/invite\.terms_changed$/);
  expect(await refused(joinAs(member, { code: 'nobodysgroup' }))).toMatch(/invite\.not_found$/);
  expect(await refused(joinAs(leader))).toMatch(/member\.earns_from_desk$/);
  expect(await of(member)).toBeNull();
  const joined = await joinAs(member);
  expect(await joinAs(member)).toEqual(joined);
  expect(await of(member)).toEqual(joined);
  expect(await world.sql`SELECT 1 FROM partner_desk.members WHERE account = ${member.address}`).toHaveLength(1);

  await agree(member);
  const order = await buy(member, '0.01');
  expect(await refused(tell(world, { ...order, network: 'hyperliquid-testnet' }))).toMatch(/order\.other_exchange$/);
});
