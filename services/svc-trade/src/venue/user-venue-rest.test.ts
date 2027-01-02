import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it, beforeEach, vi } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError, createStepUpCheck } from '@intafaced/contracts/step-up-check';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { VenueRefusalError, withdrawalAssetOf, type UserVenue, type UserVenueAccount } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { attachTogether } from '../together.js';
import { attachUserVenueRoutes, type UserVenueRestDeps } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';
import {
  asOf,
  joinVenueMarket,
  marketRows,
  venueMarketFiguresReadSchema,
  venueMarketFiguresSchema,
  venueMarketColumnsSchema,
  venueMarketRulesSchema,
  venueMarketSchema,
  withMovedFigures,
  type VenueMarketFigures,
  type VenueMovedFigures,
} from '@intafaced/contracts/trade-venue-door';
import { z } from 'zod';
import { TRADE_VENUE_DEMO } from '@intafaced/contracts/trade-venue-demo-procedures';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const USER = { userId: '11111111-1111-4111-8111-1111111111c1', sid: 's-1', scopes: ['trade:read', 'trade:write'] } as Principal;
const key = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest')));
const owner = key.address.toLowerCase();

let app: FastifyInstance;
let server: http.Server;
let url: string;
let sim: TestVenueSimulator;
beforeAll(async () => {
  ({ server, url, sim } = await startTestVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', chainId: 84532 }));
});
afterAll(async () => new Promise<void>((r) => server.close(() => r())));
afterEach(async () => app?.close());

async function mount(
  door: UserVenueDoor | null,
  slippageCapBps: number | null = null,
  verified = true,
  marginSamples: UserVenueRestDeps['marginSamples'] = null,
  into: FastifyInstance = Fastify(),
) {
  app = into;
  const router = door
    ? new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date(TEST_NOW_MS) })
    : null;
  attachUserVenueRoutes(app, router, {
    requirePrincipal: () => USER,
    requireTradeJurisdiction: (_req, reply) => {
      if (verified) return true;
      void reply.code(403).send({ code: 'PermissionDenied', message: 'TEST not verified', intafacedCode: 'denied.kyc_required' });
      return false;
    },
    slippageCapBps,
    spreadLimitBps: slippageCapBps === null ? null : 100,
    marginSamples,
  });
  await app.ready();
  return app;
}

function door(
  withdrawStepUp: 'approve' | 'required' = 'approve',
  slippageCapBps: number | null = null,
  builder: BuilderFeeValue | null = null,
) {
  return new UserVenueDoor(doorDeps(withdrawStepUp, slippageCapBps, builder));
}

function doorDeps(
  withdrawStepUp: 'approve' | 'required' = 'approve',
  slippageCapBps: number | null = null,
  builder: BuilderFeeValue | null = null,
): ConstructorParameters<typeof UserVenueDoor>[0] {
  return {
    connect: () => HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 }),
    appEnv: 'test',
    store: new InMemoryPreparedActionStore(),
    stepUp: {
      async require(req) {
        if (withdrawStepUp === 'required' && !req.approvalId) throw new StepUpCheckError('confirm first', 'identity.step_up_required');
        return { stepUpEventId: 'x', consumedAt: null, replayed: false };
      },
    },
    builder,
    slippageCapBps,
    spreadLimitBps: 100,
    closeSlippageBps: 1000,
    now: () => new Date(TEST_NOW_MS),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP', 'XAU-PERP', 'XSTK-PERP', 'XSTD-PERP'])),
  };
}

describe('/api/v1/venue/*', () => {
  // Catches: a price that moved but isn't sent, or a rule, a new or a removed market that stays "unchanged" (#19383). Every answer is
  // valid by its schema, so types and schemas can't tell.
  it('the two halves of the market list always make the whole list, and rules that stay the same say 304', async () => {
    type Row = Record<string, unknown> & { symbol: string; mark: unknown; lotSize: string };
    let change = (rows: Row[]): Row[] => rows;
    let venueReads = 0;
    const connect = () =>
      HttpUserVenue.connect({
        baseUrl: url,
        timeoutMs: 2000,
        fetch: async (input, init) => {
          const res = await fetch(input, init);
          if (!String(input).endsWith('/markets')) return res;
          venueReads++;
          const read = (await res.json()) as { value: Row[] };
          return Response.json({ ...read, value: change(read.value) });
        },
      });
    app = Fastify();
    attachTogether(app, { requirePrincipal: () => USER });
    await mount(new UserVenueDoor({ ...doorDeps(), connect }), null, true, null, app);

    let etag = '';
    let rules: z.infer<typeof venueMarketRulesSchema>[] = [];
    let rulesVersion = '';
    let held: { version: string; value: readonly VenueMarketFigures[] } | undefined;
    const movedBySymbol = (value: VenueMovedFigures) =>
      Object.fromEntries(
        Object.entries(value).map(([way, { skip, values }]) => {
          let at = -1;
          return [way, Object.fromEntries(skip.map((over, i) => [held!.value[(at += over + 1)]!.symbol, values[i]]))];
        }),
      );
    const look = async () => {
      const query = new URLSearchParams([
        ['ask', '/api/v1/venue/market-rules'],
        ['ask', `/api/v1/venue/market-figures${held ? `?since=${held.version}` : ''}`],
        ...(etag ? [['inm', `0:${etag}`] satisfies [string, string]] : []),
      ]);
      const before = venueReads;
      const [first, second] = (await app.inject({ url: `/api/v1/together?${query}` })).json().answers;
      expect(venueReads - before).toBe(1);
      if (first.status === 200) {
        const columns = asOf(venueMarketColumnsSchema).parse(first.body).value;
        rules = z.array(venueMarketRulesSchema).parse(marketRows(columns));
        rulesVersion = first.body.version;
      }
      etag = first.etag;
      expect(second.status).toBe(200);
      const read = venueMarketFiguresReadSchema.parse(second.body);
      expect(read.rules).toBe(rulesVersion);
      held = { version: read.version, value: withMovedFigures(held, read, (one) => venueMarketFiguresSchema.parse(one))! };
      const whole = (await app.inject({ url: '/api/v1/venue/markets' })).json();
      const joined = rules.map((one, i) => joinVenueMarket(one, held!.value[i]!));
      expect(held.value).toHaveLength(rules.length);
      expect(JSON.stringify(joined)).toBe(JSON.stringify(z.array(venueMarketSchema).parse(whole.value)));
      return { rules: first.status, moved: read.since === null ? 'all' : movedBySymbol(read.value) };
    };

    expect(await look()).toEqual({ rules: 200, moved: 'all' });
    expect(await look()).toEqual({ rules: 304, moved: {} });
    const of = (symbol: string, now: Partial<Row>) => (rows: Row[]) =>
      rows.map((row) => (row.symbol === symbol ? { ...row, ...now } : row));
    const price = { known: true, value: '61234.500000000000000001' };
    change = of('BTC-PERP', { mark: price });
    expect(await look()).toEqual({ rules: 304, moved: { 'mark.value': { 'BTC-PERP': price.value } } });
    const stale = held;
    change = (rows) => of('BTC-PERP', { mark: price })(of('XAU-PERP', { mark: price })(rows));
    expect(await look()).toEqual({ rules: 304, moved: { 'mark.value': { 'XAU-PERP': price.value } } });
    change = (rows) => rows;
    // Somebody who looked away for two turns gets all that moved since, also what went back.
    held = stale;
    const back = (await look()).moved;
    expect(Object.keys(typeof back === 'string' ? {} : back['mark.value']!).sort()).toEqual(['BTC-PERP', 'XAU-PERP']);
    // A figure that is no longer known has other parts than before: nobody may keep the old price in them.
    change = of('BTC-PERP', { mark: { known: false } });
    expect(await look()).toEqual({ rules: 304, moved: 'all' });
    change = (rows) => rows;
    expect(await look()).toEqual({ rules: 304, moved: 'all' });
    change = of('BTC-PERP', { lotSize: '0.5' });
    expect(await look()).toEqual({ rules: 200, moved: {} });
    change = (rows) => rows.filter((row) => row.symbol !== 'XAU-PERP');
    expect(await look()).toEqual({ rules: 200, moved: 'all' });
    change = (rows) => rows;
    expect(await look()).toEqual({ rules: 200, moved: 'all' });
    held = { version: 'another-service.7', value: [] };
    expect(await look()).toEqual({ rules: 304, moved: 'all' });

    // Asked one after the other, with a halt in between: the figures name the rules of their own read, not the ones answered before.
    const alone = async (half: string) => (await app.inject({ url: `/api/v1/venue/market-${half}` })).json();
    const before = await alone('rules');
    change = of('BTC-PERP', { lotSize: '0.5' });
    const after = await alone('figures');
    expect(after.rules).not.toBe(before.version);
    expect(after.rules).toBe((await alone('rules')).version);
  });

  // Catches: asking for a fresh setting at confirmation, then dropping that request on the way to the venue.
  it('the venue can tell a confirmation from an ordinary look at leverage', async () => {
    const asked: unknown[] = [];
    const connect = () =>
      HttpUserVenue.connect({
        baseUrl: url,
        timeoutMs: 2000,
        fetch: (input, init) => {
          if (String(input).endsWith('/leverage')) asked.push(JSON.parse(String(init?.body)));
          return fetch(input, init);
        },
      });
    await mount(new UserVenueDoor({ ...doorDeps(), connect }));
    for (const mode of ['', '&fresh=1', '']) {
      const answer = await app.inject({ url: `/api/v1/venue/leverage?owner=${owner}&symbol=BTC-PERP${mode}` });
      expect(answer.statusCode, answer.body).toBe(200);
    }
    const ordinary = { account: { owner, subAccount: null, venueId: sim.venue.id }, symbol: 'BTC-PERP' };
    expect(asked).toEqual([ordinary, { ...ordinary, options: { fresh: true } }, ordinary]);
  });

  // Catches: a venue withdrawal prepared with no second-factor approval; the approval is optional on the wire, so types pass, and no other test sends one without it.
  it('a withdrawal with no step-up approval is refused and prepares nothing; the same one with an approval is prepared', async () => {
    await mount(door('required'));
    const withdraw = (approval: object) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'withdraw',
            asset: 'USDC',
            amount: '2.5',
            destination: owner,
            withdrawalKey: `withdraw:${USER.userId}:no-factor:1`,
          },
          ...approval,
        },
      });
    for (const none of [{}, { stepUpApprovalId: null }]) {
      const refused = await withdraw(none);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refused.json().intafacedCode).toBe('identity.step_up_required');
      expect(refused.json().prepared).toBeUndefined();
    }
    const allowed = await withdraw({ stepUpApprovalId: 'approval-1' });
    expect(allowed.statusCode, allowed.body).toBe(200);
  });

  // Catches: how near somebody is to liquidation held back until a slow disk has written the note of it for the support desk.
  it('says the margin of an account while the note of it is still being written, and notes what it said', async () => {
    const noted: unknown[] = [];
    await mount(door(), null, true, {
      keep: (account, read) => (noted.push([account.owner, read.value.equity]), new Promise(() => undefined)),
    });
    const answer = await app.inject({ url: `/api/v1/venue/account-summary?owner=${owner}` });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(noted).toEqual([[owner, parseAmount(answer.json().value.equity)]]);
  });

  // Catches: the beta's skipped confirmation letting an API key withdraw, which the confirmation used to stop as well.
  it('where no confirmation is asked, the person withdraws without one, and an API key or a sub-account still cannot', async () => {
    const beta = new UserVenueDoor({ ...doorDeps(), stepUp: createStepUpCheck({ service: 'svc-trade', approvals: null, skip: true }) });
    const withdraw = (who: object) =>
      beta.prepare(
        { ...USER, ...who },
        {
          owner,
          signer: { role: 'owner', address: owner },
          intent: {
            kind: 'withdraw',
            asset: withdrawalAssetOf({}, 'USDC'),
            amount: parseAmount('2.5'),
            destination: owner,
            withdrawalKey: `withdraw:${USER.userId}:beta:1`,
          },
        },
      );
    for (const notThePerson of [{ kid: 'k-1' }, { sub_account: 'sub-1' }])
      await expect(withdraw(notThePerson)).rejects.toMatchObject({ code: 'scope.interactive_only' });
    await expect(withdraw({})).resolves.toMatchObject({ prepared: expect.anything() });
  });

  // Catches: a venue that lists a withdrawal only once it has paid it (Hyperliquid, minutes later) made an accepted withdrawal vanish from the list until then.
  it('#15557: a withdrawal the venue accepted but does not list yet is listed pending with what was signed; once the venue lists it, its record replaces it', async () => {
    let silent = true;
    let copied = false;
    const deps = doorDeps();
    await mount(
      new UserVenueDoor({
        ...deps,
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          const heldBack = async (account: UserVenueAccount, nonce: string) => {
            const answer = { ...(await venue.withdrawal(account, nonce)), ...(copied ? { account: '2' } : {}) };
            return silent ? { ...answer, value: null } : answer;
          };
          return new Proxy(venue, {
            get: (target, prop) => {
              if (prop === 'withdrawal') return heldBack;
              const value: unknown = Reflect.get(target, prop);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
    );
    const me = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest withdrawals held back')));
    const mine = me.address.toLowerCase();
    const venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
    sim.deposit({ venueId, owner: mine, subAccount: null }, 'USDC', parseAmount('20'), 'chain:rest-withdrawals-held:1');
    const prepare = (n: number) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: {
          owner: mine,
          signer: { role: 'owner', address: mine },
          intent: {
            kind: 'withdraw',
            asset: 'USDC',
            amount: '12.49',
            destination: mine,
            withdrawalKey: `withdraw:${USER.userId}:held:${n}`,
          },
        },
      });
    const { actionKey, prepared } = (await prepare(1)).json();
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await me.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const sub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey, signature: { digest: prepared.digest, signature, signedBy: mine } },
    });
    expect(sub.json().outcome).toMatchObject({ definite: true, accepted: true });
    expect((await prepare(2)).statusCode).toBe(200);

    const held = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(held.statusCode, held.body).toBe(200);
    expect(held.json().value).toHaveLength(1);
    expect(held.json().value[0]).toMatchObject({
      nonce: prepared.nonce,
      asset: 'USDC',
      amount: '12.49',
      destination: mine,
      status: 'pending',
      fee: { known: false },
      networkFee: { known: false },
    });

    // Catches: a withdrawal of the account from before a copy, told on the copy as money that is still on its way.
    copied = true;
    const onTheCopy = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(onTheCopy.json()).toMatchObject({ account: '2', value: [] });
    copied = false;

    silent = false;
    sim.settleWithdrawals('done');
    const paid = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(paid.json().value).toHaveLength(1);
    expect(paid.json().value[0]).toMatchObject({ nonce: prepared.nonce, status: 'done' });
  });

  // Catches: a withdrawal whose answer was lost was left out of the list, so the person saw neither money nor a withdrawal.
  it('a withdrawal the venue never answered stays listed and says so, and has failed once the venue can no longer take it', async () => {
    let now = Date.now();
    const deps = doorDeps();
    await mount(
      new UserVenueDoor({
        ...deps,
        now: () => new Date(now),
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          return new Proxy(venue, {
            get: (target, prop) => {
              if (prop === 'submit') return async () => ({ definite: false, reason: 'timeout' });
              const value: unknown = Reflect.get(target, prop);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
    );
    const me = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest withdrawal unanswered')));
    const mine = me.address.toLowerCase();
    const intent = { kind: 'withdraw', asset: 'USDC', amount: '3', destination: mine, withdrawalKey: `withdraw:${USER.userId}:lost:1` };
    const { actionKey, prepared } = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: { owner: mine, signer: { role: 'owner', address: mine }, intent },
      })
    ).json();
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await me.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey, signature: { digest: prepared.digest, signature, signedBy: mine } },
    });

    const listed = async () => (await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` })).json().value;
    expect(await listed()).toMatchObject([{ nonce: prepared.nonce, amount: '3', status: 'pending', unanswered: true, arrivalSeconds: 60 }]);
    now += 4 * 24 * 60 * 60 * 1000;
    expect(await listed()).toMatchObject([{ nonce: prepared.nonce, amount: '3', status: 'failed' }]);
  });

  it("J-derivatives-05 #6: a sub-account is read only when the venue lists it under the owner's main account; a sibling's id is refused", async () => {
    await mount(door());
    const post = async <T>(path: string, body: unknown): Promise<T> => {
      const res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as T;
    };
    const venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
    const other = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest sibling')));
    const otherMain = { venueId, owner: other.address.toLowerCase(), subAccount: null };
    const opened = await post<{ typedData: TestVenueTypedData; digest: string }>('/prepare', {
      account: otherMain,
      signer: { role: 'owner', address: otherMain.owner },
      intent: { kind: 'create_sub_account', name: 'TEST sibling', subAccountKey: 'test:rest-sibling:1' },
    });
    const t = opened.typedData;
    const sig = await other.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await post('/submit', { prepared: opened, signature: { digest: opened.digest, signature: sig, signedBy: otherMain.owner } });
    const sibling = (await post<{ value: { subAccount: string }[] }>('/sub-accounts', { account: otherMain })).value[0]!.subAccount;
    for (const path of ['positions', 'balances', 'orders/open', 'orders/over-time']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/${path}?owner=${owner}&subAccount=${sibling}` });
      expect(res.statusCode, path).toBe(403);
      expect(res.json().intafacedCode).toBe('trade.venue_sub_account_not_own');
    }
    const mine = (await app.inject({ method: 'GET', url: `/api/v1/venue/sub-accounts?owner=${owner}` })).json().value as {
      subAccount: string;
    }[];
    if (mine.length > 0) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/positions?owner=${owner}&subAccount=${mine[0]!.subAccount}` });
      expect(res.statusCode).toBe(200);
    }
  });

  // Catches: the route refusing the asset Hyperliquid names (`USDC-PERP`), which left the withdraw sheet with both fees "Not known"; the sim names plain `USDC`, so no other test sends a dashed asset.
  it('withdrawal-terms answers for an asset the venue names with a dash, as Hyperliquid names its perpetual USDC', async () => {
    await mount(door());
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawal-terms?owner=${owner}&asset=USDC-PERP` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().value.asset).toBe('USDC-PERP');
  });

  // Catches: unread `figures` payload re-added to default balance/position reads (4x-5.5x JSON bloat on every 2s poll); Zod strips unknown keys so types, schemas and existing tests miss it.
  it('omits unread figures on balances and positions by default and includes them only when includeFigures=true', async () => {
    const me = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest figures opt-in')));
    const maker = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest figures maker')));
    const mine = me.address.toLowerCase();
    const makerAddr = maker.address.toLowerCase();
    const account = { venueId: sim.venue.id, owner: mine, subAccount: null };
    const makerAccount = { venueId: sim.venue.id, owner: makerAddr, subAccount: null };
    sim.deposit(account, 'USDC', parseAmount('1000'), 'chain:rest-figures-opt-in:1');
    sim.deposit(makerAccount, 'USDC', parseAmount('1000'), 'chain:rest-figures-opt-in:maker');
    const post = async <T>(path: string, body: unknown): Promise<T> => {
      const res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status, await res.clone().text()).toBe(200);
      return (await res.json()) as T;
    };
    const act = async (signerKey: typeof me, acct: typeof account, intent: Record<string, unknown>) => {
      const prepared = await post<{ typedData: TestVenueTypedData; digest: string }>('/prepare', {
        account: acct,
        signer: { role: 'owner', address: acct.owner },
        intent,
      });
      const t = prepared.typedData;
      const sig = await signerKey.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      const submitted = await post<{ definite: boolean; accepted?: boolean }>('/submit', {
        prepared,
        signature: { digest: prepared.digest, signature: sig, signedBy: acct.owner },
      });
      expect(submitted).toMatchObject({ definite: true, accepted: true });
    };
    await act(maker, makerAccount, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    await act(maker, makerAccount, {
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'sell',
      type: 'limit',
      amount: '0.01',
      price: '60000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${makerAddr}:btc-perp:figures-maker`,
      builderFee: null,
    });
    await act(me, account, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    await act(me, account, {
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'limit',
      amount: '0.01',
      price: '60000',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${mine}:btc-perp:figures-opt-in`,
      builderFee: null,
    });

    await mount(door());

    const balDefault = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${mine}` });
    expect(balDefault.statusCode, balDefault.body).toBe(200);
    expect(balDefault.json()).not.toHaveProperty('figures');
    const usdc = balDefault.json().value.find((b: { asset: string }) => b.asset === 'USDC');
    expect(usdc).toBeDefined();

    const balFalse = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${mine}&includeFigures=false` });
    expect(balFalse.statusCode, balFalse.body).toBe(200);
    expect(balFalse.json()).not.toHaveProperty('figures');

    const balWith = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${mine}&includeFigures=true` });
    expect(balWith.statusCode, balWith.body).toBe(200);
    const usdcFig = balWith.json().figures.find((f: { asset: string }) => f.asset === 'USDC');
    expect(usdcFig).toMatchObject({
      asset: 'USDC',
      free: { state: 'known', amount: usdc.free, reason: null },
      locked: { state: 'known', amount: usdc.locked, reason: null },
      total: { state: 'known', amount: usdc.total, reason: null },
    });

    const posDefault = await app.inject({ method: 'GET', url: `/api/v1/venue/positions?owner=${mine}` });
    expect(posDefault.statusCode, posDefault.body).toBe(200);
    expect(posDefault.json()).not.toHaveProperty('figures');
    const btc = posDefault.json().value.find((row: { symbol: string }) => row.symbol === 'BTC-PERP');
    expect(btc).toMatchObject({ symbol: 'BTC-PERP', side: 'long', size: '0.01' });

    const posWith = await app.inject({ method: 'GET', url: `/api/v1/venue/positions?owner=${mine}&includeFigures=true` });
    expect(posWith.statusCode, posWith.body).toBe(200);
    const btcFig = posWith.json().figures.find((f: { symbol: string }) => f.symbol === 'BTC-PERP');
    expect(btcFig).toMatchObject({
      symbol: 'BTC-PERP',
      side: 'long',
      size: { state: 'known', amount: btc.size, reason: null },
      entryPrice: { state: 'known', amount: btc.entryPrice, reason: null },
      markPrice: { state: 'known', amount: btc.markPrice, reason: null },
      unrealisedPnl: { state: 'known', amount: btc.unrealisedPnl, reason: null },
      margin: { state: 'known', amount: btc.margin, reason: null },
    });
  });
});

describe('/api/v1/venue/demo (J-cex-spot-15 #8)', () => {
  it('with no TEST venue there is no demo: trade.demo_unavailable, and a live venue is never named it', async () => {
    const live = new UserVenueDoor({
      ...doorDeps(),
      connect: async () => {
        const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(v) as typeof v, { venue: { ...v.venue, proofLevel: 'live' as const } });
      },
    });
    await mount(live);
    const res = await app.inject({ method: 'GET', url: TRADE_VENUE_DEMO.path });
    expect(res.statusCode).toBe(503);
    expect(res.json().intafacedCode).toBe('trade.demo_unavailable');
    expect(Object.keys(TRADE_VENUE_DEMO.refusals)).toContain(res.json().intafacedCode);
  });
});

describe('/api/v1/venue/* requestDeadline (J-cex-spot-04 #7)', () => {
  it('refuses an expired requestDeadline on preview, prepare and submit before any venue lock, admits a future one, and waives replays', async () => {
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(account, 'USDC', parseAmount('500'), 'chain:rest-deadline:1');
    await mount(door());
    const past = new Date(TEST_NOW_MS - 60_000).toISOString();
    const future = new Date(TEST_NOW_MS + 60_000).toISOString();
    const baseIntent = (tag: string) => ({
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: '0.001',
      price: '59000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:btc-usdc:deadline-${tag}`,
      builderFee: null,
    });
    const openBefore = (await sim.openOrders(account)).value.length;
    const lockedBefore = (await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.locked ?? 0n;

    const expPreview = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/preview',
      payload: { owner, intent: baseIntent('prev'), requestDeadline: past },
    });
    expect(expPreview.statusCode, expPreview.body).toBe(400);
    expect(expPreview.json().intafacedCode).toBe('trade.request_expired');

    const expPrepare = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: baseIntent('prep'), requestDeadline: past },
    });
    expect(expPrepare.statusCode, expPrepare.body).toBe(400);
    expect(expPrepare.json().intafacedCode).toBe('trade.request_expired');

    const badDeadline = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: baseIntent('bad'), requestDeadline: 'yesterday' },
    });
    expect(badDeadline.statusCode, badDeadline.body).toBe(400);
    expect(badDeadline.json().intafacedCode).toBe('trade.venue_request_invalid');

    const prepForSub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: baseIntent('sub'), requestDeadline: future },
    });
    expect(prepForSub.statusCode, prepForSub.body).toBe(200);
    const pSub = prepForSub.json();
    const sigSub = await key.signTypedData(pSub.prepared.typedData);
    const expSub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: {
        actionKey: pSub.actionKey,
        signature: { digest: pSub.prepared.digest, signature: sigSub, signedBy: owner },
        requestDeadline: past,
      },
    });
    expect(expSub.statusCode, expSub.body).toBe(400);
    expect(expSub.json().intafacedCode).toBe('trade.request_expired');
    expect((await sim.openOrders(account)).value.length).toBe(openBefore);
    expect((await sim.balances(account)).value.find((b) => b.asset === 'USDC')?.locked ?? 0n).toBe(lockedBefore);

    const okSub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: {
        actionKey: pSub.actionKey,
        signature: { digest: pSub.prepared.digest, signature: sigSub, signedBy: owner },
        requestDeadline: future,
      },
    });
    expect(okSub.statusCode, okSub.body).toBe(200);
    expect(okSub.json().outcome).toMatchObject({ definite: true, accepted: true });
    expect((await sim.openOrders(account)).value.length).toBe(openBefore + 1);

    const replayPrep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: baseIntent('sub'), requestDeadline: past },
    });
    expect(replayPrep.statusCode, replayPrep.body).toBe(200);
    expect(replayPrep.json().reused).toBe(true);

    const replaySub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: {
        actionKey: pSub.actionKey,
        signature: { digest: pSub.prepared.digest, signature: sigSub, signedBy: owner },
        requestDeadline: past,
      },
    });
    expect(replaySub.statusCode, replaySub.body).toBe(200);
    expect(replaySub.json().replayed).toBe(true);
  });
});

describe('/api/v1/venue/submit refused before anything is sent (#13001)', () => {
  const fault = { fillsDown: false, sendNoAnswer: false, refuses: false };
  afterEach(() => {
    fault.fillsDown = false;
    fault.sendNoAnswer = false;
    fault.refuses = false;
  });
  async function switchable(): Promise<UserVenue> {
    const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
    return Object.assign(Object.create(v) as typeof v, {
      fills: (...args: Parameters<typeof v.fills>) =>
        fault.fillsDown ? Promise.reject(new Error('TEST: the fills read failed')) : v.fills(...args),
      submit: (...args: Parameters<typeof v.submit>) =>
        fault.sendNoAnswer
          ? Promise.reject(new VenueRefusalError({ venueId: v.venue.id, code: 'venue_down', detail: 'TEST: no answer to the send' }))
          : fault.refuses
            ? Promise.resolve({
                definite: true as const,
                accepted: false as const,
                refusal: { venueId: v.venue.id, code: 'venue_rejected' as const, detail: 'TEST: refused' },
                asOf: new Date(TEST_NOW_MS),
              })
            : v.submit(...args),
    });
  }
  async function blockingDoor() {
    const limits = new InMemoryDailyLossLimitStore();
    const at = new Date(TEST_NOW_MS);
    await limits.update({ userId: USER.userId, venueId: sim.venue.id, owner }, () => ({
      userId: USER.userId,
      venueId: sim.venue.id,
      owner,
      asset: 'USDC',
      active: { mode: 'blocking', limit: parseAmount('1000') },
      pending: null,
      createdAt: at,
      updatedAt: at,
    }));
    return new UserVenueDoor({
      ...doorDeps(),
      connect: switchable,
      dailyLoss: new DailyLossGuard({ store: limits, now: () => new Date(TEST_NOW_MS) }),
    });
  }
  const account = () => ({ venueId: sim.venue.id, owner, subAccount: null });
  async function prepareBid(tag: string) {
    const intent = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: '0.001',
      price: '59000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${owner}:btc-usdc:not-sent-${tag}`,
      builderFee: null,
    };
    const prep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent },
    });
    expect(prep.statusCode, prep.body).toBe(200);
    const p = prep.json();
    const signature = await key.signTypedData(p.prepared.typedData as TestVenueTypedData as Parameters<typeof key.signTypedData>[0]);
    return {
      actionKey: p.actionKey as string,
      cloid: p.prepared.venueClientOrderId as string,
      signature: { digest: p.prepared.digest, signature, signedBy: owner },
    };
  }

  it("the limit's fills unreadable at submit: a 503 that says nothing was sent, and the same signature goes through once they read", async () => {
    sim.deposit(account(), 'USDC', parseAmount('500'), 'chain:rest-not-sent:1');
    await mount(await blockingDoor());
    const bid = await prepareBid('fills');
    fault.fillsDown = true;
    const refused = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload: bid });
    expect(refused.statusCode, refused.body).toBe(503);
    expect(refused.json()).toMatchObject({ intafacedCode: 'trade.daily_loss_unreadable', sent: false });
    expect(refused.json().message).toContain('daily loss limit of 1000 USDC');
    expect((await sim.orderByClientId(account(), bid.cloid)).value).toBeNull();
    fault.fillsDown = false;
    const again = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload: bid });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json().outcome).toMatchObject({ definite: true, accepted: true });
    expect((await sim.orderByClientId(account(), bid.cloid)).value).not.toBeNull();
  });

  it('one venue connect failing for two waiting submits marks only the never-sent one: the signed one may have been sent', async () => {
    sim.deposit(account(), 'USDC', parseAmount('500'), 'chain:rest-not-sent:3');
    const store = new InMemoryPreparedActionStore();
    const sending = new UserVenueDoor({ ...doorDeps(), store, connect: switchable });
    const prepare = (tag: string) =>
      sending.prepare(USER, {
        owner,
        signer: { role: 'owner', address: owner },
        intent: {
          kind: 'place_order',
          symbol: 'BTC-USDC',
          side: 'buy',
          type: 'limit',
          amount: parseAmount('0.001'),
          price: parseAmount('59000'),
          timeInForce: 'GTC',
          reduceOnly: false,
          clientOrderKey: `order:${owner}:btc-usdc:shared-${tag}`,
          builderFee: null,
        },
      });
    const signOf = async (p: Awaited<ReturnType<typeof prepare>>) => ({
      digest: p.prepared.digest,
      signature: await key.signTypedData(p.prepared.typedData as TestVenueTypedData as Parameters<typeof key.signTypedData>[0]),
      signedBy: owner,
    });
    const b = await prepare('signed');
    const bSignature = await signOf(b);
    fault.sendNoAnswer = true;
    await expect(sending.submit(USER, b.actionKey, bSignature)).rejects.toThrow(VenueRefusalError);
    fault.sendNoAnswer = false;
    const a = await prepare('unsigned');
    const aSignature = await signOf(a);
    const connecting = Promise.reject(new UserVenueDoorError('TEST: the venue connect failed', 'trade.public_agent_key_seed', 500));
    connecting.catch(() => undefined);
    await mount(new UserVenueDoor({ ...doorDeps(), store, connect: () => connecting }));
    const both = Promise.all([
      app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload: { actionKey: a.actionKey, signature: aSignature } }),
      app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload: { actionKey: b.actionKey, signature: bSignature } }),
    ]);
    const [never, maybe] = await both;
    expect(never.statusCode, never.body).toBe(500);
    expect(never.json()).toMatchObject({ intafacedCode: 'trade.public_agent_key_seed', sent: false });
    expect(maybe.statusCode, maybe.body).toBe(500);
    expect(maybe.json().intafacedCode).toBe('trade.public_agent_key_seed');
    expect(maybe.json()).not.toHaveProperty('sent');
  });

  // Catches: a program whose order was refused once and then never goes out again: the new signature is held against the old try.
  it('an order sent again after a refusal under the same Idempotency-Key goes out with its own signature, once', async () => {
    sim.deposit(account(), 'USDC', parseAmount('500'), 'chain:rest-again:1');
    await mount(new UserVenueDoor({ ...doorDeps(), connect: switchable }));
    const headers = { 'idempotency-key': 'order:TEST:again' };
    const send = async (more: object = {}) => {
      const intent = {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side: 'buy',
        type: 'limit',
        amount: '0.001',
        price: '59000',
        timeInForce: 'GTC',
        reduceOnly: false,
        builderFee: null,
      };
      const payload = { owner, signer: { role: 'owner', address: owner }, intent, ...more };
      const prep = await app.inject({ method: 'POST', url: '/api/v1/venue/prepare', headers, payload });
      expect(prep.statusCode, prep.body).toBe(200);
      const { digest, typedData, venueClientOrderId } = prep.json().prepared;
      const signature = { digest, signature: await key.signTypedData(typedData), signedBy: owner };
      const sent = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', headers, payload: { signature } });
      return { sent, cloid: venueClientOrderId as string };
    };
    fault.refuses = true;
    expect((await send()).sent.json().outcome).toMatchObject({ definite: true, accepted: false });
    fault.refuses = false;
    const { sent, cloid } = await send({ retryRefused: true });
    expect(sent.statusCode, sent.body).toBe(200);
    expect(sent.json().outcome).toMatchObject({ definite: true, accepted: true });
    expect((await sim.openOrders(account())).value.filter((o) => o.venueClientOrderId === cloid)).toHaveLength(1);
  });

  it('a send the venue gave no answer to stays a 503 with no such word: it may have been sent', async () => {
    sim.deposit(account(), 'USDC', parseAmount('500'), 'chain:rest-not-sent:2');
    await mount(await blockingDoor());
    const bid = await prepareBid('no-answer');
    fault.sendNoAnswer = true;
    const unknown = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload: bid });
    expect(unknown.statusCode, unknown.body).toBe(503);
    expect(unknown.json().intafacedCode).toBe('trade.venue.venue_down');
    expect(unknown.json()).not.toHaveProperty('sent');
  });
});

describe('/api/v1/venue/withdrawals done-only cache', () => {
  it('caches only done withdrawals, never caches pending/null/failed/errors, and handles copied accounts safely', async () => {
    let mode: 'null' | 'live' | 'error' = 'null';
    const calls = new Map<string, number>();
    const deps = doorDeps();
    await mount(
      new UserVenueDoor({
        ...deps,
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          const withdrawal = async (account: UserVenueAccount, nonce: string) => {
            calls.set(nonce, (calls.get(nonce) ?? 0) + 1);
            if (mode === 'error') {
              throw new VenueRefusalError({ venueId: venue.venue.id, code: 'venue_down', detail: 'TEST: transient withdrawal error' });
            }
            const answer = await venue.withdrawal(account, nonce);
            return mode === 'null' ? { ...answer, value: null } : answer;
          };
          return new Proxy(venue, {
            get: (target, prop) => {
              if (prop === 'withdrawal') return withdrawal;
              const value: unknown = Reflect.get(target, prop);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
    );

    const me = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest withdrawals cache')));
    const mine = me.address.toLowerCase();
    const venueId = sim.venue.id;
    sim.deposit({ venueId, owner: mine, subAccount: null }, 'USDC', parseAmount('100'), 'chain:rest-withdrawals-cache:1');

    const submitWithdrawal = async (tag: string, amount: string) => {
      const prep = await app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: {
          owner: mine,
          signer: { role: 'owner', address: mine },
          intent: {
            kind: 'withdraw',
            asset: 'USDC',
            amount,
            destination: mine,
            withdrawalKey: `withdraw:${USER.userId}:cache:${tag}`,
          },
        },
      });
      expect(prep.statusCode, prep.body).toBe(200);
      const { actionKey, prepared } = prep.json();
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await me.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      const sub = await app.inject({
        method: 'POST',
        url: '/api/v1/venue/submit',
        payload: { actionKey, signature: { digest: prepared.digest, signature, signedBy: mine } },
      });
      expect(sub.statusCode, sub.body).toBe(200);
      expect(sub.json().outcome).toMatchObject({ definite: true, accepted: true });
      return String(prepared.nonce);
    };

    const nonceDone = await submitWithdrawal('w1', '10');

    // Never caches null
    const pollNull1 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    const pollNull2 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollNull1.statusCode).toBe(200);
    expect(pollNull2.statusCode).toBe(200);
    expect(calls.get(nonceDone)).toBe(2);

    // Never caches pending
    mode = 'live';
    const pollPending1 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    const pollPending2 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollPending1.json().value).toMatchObject([{ nonce: nonceDone, status: 'pending' }]);
    expect(pollPending2.json().value).toMatchObject([{ nonce: nonceDone, status: 'pending' }]);
    expect(calls.get(nonceDone)).toBe(4);

    // Never caches errors
    mode = 'error';
    const pollErr = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollErr.statusCode).toBe(503);
    expect(calls.get(nonceDone)).toBe(5);

    // Settle w1 to done: read once from venue, then served from cache on subsequent polls.
    mode = 'live';
    sim.settleWithdrawals('done');
    const pollDone1 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollDone1.statusCode).toBe(200);
    expect(pollDone1.json().value).toMatchObject([{ nonce: nonceDone, status: 'done' }]);
    expect(calls.get(nonceDone)).toBe(6);

    const pollDone2 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollDone2.statusCode).toBe(200);
    expect(pollDone2.json().value).toMatchObject([{ nonce: nonceDone, status: 'done' }]);
    expect(calls.get(nonceDone)).toBe(6);

    // A failed withdrawal is NOT cached (done-only), while w1 stays cached.
    const nonceFailed = await submitWithdrawal('w2', '5');
    sim.settleWithdrawals('failed');
    const pollMixed1 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    const pollMixed2 = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(pollMixed1.statusCode).toBe(200);
    expect(pollMixed2.statusCode).toBe(200);
    expect(calls.get(nonceDone)).toBe(6);
    expect(calls.get(nonceFailed)).toBe(2);

    // Copied / swappable accounts (read.account present) never leak done withdrawals across account swaps.
    let stand = '1';
    let swappedNull = false;
    await app.close();
    await mount(
      new UserVenueDoor({
        ...doorDeps(),
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          const withdrawal = async (account: UserVenueAccount, nonce: string) => {
            const answer = await venue.withdrawal(account, nonce);
            return { ...answer, account: stand, ...(swappedNull ? { value: null } : {}) };
          };
          return new Proxy(venue, {
            get: (target, prop) => {
              if (prop === 'withdrawal') return withdrawal;
              const value: unknown = Reflect.get(target, prop);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
    );
    const swapNonce = await submitWithdrawal('w-swap', '4');
    sim.settleWithdrawals('done');
    const beforeSwap = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(beforeSwap.statusCode).toBe(200);
    expect(beforeSwap.json()).toMatchObject({ account: '1', value: [{ nonce: swapNonce, status: 'done' }] });

    stand = '2';
    swappedNull = true;
    const afterSwap = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(afterSwap.statusCode).toBe(200);
    expect(afterSwap.json()).toMatchObject({ account: '2', value: [] });
  });
});
