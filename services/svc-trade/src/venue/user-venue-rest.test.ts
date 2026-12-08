import http from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import { StepUpCheckError } from '@intafaced/contracts';
import { startTestVenueServer, type TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { VenueRefusalError, venueClientOrderId, type UserVenue } from '@intafaced/venue-contracts';
import { HttpUserVenue } from './http-user-venue.js';
import { listedTestStore } from './venue-listing-store.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError, type BuilderFeeValue } from './user-venue-door.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { InMemoryDailyLossLimitStore } from './daily-loss-limit-store.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { UserVenueRouter } from './venue-router.js';
import { TRADE_VENUE_DEMO } from '@intafaced/contracts/trade-venue-demo-procedures';
import { asOf, venueAccountHistorySchema } from '@intafaced/contracts/trade-venue-door';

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

async function mount(door: UserVenueDoor | null, slippageCapBps: number | null = null, verified = true) {
  app = Fastify();
  // One door behind the router, as a deployment with one venue has it.
  const router = door ? new UserVenueRouter({ doors: [door], store: new InMemoryPreparedActionStore(), now: () => new Date() }) : null;
  attachUserVenueRoutes(app, router, {
    requirePrincipal: () => USER,
    // Unverified: the trade jurisdiction refuses as private-rest's does (denied.kyc_required, 403).
    requireTradeJurisdiction: (_req, reply) => {
      if (verified) return true;
      void reply.code(403).send({ code: 'PermissionDenied', message: 'TEST not verified', intafacedCode: 'denied.kyc_required' });
      return false;
    },
    slippageCapBps,
    spreadLimitBps: slippageCapBps === null ? null : 100,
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
      async require() {
        if (withdrawStepUp === 'required') throw new StepUpCheckError('confirm first', 'identity.step_up_required');
        return { stepUpEventId: 'x', consumedAt: null, replayed: false };
      },
    },
    builder,
    slippageCapBps,
    // A labelled TEST spread limit, wide of the TEST simulator's ladder.
    spreadLimitBps: 100,
    // A labelled TEST close tolerance: 10%, so a reduce-only close is priced.
    closeSlippageBps: 1000,
    now: () => new Date(),
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-USDC', 'BTC-PERP', 'XAU-PERP', 'XSTK-PERP', 'XSTD-PERP'])),
  };
}

describe('/api/v1/venue/*', () => {
  it('puts a person on the desk only for a call every check admitted: a refused scope or jurisdiction does not', async () => {
    const touched: string[] = [];
    const mountAs = async (principal: Principal, verified: boolean) => {
      app = Fastify();
      attachUserVenueRoutes(app, null, {
        requirePrincipal: () => principal,
        requireTradeJurisdiction: (_req, reply) => {
          if (verified) return true;
          void reply.code(403).send({ code: 'PermissionDenied', message: 'TEST not verified', intafacedCode: 'denied.kyc_required' });
          return false;
        },
        deskUsers: { touch: (userId) => touched.push(userId) },
      });
      await app.ready();
    };
    // No trade:read scope: refused before the desk.
    await mountAs({ ...USER, scopes: [] } as Principal, true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/markets' })).statusCode).toBe(403);
    await app.close();
    // Refused by the trade jurisdiction: not on the desk either.
    await mountAs(USER, false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/markets' })).json().intafacedCode).toBe('denied.kyc_required');
    expect(touched).toEqual([]);
    await app.close();
    // Admitted (the door off answers after admission): on the desk.
    await mountAs(USER, true);
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/markets' })).json().intafacedCode).toBe('trade.user_venue_off');
    expect(touched).toEqual([USER.userId]);
  });

  it('unverified: every route but status refuses with the trade jurisdiction, market data included', async () => {
    await mount(door(), 50, false);
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).statusCode).toBe(200);
    for (const path of [
      '/api/v1/venue/markets',
      '/api/v1/venue/best-prices?symbol=BTC-USDC',
      '/api/v1/venue/book?symbol=BTC-USDC',
      '/api/v1/venue/trades?symbol=BTC-USDC',
      '/api/v1/venue/candles?symbol=BTC-USDC&interval=1m',
    ]) {
      const res = await app.inject({ method: 'GET', url: path });
      expect(res.statusCode).toBe(403);
      expect(res.json().intafacedCode).toBe('denied.kyc_required');
    }
    const balances = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${owner}` });
    expect(balances.statusCode).toBe(403);
    expect(balances.json().intafacedCode).toBe('denied.kyc_required');
    const preview = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/preview',
      payload: { owner, intent: { kind: 'place_order', symbol: 'BTC-USDC', side: 'buy', type: 'limit', size: '0.001', price: '1000' } },
    });
    expect(preview.statusCode).toBe(403);
    expect(preview.json().intafacedCode).toBe('denied.kyc_required');
  });

  it('off: status is { enabled: false } and every other route refuses trade.user_venue_off', async () => {
    await mount(null);
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).json()).toEqual({ enabled: false });
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${owner}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().intafacedCode).toBe('trade.user_venue_off');
  });

  it('on: status names the TEST venue and its chain id; prepare → sign → submit → read with decimal strings', async () => {
    await mount(door());
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).json()).toMatchObject({
      enabled: true,
      available: true,
      test: true,
      label: 'TEST',
      chainId: 84532,
      builder: null,
      // The in-process simulator names no chain it pays a withdrawal on.
      withdrawalChainId: null,
    });
    const intent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    const prep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent, actionKey: `leverage:${USER.userId}:1` },
    });
    expect(prep.statusCode).toBe(200);
    const prepared = prep.json().prepared;
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const sub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey: `leverage:${USER.userId}:1`, signature: { digest: prepared.digest, signature, signedBy: owner } },
    });
    expect(sub.json().outcome).toMatchObject({ definite: true, accepted: true });
    const lev = await app.inject({ method: 'GET', url: `/api/v1/venue/leverage?owner=${owner}&symbol=BTC-PERP` });
    expect(lev.json().value).toEqual({ symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
  });

  it('J-wallet-08 #2 (#13167): withdrawals lists each one the person signed, as the venue reports it; one prepared and never signed is not listed', async () => {
    await mount(door());
    const me = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest withdrawals')));
    const mine = me.address.toLowerCase();
    const venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
    sim.deposit({ venueId, owner: mine, subAccount: null }, 'USDC', parseAmount('10'), 'chain:rest-withdrawals:1');
    const empty = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(empty.statusCode).toBe(200);
    expect(empty.json().value).toEqual([]);

    const prepare = (n: number) =>
      app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: {
          owner: mine,
          signer: { role: 'owner', address: mine },
          intent: { kind: 'withdraw', asset: 'USDC', amount: '2.5', destination: mine, withdrawalKey: `withdraw:${USER.userId}:list:${n}` },
        },
      });
    const prep = await prepare(1);
    expect(prep.statusCode).toBe(200);
    const { actionKey, prepared } = prep.json();
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await me.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const sub = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey, signature: { digest: prepared.digest, signature, signedBy: mine } },
    });
    expect(sub.json().outcome).toMatchObject({ definite: true, accepted: true });
    // A second one prepared and never signed: nothing reached the venue, so nothing is listed for it.
    expect((await prepare(2)).statusCode).toBe(200);

    const list = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${mine}` });
    expect(list.statusCode).toBe(200);
    const one = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals/${prepared.nonce}?owner=${mine}` });
    expect(list.json().venueId).toBe(venueId);
    expect(list.json().value).toHaveLength(1);
    // The venue's own record, word for word, with when the person asked for it.
    const { askedAt, ...record } = list.json().value[0];
    expect(record).toEqual(one.json().value);
    expect(record).toMatchObject({ nonce: prepared.nonce, asset: 'USDC', amount: '2.5', destination: mine });
    expect(Number.isNaN(Date.parse(askedAt))).toBe(false);
    // Another wallet's account lists none of them.
    const other = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawals?owner=${owner}` });
    expect(other.json().value.map((w: { nonce: string }) => w.nonce)).not.toContain(prepared.nonce);
  });

  it("J-agents-08 #2: sub-accounts lists the owner's own sub-accounts as the venue records them, read on the main account only", async () => {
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
    const main = { venueId, owner, subAccount: null };
    const before = await app.inject({ method: 'GET', url: `/api/v1/venue/sub-accounts?owner=${owner}` });
    expect(before.statusCode).toBe(200);
    const listedBefore = before.json().value as { subAccount: string; name: string }[];
    // The owner's own wallet opens one on the venue directly.
    const name = `TEST rest sub ${listedBefore.length + 1}`;
    const intent = { kind: 'create_sub_account', name, subAccountKey: `test:rest-sub:${listedBefore.length + 1}` };
    const prepared = await post<{ typedData: TestVenueTypedData; digest: string }>('/prepare', {
      account: main,
      signer: { role: 'owner', address: owner },
      intent,
    });
    const t = prepared.typedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await post('/submit', { prepared, signature: { digest: prepared.digest, signature, signedBy: owner } });
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/sub-accounts?owner=${owner}` });
    expect(res.statusCode).toBe(200);
    const venueOwn = (await post<{ value: { subAccount: string; name: string }[] }>('/sub-accounts', { account: main })).value;
    expect(res.json().value).toEqual(venueOwn);
    expect(res.json().value.map((s: { name: string }) => s.name)).toContain(name);
    expect(res.json().value).toHaveLength(listedBefore.length + 1);
    // Asked on a sub-account: refused, never answered with another list.
    const sub = (res.json().value as { subAccount: string }[])[0]!.subAccount;
    const onSub = await app.inject({ method: 'GET', url: `/api/v1/venue/sub-accounts?owner=${owner}&subAccount=${sub}` });
    expect(onSub.statusCode).toBe(400);
    expect(onSub.json().intafacedCode).toBe('trade.venue_request_invalid');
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
    // Another TEST wallet opens a sub-account of its own on the venue directly: the sibling.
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
    for (const path of ['positions', 'balances', 'orders/open']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/${path}?owner=${owner}&subAccount=${sibling}` });
      expect(res.statusCode, path).toBe(403);
      expect(res.json().intafacedCode).toBe('trade.venue_sub_account_not_own');
    }
    // The owner's own sub-account is read.
    const mine = (await app.inject({ method: 'GET', url: `/api/v1/venue/sub-accounts?owner=${owner}` })).json().value as {
      subAccount: string;
    }[];
    if (mine.length > 0) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/positions?owner=${owner}&subAccount=${mine[0]!.subAccount}` });
      expect(res.statusCode).toBe(200);
    }
  });

  it("J-derivatives-05 #3 #4: status names each venue's position modes; leverage-change states the margin difference by the venue's rule", async () => {
    await mount(door());
    const status = (await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).json();
    expect(status.venues).toEqual([expect.objectContaining({ positionModes: ['one_way'], marginAsset: 'USDC' })]);
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/leverage-change?owner=${owner}&symbol=BTC-PERP&leverageBps=50000&marginMode=isolated`,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().value).toMatchObject({
      symbol: 'BTC-PERP',
      leverageBps: 50_000,
      marginMode: 'isolated',
      maxLeverageBps: expect.any(Number),
    });
    for (const k of ['positionSize', 'marginNow', 'marginAfter', 'difference']) expect(typeof res.json().value[k]).toBe('string');
    const above = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/leverage-change?owner=${owner}&symbol=BTC-PERP&leverageBps=99990000&marginMode=isolated`,
    });
    expect(above.statusCode).toBe(422);
    const bad = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/leverage-change?owner=${owner}&symbol=BTC-PERP&leverageBps=5x&marginMode=isolated`,
    });
    expect(bad.statusCode).toBe(400);
  });

  it("J-derivatives-06 #1 #3: account-summary and isolated-margin answer the venue's own figures; no position refuses in words", async () => {
    await mount(door());
    const summary = await app.inject({ method: 'GET', url: `/api/v1/venue/account-summary?owner=${owner}` });
    expect(summary.statusCode).toBe(200);
    expect(summary.json().value).toMatchObject({ asset: expect.any(String), marginRatio: expect.any(Object) });
    for (const k of ['equity', 'free', 'usedMargin', 'maintenanceMargin']) expect(typeof summary.json().value[k]).toBe('string');
    const none = await app.inject({ method: 'GET', url: `/api/v1/venue/isolated-margin?owner=${owner}&symbol=BTC-PERP` });
    expect(none.statusCode).toBe(422);
    expect(JSON.stringify(none.json())).toContain('no position is open on BTC-PERP');
    expect((await app.inject({ method: 'GET', url: `/api/v1/venue/isolated-margin?owner=${owner}` })).statusCode).toBe(400);
  });

  it("#11991: account-history answers the venue's value and P&L series for a range; a bad range, a sibling's sub-account and a venue with none refuse", async () => {
    await mount(door());
    for (const range of ['day', 'week', 'month', 'all'] as const) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/account-history?owner=${owner}&range=${range}` });
      expect(res.statusCode, res.body).toBe(200);
      const read = asOf(venueAccountHistorySchema).parse(res.json());
      expect(read.value.range).toBe(range);
      // The TEST venue's own series, each published: the value now is the account summary's equity.
      expect(read.value.accountValue.known && read.value.pnl.known).toBe(true);
    }
    const summary = (await app.inject({ method: 'GET', url: `/api/v1/venue/account-summary?owner=${owner}` })).json().value;
    const all = asOf(venueAccountHistorySchema).parse(
      (await app.inject({ method: 'GET', url: `/api/v1/venue/account-history?owner=${owner}&range=all` })).json(),
    );
    expect(all.value.accountValue.known && all.value.accountValue.value.at(-1)!.value).toBe(summary.equity);

    for (const bad of ['', '&range=year', '&range=DAY']) {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/account-history?owner=${owner}${bad}` });
      expect(res.statusCode, bad).toBe(400);
    }

    // A sub-account the venue does not list under this owner's main account: refused, never read.
    const stranger = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest history stranger')));
    const notOwn = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/account-history?owner=${owner}&range=day&subAccount=${stranger.address.toLowerCase()}`,
    });
    expect(notOwn.statusCode).toBe(403);
    expect(notOwn.json().intafacedCode).toBe('trade.venue_sub_account_not_own');

    // A venue that publishes no history: not_offered, never an empty or zero series.
    await app.close();
    await mount(
      new UserVenueDoor({
        ...doorDeps(),
        connect: async () => {
          const venue = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
          return new Proxy(venue, {
            get: (target, prop) => {
              if (prop === 'accountHistory') return undefined;
              const value: unknown = Reflect.get(target, prop, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        },
      }),
    );
    const none = await app.inject({ method: 'GET', url: `/api/v1/venue/account-history?owner=${owner}&range=day` });
    expect(none.statusCode).toBe(422);
    expect(none.json().intafacedCode).toBe('trade.venue.not_offered');
  });

  it("best-prices answers the venue's best bid and ask as decimal strings, and refuses without a symbol", async () => {
    await mount(door());
    const res = await app.inject({ method: 'GET', url: '/api/v1/venue/best-prices?symbol=BTC-USDC' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.value.symbol).toBe('BTC-USDC');
    for (const side of [body.value.bid, body.value.ask]) expect(side === null || typeof side === 'string').toBe(true);
    expect(typeof body.asOf).toBe('string');
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/best-prices' })).statusCode).toBe(400);
    // The owner's price protection is blank here: not known, never a default.
    expect(body.slippageCapBps).toEqual({ known: false });
    expect(body.spreadLimitBps).toEqual({ known: false });
  });

  it('a market buy is bounded over the wire: the best ask reaches the price protection as an Amount, not a string', async () => {
    // Another TEST trader rests an ask on the venue itself, so the book has the side a market buy meets.
    const maker = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade venue rest maker')));
    const account = { venueId: sim.venue.id, owner: maker.address.toLowerCase(), subAccount: null };
    sim.deposit(account, 'BTC', parseAmount('1'), 'chain:rest-maker:1');
    const ask = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'sell',
      type: 'limit',
      amount: parseAmount('0.1'),
      price: parseAmount('60000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: 'order:rest-maker:1',
      builderFee: null,
    } as const;
    const prepared = await sim.prepare(account, { role: 'owner', address: account.owner }, ask);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await maker.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    expect(await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: account.owner })).toMatchObject({ accepted: true });

    await mount(door('approve', 50), 50);
    const buy = (worst: string) => ({
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'market',
      amount: '0.01',
      price: worst,
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: `order:${USER.userId}:rest:market`,
      builderFee: null,
    });
    // 50 bps over the 60000 ask is 60300: at the bound the preview answers; past it, the typed refusal.
    const inside = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: buy('60300') } });
    expect(inside.statusCode, inside.body).toBe(200);
    const outside = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: buy('60301') } });
    expect(outside.statusCode, outside.body).toBe(422);
    expect(outside.json().intafacedCode).toBe('trade.venue.price_outside_protection');
  });

  it("J-bank-31 #3: withdrawal-terms answers the venue's published fee, network fee and arrival time as decimal strings, and refuses without an asset", async () => {
    await mount(door());
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawal-terms?owner=${owner}&asset=USDC` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().value).toEqual({
      asset: 'USDC',
      fee: { known: true, value: '1' },
      networkFee: { known: true, value: '0.25' },
      arrivalSeconds: 60,
    });
    expect((await app.inject({ method: 'GET', url: `/api/v1/venue/withdrawal-terms?owner=${owner}` })).statusCode).toBe(400);
  });

  it('J-wallet-24 #5 #6: deposit-routes answers each asset the venue lists with the route it publishes, or none', async () => {
    await mount(door());
    sim.setAssetRoute('ZZB', { network: 'TEST other chain', how: 'TEST: send ZZB on TEST other chain to your venue address' });
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/deposit-routes?owner=${owner}` });
    expect(res.statusCode, res.body).toBe(200);
    const rows = res.json().value as { asset: string; network: string | null; how: string | null }[];
    expect(rows.find((r) => r.asset === 'ZZB')).toEqual({
      asset: 'ZZB',
      network: 'TEST other chain',
      how: 'TEST: send ZZB on TEST other chain to your venue address',
    });
    // An asset the venue lists and publishes no route for: not offered, never a route of ours.
    expect(rows.find((r) => r.asset === 'BTC')).toEqual({ asset: 'BTC', network: null, how: null });
  });

  it('funding-history is public: no sign-in or verification; the listed perpetual on the asset, rates as decimal strings', async () => {
    app = Fastify();
    const router = new UserVenueRouter({ doors: [door()], store: new InMemoryPreparedActionStore(), now: () => new Date() });
    attachUserVenueRoutes(app, router, {
      // Signed out: every private route would refuse here; this one never asks.
      requirePrincipal: (_req, reply) => {
        void reply.code(401).send({ code: 'AuthenticationError', message: 'signed out', intafacedCode: 'auth.required' });
        return null;
      },
      requireTradeJurisdiction: () => false,
      slippageCapBps: null,
    });
    await app.ready();
    const since = new Date(Date.now() - 3 * 3_600_000).toISOString();
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/funding-history?base=btc&since=${encodeURIComponent(since)}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ symbol: 'BTC-PERP', intervalSeconds: 3600, test: true });
    expect(body.value.length).toBeGreaterThanOrEqual(2);
    for (const row of body.value) {
      expect(row.rate).toBe('0.0000125');
      expect(Date.parse(row.fundingAt) % 3_600_000).toBe(0);
      expect(Date.parse(row.fundingAt)).toBeGreaterThanOrEqual(Date.parse(since));
    }
    // An asset with no listed perpetual, and a bad request, are refused by name; the private routes still refuse.
    const eth = await app.inject({ method: 'GET', url: `/api/v1/venue/funding-history?base=ETH&since=${encodeURIComponent(since)}` });
    expect(eth.statusCode).toBe(422);
    expect(eth.json().intafacedCode).toBe('trade.venue.not_offered');
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/funding-history?base=BTC' })).json().intafacedCode).toBe(
      'trade.venue_request_invalid',
    );
    expect((await app.inject({ method: 'GET', url: '/api/v1/venue/markets' })).statusCode).toBe(401);
  });

  it('funding-history refuses not_offered on a listed perpetual with no published funding, and when the door is off', async () => {
    await mount(door());
    const since = encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString());
    const gold = await app.inject({ method: 'GET', url: `/api/v1/venue/funding-history?base=XAU&since=${since}` });
    expect(gold.statusCode).toBe(422);
    expect(gold.json().intafacedCode).toBe('trade.venue.not_offered');
    await app.close();
    await mount(null);
    const off = await app.inject({ method: 'GET', url: `/api/v1/venue/funding-history?base=BTC&since=${since}` });
    expect(off.statusCode).toBe(404);
    expect(off.json().intafacedCode).toBe('trade.user_venue_off');
  });

  it("book, trades and candles are the venue's own on a market we list, as decimal strings; any other market is refused", async () => {
    // Two TEST traders on the venue itself: one rests an ask, the other's buy takes it, so the venue has a print.
    const place = async (name: string, side: 'buy' | 'sell', asset: string, funds: string) => {
      const who = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet svc-trade venue rest tape ${name}`)));
      const account = { venueId: sim.venue.id, owner: who.address.toLowerCase(), subAccount: null };
      sim.deposit(account, asset, parseAmount(funds), `chain:rest-tape:${name}`);
      const intent = {
        kind: 'place_order',
        symbol: 'BTC-USDC',
        side,
        type: 'limit',
        amount: parseAmount('0.01'),
        price: parseAmount('90000'),
        timeInForce: side === 'sell' ? 'GTC' : 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:rest-tape:${name}`,
        builderFee: null,
      } as const;
      const prepared = await sim.prepare(account, { role: 'owner', address: account.owner }, intent);
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await who.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      expect(await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: account.owner })).toMatchObject({ accepted: true });
    };
    await place('maker', 'sell', 'BTC', '1');
    await place('taker', 'buy', 'USDC', '1000');
    expect((await sim.trades('BTC-USDC', 5)).value.length).toBeGreaterThan(0);

    await mount(door());
    const book = await app.inject({ method: 'GET', url: '/api/v1/venue/book?symbol=BTC-USDC&depth=3' });
    expect(book.statusCode, book.body).toBe(200);
    const venueBook = await sim.book('BTC-USDC', 3);
    expect(book.json()).toMatchObject({ value: { symbol: 'BTC-USDC' }, test: true });
    expect(typeof book.json().asOf).toBe('string');
    for (const side of ['bids', 'asks'] as const) {
      expect(book.json().value[side].length).toBe(venueBook.value[side].length);
      book.json().value[side].forEach((l: { price: string; amount: string }, i: number) => {
        expect(parseAmount(l.price)).toBe(venueBook.value[side][i]!.price);
        expect(parseAmount(l.amount)).toBe(venueBook.value[side][i]!.amount);
      });
    }
    const trades = await app.inject({ method: 'GET', url: '/api/v1/venue/trades?symbol=BTC-USDC&limit=5' });
    expect(trades.statusCode, trades.body).toBe(200);
    const prints = (await sim.trades('BTC-USDC', 5)).value;
    expect(trades.json().value.map((p: { tradeId: string; price: string }) => [p.tradeId, parseAmount(p.price)])).toEqual(
      prints.map((p) => [p.tradeId, p.price]),
    );
    const candles = await app.inject({ method: 'GET', url: '/api/v1/venue/candles?symbol=BTC-USDC&interval=15m&limit=10' });
    expect(candles.statusCode, candles.body).toBe(200);
    const venueCandles = (await sim.candles('BTC-USDC', '15m', 10)).value;
    expect(venueCandles.length).toBeGreaterThan(0);
    expect(candles.json().value.map((c: { closePrice: string }) => parseAmount(c.closePrice))).toEqual(
      venueCandles.map((c) => c.closePrice),
    );
    // A market we do not list, a bad interval, a bad depth: refused by name.
    const unlisted = await app.inject({ method: 'GET', url: '/api/v1/venue/trades?symbol=ETH-USDC' });
    expect(unlisted.statusCode).toBe(422);
    expect(unlisted.json().intafacedCode).toBe('trade.venue.not_offered');
    // A HIP-3 market's symbol keeps its DEX: read as a market, not refused as a malformed symbol.
    for (const path of ['/api/v1/venue/trades?symbol=xyz:TSLA-PERP', '/api/v1/venue/candles?symbol=xyz%3ATSLA-PERP&interval=15m'])
      expect((await app.inject({ method: 'GET', url: path })).json().intafacedCode, path).toBe('trade.venue.not_offered');
    for (const path of [
      '/api/v1/venue/candles?symbol=BTC-USDC&interval=7m',
      '/api/v1/venue/book?symbol=BTC-USDC&depth=99',
      '/api/v1/venue/trades',
    ])
      expect((await app.inject({ method: 'GET', url: path })).json().intafacedCode, path).toBe('trade.venue_request_invalid');
  });

  it("best-prices carries the owner's market price protection as svc-trade holds it", async () => {
    await mount(door(), 150);
    const res = await app.inject({ method: 'GET', url: '/api/v1/venue/best-prices?symbol=BTC-USDC' });
    expect(res.statusCode).toBe(200);
    expect(res.json().slippageCapBps).toEqual({ known: true, value: '150' });
    expect(res.json().spreadLimitBps).toEqual({ known: true, value: '100' });
  });

  it('orders refuse builder_fee_not_published (422); a withdrawal without its step-up refuses 403; a money number refuses 400', async () => {
    await mount(door('required'));
    // A spot sell: a spot buy carries no builder fee, so a blank one never refuses it (project-state #1888).
    const order = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'sell',
      type: 'limit',
      amount: '0.1',
      price: '60000',
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: `order:${USER.userId}:rest:1`,
      builderFee: null,
    };
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: order },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      intafacedCode: 'trade.venue.builder_fee_not_published',
      refusal: { code: 'builder_fee_not_published' },
    });

    const w = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'withdraw', asset: 'USDC', amount: '1', destination: owner, withdrawalKey: `withdraw:${USER.userId}:rest` },
      },
    });
    expect(w.statusCode).toBe(403);
    expect(w.json().intafacedCode).toBe('identity.step_up_required');

    const n = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: { ...order, amount: 0.1 } } });
    expect(n.statusCode).toBe(400);
    // Anything but a decimal string in an Amount field is refused at decode, before the venue is asked.
    for (const amount of [{}, true, null]) {
      const bad = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: { ...order, amount } } });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().intafacedCode).toBe('trade.venue_request_invalid');
    }
  });

  it("J-derivatives-21: markets carry the venue's listing, rules and feed; a leverage above the cap is trade.venue.leverage_above_cap naming it; a stale feed is trade.venue.feed_stale", async () => {
    // A TEST builder fee, so a perp order is not refused builder_fee_not_published first.
    await mount(door('approve', 50, { address: '0x7e57000000000000000000000000000000000b1d', feeBps: parseAmount('0.5') }));
    const markets = await app.inject({ method: 'GET', url: '/api/v1/venue/markets' });
    expect(markets.statusCode).toBe(200);
    const xau = markets.json().value.find((m: { symbol: string }) => m.symbol === 'XAU-PERP');
    expect(xau).toMatchObject({
      maxLeverageBps: 100_000,
      tickSize: '0.1',
      listedBy: { known: true, value: { kind: 'hip3', name: 'TEST gold deployer' } },
      tradingHours: { known: true, value: '24/7, no close' },
      markRule: { known: true, value: 'The mark price is the oracle price; fills do not move it.' },
      feed: { known: true, value: { state: 'live', staleRule: { known: true } } },
    });
    expect(Number.isNaN(Date.parse(xau.feed.value.lastOracleUpdateAt))).toBe(false);
    expect(markets.json().value.find((m: { symbol: string }) => m.symbol === 'BTC-PERP').oracleRule).toEqual({ known: false });

    const above = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: {
        owner,
        signer: { role: 'owner', address: owner },
        intent: { kind: 'update_leverage', symbol: 'XAU-PERP', leverageBps: 200_000, marginMode: 'isolated' },
        actionKey: `leverage:${USER.userId}:xau-above`,
      },
    });
    expect(above.statusCode).toBe(422);
    expect(above.json()).toMatchObject({ intafacedCode: 'trade.venue.leverage_above_cap', refusal: { code: 'leverage_above_cap' } });
    expect(above.json().message).toContain('XAU-PERP allows at most 10x');

    // Leverage within the cap, signed, then the feed goes stale: an opening order's preview is the venue's stale rule.
    const intent = { kind: 'update_leverage', symbol: 'XAU-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    const prep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent, actionKey: `leverage:${USER.userId}:xau-5` },
    });
    const prepared = prep.json().prepared;
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey: `leverage:${USER.userId}:xau-5`, signature: { digest: prepared.digest, signature, signedBy: owner } },
    });
    const feed = (state: string) =>
      fetch(`${url}/test/feed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol: 'XAU-PERP', state }),
      });
    expect((await feed('stale')).status).toBe(200);
    try {
      const order = {
        kind: 'place_order',
        symbol: 'XAU-PERP',
        side: 'buy',
        type: 'market',
        amount: '0.5',
        price: '2700',
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${USER.userId}:xau:1`,
        builderFee: null,
      };
      const stale = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: order } });
      expect(stale.statusCode).toBe(422);
      expect(stale.json()).toMatchObject({
        intafacedCode: 'trade.venue.feed_stale',
        message: 'While the oracle is stale the mark holds at the last oracle price and only reduce-only orders are taken.',
      });
    } finally {
      await feed('live');
    }
  });

  it("J-derivatives-27: a stock perpetual carries the venue's home-market session; off hours an opening market order is trade.venue.market_off_hours in the venue's words", async () => {
    await mount(door('approve', 50, { address: '0x7e57000000000000000000000000000000000b1d', feeBps: parseAmount('0.5') }));
    const read = async () =>
      (await app.inject({ method: 'GET', url: '/api/v1/venue/markets' }))
        .json()
        .value.find((m: { symbol: string }) => m.symbol === 'XSTK-PERP');
    expect(await read()).toMatchObject({
      listedBy: { known: true, value: { kind: 'hip3', name: 'TEST stock deployer' } },
      session: { known: true, value: { state: 'open', homeMarket: 'TEST home exchange', offHoursMaxLeverageBps: 20_000, reopensAt: null } },
    });
    const intent = { kind: 'update_leverage', symbol: 'XSTK-PERP', leverageBps: 20_000, marginMode: 'isolated' };
    const prep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent, actionKey: `leverage:${USER.userId}:xstk-2` },
    });
    const prepared = prep.json().prepared;
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    await app.inject({
      method: 'POST',
      url: '/api/v1/venue/submit',
      payload: { actionKey: `leverage:${USER.userId}:xstk-2`, signature: { digest: prepared.digest, signature, signedBy: owner } },
    });
    const session = (state: string) =>
      fetch(`${url}/test/session`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ symbol: 'XSTK-PERP', state }),
      });
    expect((await session('off_hours')).status).toBe(200);
    try {
      const closed = await read();
      expect(closed.session.value.state).toBe('off_hours');
      expect(Number.isNaN(Date.parse(closed.session.value.reopensAt))).toBe(false);
      const order = {
        kind: 'place_order',
        symbol: 'XSTK-PERP',
        side: 'buy',
        type: 'market',
        amount: '1',
        price: '210',
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${USER.userId}:xstk:1`,
        builderFee: null,
      };
      const refused = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: order } });
      expect(refused.statusCode).toBe(422);
      expect(refused.json()).toMatchObject({
        intafacedCode: 'trade.venue.market_off_hours',
        message: closed.session.value.offHoursRule.value,
      });
    } finally {
      await session('open');
    }
  });

  it("J-derivatives-27 #7 #8: a market's own margin account is read on the main account and funded by the owner's signed move; an open past the deployer's open-interest cap is trade.venue.open_interest_above_cap naming it", async () => {
    await mount(door('approve', 50, { address: '0x7e57000000000000000000000000000000000b1d', feeBps: parseAmount('0.5') }));
    const venueId = ((await (await fetch(`${url}/venue`)).json()) as { venue: { id: string } }).venue.id;
    const control = (path: string, body: unknown) =>
      fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    expect(
      (
        await control('/test/deposit', {
          account: { venueId, owner, subAccount: null },
          asset: 'USDC',
          amount: '200',
          depositRef: 'rest:xstd:1',
        })
      ).status,
    ).toBe(200);
    const market = (await app.inject({ method: 'GET', url: '/api/v1/venue/markets' }))
      .json()
      .value.find((m: { symbol: string }) => m.symbol === 'XSTD-PERP');
    expect(market).toMatchObject({
      listedBy: { known: true, value: { kind: 'hip3' } },
      marginAccount: { known: true, value: { name: 'TEST stock margin deployer margin', collateralAsset: 'USDC', marginMode: 'isolated' } },
      openInterest: { known: true, value: { capSize: '500' } },
    });
    const margin = async () => app.inject({ method: 'GET', url: `/api/v1/venue/market-margin?owner=${owner}&symbol=XSTD-PERP` });
    const before = await margin();
    expect(before.statusCode).toBe(200);
    const free = parseAmount(before.json().value.free);
    // The owner's signed move, stored under its business key.
    const signed = async (intent: Record<string, unknown>, actionKey: string | null) => {
      const prep = await app.inject({
        method: 'POST',
        url: '/api/v1/venue/prepare',
        payload: { owner, signer: { role: 'owner', address: owner }, intent, actionKey },
      });
      expect(prep.statusCode, prep.body).toBe(200);
      const prepared = prep.json().prepared;
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return app.inject({
        method: 'POST',
        url: '/api/v1/venue/submit',
        payload: { actionKey: prep.json().actionKey ?? actionKey, signature: { digest: prepared.digest, signature, signedBy: owner } },
      });
    };
    const moveKey = `market-margin:${owner}:xstd-perp:rest-1`;
    const moved = await signed(
      { kind: 'market_margin_transfer', symbol: 'XSTD-PERP', direction: 'into_market', asset: 'USDC', amount: '150', moveKey },
      null,
    );
    expect(moved.json().outcome).toMatchObject({ definite: true, accepted: true });
    expect(parseAmount((await margin()).json().value.free)).toBe(free + parseAmount('150'));
    // Asked of a market with no margin account of its own: the venue's refusal.
    const none = await app.inject({ method: 'GET', url: `/api/v1/venue/market-margin?owner=${owner}&symbol=XSTK-PERP` });
    expect(none.statusCode).toBe(422);
    expect(none.json().intafacedCode).toBe('trade.venue.not_offered');

    const lev = { kind: 'update_leverage', symbol: 'XSTD-PERP', leverageBps: 20_000, marginMode: 'isolated' };
    expect((await signed(lev, `leverage:${USER.userId}:xstd-2`)).json().outcome).toMatchObject({ accepted: true });
    expect((await control('/test/open-interest-cap', { symbol: 'XSTD-PERP', capSize: '0.1' })).status).toBe(200);
    try {
      const order = {
        kind: 'place_order',
        symbol: 'XSTD-PERP',
        side: 'buy',
        type: 'market',
        amount: '1',
        price: '105',
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: `order:${USER.userId}:xstd:1`,
        builderFee: null,
      };
      const refused = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent: order } });
      expect(refused.statusCode).toBe(422);
      expect(refused.json()).toMatchObject({ intafacedCode: 'trade.venue.open_interest_above_cap' });
      expect(refused.json().message).toContain('caps its open interest at 0.1 XSTD');
    } finally {
      await control('/test/open-interest-cap', { symbol: 'XSTD-PERP', capSize: '500' });
    }
  });

  it("J-derivatives-27 #9 #10: a deployer's halt is the market's lastEvent with its time and price; settlements are read since a time", async () => {
    await mount(door());
    const control = (path: string, body: unknown) =>
      fetch(`${url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const since = new Date(Date.now() - 60_000).toISOString();
    const none = await app.inject({ method: 'GET', url: `/api/v1/venue/settlements?owner=${owner}&since=${since}` });
    expect(none.statusCode).toBe(200);
    expect(none.json().value).toEqual([]);
    const noSince = await app.inject({ method: 'GET', url: `/api/v1/venue/settlements?owner=${owner}` });
    expect(noSince.statusCode).toBe(400);
    expect((await control('/test/deployer-halt', { symbol: 'XSTD-PERP' })).status).toBe(200);
    try {
      const market = (await app.inject({ method: 'GET', url: '/api/v1/venue/markets' }))
        .json()
        .value.find((m: { symbol: string }) => m.symbol === 'XSTD-PERP');
      expect(market.status).toBe('halted');
      expect(market.lastEvent).toMatchObject({
        known: true,
        value: { kind: 'deployer_halt', settlementPrice: '100', reopenedAt: null, splitRatio: null },
      });
      expect(Number.isNaN(Date.parse(market.lastEvent.value.eventAt))).toBe(false);
    } finally {
      await control('/test/market-status', { symbol: 'XSTD-PERP', status: 'trading' });
      await control('/test/seed', {});
    }
  });

  it("b2 change 6: each balance figure is the venue's own, with its time and a state: known, stale past the venue's limit, unknown with no time, never zero", async () => {
    await mount(door());
    const test = async (path: string, body: unknown) => {
      const res = await fetch(`${url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status, await res.clone().text()).toBe(200);
      return res.json();
    };
    const status = (await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).json();
    const account = { venueId: status.venue.id, owner, subAccount: null };
    await test('/test/deposit', { account, asset: 'USDC', amount: '12.5', depositRef: `84532:0x${'f'.repeat(64)}:6` });
    const balances = async () => {
      const res = await app.inject({ method: 'GET', url: `/api/v1/venue/balances?owner=${owner}` });
      expect(res.statusCode, res.body.slice(0, 300)).toBe(200);
      const body = res.json();
      return { body, usdc: body.figures.find((f: { asset: string }) => f.asset === 'USDC') };
    };
    try {
      const live = await balances();
      const raw = live.body.value.find((b: { asset: string }) => b.asset === 'USDC');
      // Known: the venue's own string, its name, its own time, and the limit it declares.
      expect(live.usdc.total).toEqual({
        state: 'known',
        source: status.venue.displayName,
        amount: raw.total,
        asOf: live.body.reportedAt,
        staleAfterMs: 60_000,
        reason: null,
      });
      expect(live.body.reportedAt).toBe(live.body.asOf);
      expect(live.usdc.free).toMatchObject({ state: 'known', amount: raw.free });
      expect(live.usdc.locked).toMatchObject({ state: 'known', amount: raw.locked });

      // Stale: the venue's time is older than its limit; the figure still shows, said to be old.
      await test('/test/account-switches', { owner, figures: 'stale' });
      const stale = await balances();
      expect(Date.parse(stale.body.asOf) - Date.parse(stale.body.reportedAt)).toBeGreaterThan(60_000);
      expect(stale.usdc.total).toMatchObject({ state: 'stale', amount: raw.total, asOf: stale.body.reportedAt, reason: null });

      // Unknown: the venue sent no time, so no figure is known at our read time, and none reads as zero.
      await test('/test/account-switches', { owner, figures: 'unknown' });
      const unknown = await balances();
      expect(unknown.body.reportedAt).toBeNull();
      for (const k of ['free', 'locked', 'total'])
        expect(unknown.usdc[k], k).toEqual({
          state: 'unknown',
          source: status.venue.displayName,
          amount: null,
          asOf: null,
          staleAfterMs: 60_000,
          reason: 'no_as_of',
        });

      // Positions carry the same contract (none open here, so no figures).
      const positions = (await app.inject({ method: 'GET', url: `/api/v1/venue/positions?owner=${owner}` })).json();
      expect(positions).toMatchObject({ value: [], figures: [], reportedAt: null });
    } finally {
      await test('/test/account-switches', { owner, figures: 'live' });
    }
    const odd = await fetch(`${url}/test/account-switches`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ owner, figures: 'odd' }),
    });
    expect(odd.status).toBe(400);
    expect(await odd.text()).toContain("figures is 'live', 'stale' or 'unknown'");
  });
});

describe('/api/v1/venue/demo (J-cex-spot-15 #8)', () => {
  it('names the TEST venue as the demo environment, and a prepare and submit on it say demo', async () => {
    await mount(door());
    const demo = await app.inject({ method: 'GET', url: TRADE_VENUE_DEMO.path });
    expect(demo.statusCode).toBe(200);
    const venueId = (await app.inject({ method: 'GET', url: '/api/v1/venue/status' })).json().venue.id;
    expect(TRADE_VENUE_DEMO.output.parse(demo.json())).toEqual({
      environment: 'demo',
      venueId,
      displayName: expect.any(String),
      proofLevel: expect.not.stringMatching(/^live$/),
      label: 'TEST',
      ledger: 'none',
    });
    const actionKey = `leverage:${USER.userId}:demo`;
    const intent = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 30_000, marginMode: 'isolated' };
    const prep = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent, actionKey, venueId },
    });
    expect(prep.json()).toMatchObject({ environment: 'demo', test: true, reused: false });
    const prepared = prep.json().prepared;
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    const payload = { actionKey, signature: { digest: prepared.digest, signature, signedBy: owner } };
    const sub = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload });
    expect(sub.json()).toMatchObject({ environment: 'demo', test: true, outcome: { definite: true, accepted: true } });
    // A repeat is the stored answer, still labelled.
    const again = await app.inject({ method: 'POST', url: '/api/v1/venue/submit', payload });
    expect(again.json()).toMatchObject({ environment: 'demo', test: true, replayed: true, outcome: sub.json().outcome });
  });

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

  it('off: trade.user_venue_off', async () => {
    await mount(null);
    const res = await app.inject({ method: 'GET', url: TRADE_VENUE_DEMO.path });
    expect(res.statusCode).toBe(404);
    expect(res.json().intafacedCode).toBe('trade.user_venue_off');
  });
});

describe('/api/v1/venue/orders/by-client-id (J-cex-spot-15 #5)', () => {
  it("reads one venue order by the bot's own client id, the same as by the venue's client order id", async () => {
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(account, 'USDC', parseAmount('100'), 'chain:rest-by-client-id:1');
    const clientOrderKey = `bot:${USER.userId}:by-client-id:1`;
    const bid = {
      kind: 'place_order',
      symbol: 'BTC-USDC',
      side: 'buy',
      type: 'limit',
      amount: parseAmount('0.001'),
      price: parseAmount('59000'),
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey,
      builderFee: null,
    } as const;
    const prepared = await sim.prepare(account, { role: 'owner', address: owner }, bid);
    const t = prepared.typedData as TestVenueTypedData;
    const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
    expect(await sim.submit(prepared, { digest: prepared.digest, signature, signedBy: owner })).toMatchObject({ accepted: true });

    await mount(door());
    const byKey = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/orders/by-client-id?owner=${owner}&clientOrderKey=${encodeURIComponent(clientOrderKey)}`,
    });
    expect(byKey.statusCode, byKey.body).toBe(200);
    expect(byKey.json().value).toMatchObject({ venueClientOrderId: venueClientOrderId(sim.venue.id, clientOrderKey), status: 'open' });
    const byVenueId = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/orders/by-client-id?owner=${owner}&clientOrderId=${venueClientOrderId(sim.venue.id, clientOrderKey)}`,
    });
    expect(byVenueId.json().value).toEqual(byKey.json().value);

    // Both ids, or neither, is a malformed request; a random id is never a client id (floor 3).
    const both = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/orders/by-client-id?owner=${owner}&clientOrderKey=${clientOrderKey}&clientOrderId=0x00`,
    });
    expect(both.statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: `/api/v1/venue/orders/by-client-id?owner=${owner}` })).statusCode).toBe(400);
    const random = await app.inject({
      method: 'GET',
      url: `/api/v1/venue/orders/by-client-id?owner=${owner}&clientOrderKey=0b9f3a52-6f1c-4c55-9f0e-8f1d2c3b4a59`,
    });
    expect(random.statusCode, random.body).toBe(422);
    expect(random.json().intafacedCode).toBe('trade.venue.invalid_client_order_key');
  });
});

describe('/api/v1/venue/arrivals (J-portfolio-06 #3)', () => {
  it('returns the credits the venue recorded for the account with decimal amounts and ISO times', async () => {
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    const ref = 'chain:rest-arrivals:1';
    sim.deposit(account, 'USDT', parseAmount('125.5'), ref);

    await mount(door());
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/arrivals?owner=${owner}` });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json();
    expect(typeof body.asOf).toBe('string');
    expect(body.value).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          arrivalId: ref,
          kind: 'deposit',
          asset: 'USDT',
          amount: '125.5',
          arrivedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        }),
      ]),
    );
  });
});

describe('/api/v1/venue/departures (J-wallet-27 #6)', () => {
  it('returns the sends out the venue recorded for the account, the opening fee named, with decimal amounts and ISO times', async () => {
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    const to = '0x00000000000000000000000000000000000000d6';
    sim.deposit(account, 'USDC', parseAmount('50'), 'chain:rest-departures:1');
    expect(
      sim.coreWriterAction(owner, { kind: 'spot_send', destination: to, token: '0', wei: '2000000000' }, 'rest-departures:log'),
    ).toEqual({
      taken: true,
      refused: null,
    });

    await mount(door());
    const res = await app.inject({ method: 'GET', url: `/api/v1/venue/departures?owner=${owner}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().value).toEqual([
      {
        departureId: 'core-send:rest-departures:log',
        kind: 'transfer_out',
        asset: 'USDC',
        amount: '20',
        destination: to,
        leftAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        accountFee: '1',
      },
    ]);
  });
});

describe('/api/v1/venue/* requestDeadline (J-cex-spot-04 #7)', () => {
  it('refuses an expired requestDeadline on preview, prepare and submit before any venue lock, admits a future one, and waives replays', async () => {
    const account = { venueId: sim.venue.id, owner, subAccount: null };
    sim.deposit(account, 'USDC', parseAmount('500'), 'chain:rest-deadline:1');
    await mount(door());
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 60_000).toISOString();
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

    // 1. Expired on preview and prepare: 400 trade.request_expired, nothing locked.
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

    // Malformed deadline refuses 400 trade.venue_request_invalid.
    const badDeadline = await app.inject({
      method: 'POST',
      url: '/api/v1/venue/prepare',
      payload: { owner, signer: { role: 'owner', address: owner }, intent: baseIntent('bad'), requestDeadline: 'yesterday' },
    });
    expect(badDeadline.statusCode, badDeadline.body).toBe(400);
    expect(badDeadline.json().intafacedCode).toBe('trade.venue_request_invalid');

    // 2. Prepared in time, then submitted after the deadline: 400 trade.request_expired, nothing sent or locked.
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

    // 3. Same order with a future deadline prepares, submits and rests; replaying the stored key with a past deadline
    // still returns the stored answer.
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
  // The TEST venue, its fills read and its send switchable per test: the door connects once, so the switches stay live.
  const fault = { fillsDown: false, sendNoAnswer: false };
  afterEach(() => {
    fault.fillsDown = false;
    fault.sendNoAnswer = false;
  });
  async function switchable(): Promise<UserVenue> {
    const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
    return Object.assign(Object.create(v) as typeof v, {
      fills: (...args: Parameters<typeof v.fills>) =>
        fault.fillsDown ? Promise.reject(new Error('TEST: the fills read failed')) : v.fills(...args),
      submit: (...args: Parameters<typeof v.submit>) =>
        fault.sendNoAnswer
          ? Promise.reject(new VenueRefusalError({ venueId: v.venue.id, code: 'venue_down', detail: 'TEST: no answer to the send' }))
          : v.submit(...args),
    });
  }
  /** A door whose person holds a blocking daily loss limit of 1000 USDC (TEST), far above today's loss of 0. */
  async function blockingDoor() {
    const limits = new InMemoryDailyLossLimitStore();
    const at = new Date();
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
      dailyLoss: new DailyLossGuard({ store: limits, now: () => new Date() }),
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
    // Pressed again once the fills read: the same signed bytes, under the same key, are sent and rest.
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
    // B is signed and sent, and the venue gives no answer: it may be live. A is prepared and never signed.
    const b = await prepare('signed');
    const bSignature = await signOf(b);
    fault.sendNoAnswer = true;
    await expect(sending.submit(USER, b.actionKey, bSignature)).rejects.toThrow(VenueRefusalError);
    fault.sendNoAnswer = false;
    const a = await prepare('unsigned');
    const aSignature = await signOf(a);
    // A second door on the same actions, its venue connect failing with one error object for every submit that waits on it.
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

describe('/api/v1/venue/preview while the venue is busy (#13613)', () => {
  const intent = {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '1000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:${USER.userId}:rest:busy`,
    builderFee: null,
  };
  /** A door whose venue refuses every preview with `refusal`, as a venue whose rate limit holds reads does. */
  function busyDoor(refusal: { detail: string; retryAfterSeconds?: unknown }) {
    return new UserVenueDoor({
      ...doorDeps(),
      connect: async () => {
        const v = await HttpUserVenue.connect({ baseUrl: url, timeoutMs: 2000 });
        return Object.assign(Object.create(v) as typeof v, {
          preview: () => Promise.reject(new VenueRefusalError({ venueId: v.venue.id, code: 'venue_down', ...refusal } as never)),
        });
      },
    });
  }

  it("sends the venue's own wait as a typed field and the Retry-After header, not only in its words", async () => {
    await mount(busyDoor({ detail: "TEST info userFees not sent: the venue's rate limit holds reads for 8 s more", retryAfterSeconds: 8 }));
    const res = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent } });
    expect(res.statusCode, res.body).toBe(503);
    expect(res.json()).toMatchObject({ intafacedCode: 'trade.venue.venue_down', retryAfterSeconds: 8 });
    expect(res.headers['retry-after']).toBe('8');
  });

  it('a venue_down with no wait named, or one that is not a whole positive number, sends no wait', async () => {
    for (const retryAfterSeconds of [undefined, 0, 2.5, '8']) {
      await mount(busyDoor({ detail: 'TEST no answer', retryAfterSeconds }));
      const res = await app.inject({ method: 'POST', url: '/api/v1/venue/preview', payload: { owner, intent } });
      expect(res.statusCode, res.body).toBe(503);
      expect(res.json()).not.toHaveProperty('retryAfterSeconds');
      expect(res.headers['retry-after']).toBeUndefined();
      await app.close();
    }
  });
});
