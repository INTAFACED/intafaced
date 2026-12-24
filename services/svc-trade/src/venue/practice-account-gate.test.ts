import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterEach, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { router } from '@intafaced/contracts/trpc';
import { dailyLossRouter } from './daily-loss-router.js';
import { installPracticeAccountGate, isUnconnected, ownWalletCheck } from './practice-account-gate.js';
import { venueRefusalReply } from './user-venue-rest.js';
import { MemoryWalletConnectionGate } from './wallet-connection.testkit.js';

const SECRET = 'practice-account-gate-test-edge-secret-0123456789';
const ME = '11111111-1111-4111-8111-1111111111e1';
const MINE = '0x00000000000000000000000000000000000000a1';
const BEFORE = ['session', 'builder-fee-approval', 'protection-agent'];
const THEIRS = '0x00000000000000000000000000000000000000B2';

const headers = () => {
  const raw = encodePrincipal({
    sub: ME,
    userId: ME,
    sid: '44444444-4444-4444-8444-4444444444e4',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 600_000),
  } as Principal);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
};

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function mount(practice: boolean) {
  app = Fastify();
  retainRawBody(app);
  const wallets = new MemoryWalletConnectionGate();
  wallets.connect(ME, MINE);
  const reached: string[] = [];
  const door = {
    venue: async () => ({ venue: { id: 'TEST-venue', displayName: 'TEST venue', ...(practice ? { practice: true } : {}) } }),
    readableAccount: async (_owner: string, sub: string) => {
      throw new Error(`${sub} is not listed under this wallet`);
    },
  };
  installPracticeAccountGate(app, {
    edgeSecret: SECRET,
    serviceName: 'svc-trade',
    doors: [door] as never,
    owns: ownWalletCheck({ connection: wallets, signed: { ownerSignedAccounts: async () => [] }, now: Date.now }),
    refuse: venueRefusalReply,
  });
  app.get('/api/v1/venue/fills', async () => ({ reached: reached.push('fills') }));
  for (const question of BEFORE)
    app.get(`/api/v1/venue/${question}`, async (req) => ({ reached: reached.push(question), unconnected: isUnconnected(req) }));
  app.post('/api/v1/venue/preview', async () => ({ reached: reached.push('preview') }));
  const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-trade' });
  const trpcRouter = router({
    dailyLoss: dailyLossRouter(new Proxy({}, { get: () => async () => void reached.push('dailyLoss') }) as never),
  });
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: { router: trpcRouter, createContext: ({ req }) => edgeContext(req) } satisfies FastifyTRPCPluginOptions<
      typeof trpcRouter
    >['trpcOptions'],
  });
  await app.ready();
  const input = (value: unknown) => encodeURIComponent(JSON.stringify(value));
  const ask = async (owner: string) => {
    const every = [
      { method: 'GET' as const, url: `/api/v1/venue/fills?owner=${owner}` },
      { method: 'POST' as const, url: '/api/v1/venue/preview', payload: { owner, intent: {} } },
      { method: 'GET' as const, url: `/trpc/dailyLoss.get?input=${input({ owner })}` },
      {
        method: 'GET' as const,
        url: `/trpc/dailyLoss.get,dailyLoss.get?batch=1&input=${input({ 0: { owner: MINE }, 1: { owner } })}`,
      },
      { method: 'POST' as const, url: '/trpc/dailyLoss.off', payload: { owner } },
    ];
    const said: (string | undefined)[] = [];
    for (const r of every)
      said.push((await app!.inject({ ...r, headers: headers() })).json<{ intafacedCode?: string } | null>()?.intafacedCode);
    return said;
  };
  return { app, ask, reached, wallets };
}

it('a play-money account is shown only to the person whose wallet it is, whichever way it is asked for', async () => {
  const { app: server, ask, reached, wallets } = await mount(true);

  expect(await ask(THEIRS)).toEqual(Array(5).fill('trade.wallet_connection_none'));
  expect(reached).toEqual([]);

  // A second account named beside one's own is looked at too.
  const beside = await server.inject({ url: `/api/v1/venue/fills?owner=${MINE}&subAccount=${THEIRS}`, headers: headers() });
  expect(beside.statusCode).toBe(500);
  expect(reached).toEqual([]);

  // A connection that has run out is still theirs to look at.
  wallets.expired.add(`${ME}:${MINE}`);
  for (const code of await ask(MINE)) expect(code).toBeUndefined();
  expect(reached).toEqual(['fills', 'preview', 'dailyLoss', 'dailyLoss', 'dailyLoss', 'dailyLoss']);
});

it('a wallet that is not connected yet still gets to the step that connects it, and is answered as one that allowed nothing', async () => {
  const { app: server, wallets } = await mount(true);
  const before = () =>
    Promise.all(
      BEFORE.map(async (question) =>
        (await server.inject({ url: `/api/v1/venue/${question}?owner=${THEIRS}`, headers: headers() })).json<{ unconnected?: boolean }>(),
      ),
    );
  for (const said of await before()) expect(said).toMatchObject({ unconnected: true });
  wallets.connect(ME, THEIRS.toLowerCase());
  for (const said of await before()) expect(said).toMatchObject({ unconnected: false });
});

it('an exchange that publishes its accounts is read as before', async () => {
  const { ask, reached } = await mount(false);
  for (const code of await ask(THEIRS)) expect(code).toBeUndefined();
  expect(reached).toHaveLength(6);
});
