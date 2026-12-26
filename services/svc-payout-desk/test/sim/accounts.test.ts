/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import { randomUUID } from 'node:crypto';
import {
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  generateEdgePrincipalKeyPair,
  signPrincipalHeader,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts/edge';
import { frontDoor } from '@intafaced/feature-kit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Address, PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import { readChain } from '../../src/chain/scanner.js';
import { accountReader } from '../../src/domain/accounts.js';
import { registerApi } from '../../src/routes/api.js';
import type { Sql } from '../../src/store/db.js';
import { FINAL_AFTER, SimChain } from '../support/sim-chain.js';
import { simApp, simDatabase } from '../support/sim-desk.js';

/** Only somebody who is signed in at INTAFACED opens a desk, as their front door says it. Its words are made here with their own functions. */
let sql: Sql;
let stop: () => Promise<void>;
let app: App;
let server: FastifyInstance;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const LIFETIME = 60;
const edge = generateEdgePrincipalKeyPair();
type Statement = Record<string, string>;
type Claims = Parameters<typeof encodeForwardedPrincipal>[0];
const claims = (userId: string, change: Partial<Claims> = {}): Claims => ({
  sub: userId,
  userId,
  sid: randomUUID(),
  scopes: ['identity:read'],
  tier: 'basic',
  mfa: true,
  expiresAt: new Date(Date.now() + 900_000),
  ...change,
});
/** What `svc-edge` puts on a request of this person. */
function says(raw: string, privateKey = edge.privateKey, region = 'DE'): Statement {
  return {
    [EDGE_PRINCIPAL_HEADER]: raw,
    [EDGE_SIGNATURE_HEADER]: signPrincipalHeaderEd25519(raw, privateKey, region),
    'x-intafaced-region': region,
  };
}
const statement = (userId: string = randomUUID(), change: Partial<Claims> = {}, now?: Date) =>
  says(encodeForwardedPrincipal(claims(userId, change), LIFETIME, now));

const wallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
async function open(who: PrivateKeyAccount, headers: Statement = {}, remoteAddress = '203.0.113.1') {
  const post = async (url: string, payload: object) => {
    const r = await server.inject({ method: 'POST', url, payload, remoteAddress, headers });
    return { status: r.statusCode, body: r.json() as Record<string, any> };
  };
  const asked = await post('/v1/sign-in', { wallet: who.address });
  if (asked.status !== 200) return asked;
  const { message } = asked.body as { message: string };
  return post('/v1/firms', { name: 'Desk', message, signature: await who.signMessage({ message }) });
}
const desks = async () => (await sql<{ account_id: string | null }[]>`SELECT account_id FROM firms`).map((f) => f.account_id);
const REFUSED = { status: 403, body: { code: 'payout_desk.account_needed', error: { message: 'Open your desk from inside INTAFACED.' } } };

beforeEach(async () => {
  const relayer = wallet().address.toLowerCase() as Address;
  const chain = new SimChain(relayer);
  app = simApp(sql, chain, relayer, 100_000);
  await sql`TRUNCATE firms, scan_cursor, scan_checkpoints, relayer_accounts, caller_marks, used_statements CASCADE`;
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  const trust = { edgePublicKey: edge.publicKey, principalLimits: { maxLifetimeSeconds: LIFETIME, clockSkewSeconds: 5 } };
  Object.assign(app.settings, { accountsOnly: true, accountOf: accountReader(trust, 'svc-payout-desk'), door: frontDoor('10.0.0.7') });
  server = Fastify();
  registerApi(server, app);
});

it('with the statement of the front door a desk opens and remembers the account; after that the wallet alone opens it', async () => {
  const [me, who] = [randomUUID(), wallet()];
  expect(await open(who)).toMatchObject(REFUSED);
  expect(await open(who, statement(me))).toMatchObject({ status: 200, body: { created: true } });
  expect(await desks()).toEqual([me]);
  expect(await open(who)).toMatchObject({ status: 200, body: { created: false } });
  // Somebody else's account changes nothing about whose desk it is, and is not used up by signing in.
  expect(await open(who, statement())).toMatchObject({ status: 200, body: { created: false } });
  expect(await desks()).toEqual([me]);
  expect(await sql`SELECT 1 FROM used_statements`).toHaveLength(1);
});

it('a made-up statement opens nothing', async () => {
  const [me, who] = [randomUUID(), wallet()];
  const good = statement(me);
  const raw = good[EDGE_PRINCIPAL_HEADER]!;
  const { [EDGE_SIGNATURE_HEADER]: _, ...unsigned } = good;
  const old = new Date(Date.now() - (LIFETIME + 1) * 1000);
  const wrong: Record<string, Statement> = {
    'signed with another key': says(raw, generateEdgePrincipalKeyPair().privateKey),
    'not signed': unsigned,
    'signed for other words': { ...statement(), [EDGE_PRINCIPAL_HEADER]: raw },
    'another account written in': { ...good, [EDGE_PRINCIPAL_HEADER]: raw.replaceAll(me, randomUUID()) },
    'another country written in': { ...good, 'x-intafaced-region': 'US' },
    'the old way, with the public key as the secret': { ...good, [EDGE_SIGNATURE_HEADER]: signPrincipalHeader(raw, edge.publicKey, 'DE') },
    over: statement(me, {}, old),
    'good for longer than allowed': says(encodeForwardedPrincipal(claims(me), LIFETIME * 5)),
    'from the future': statement(me, {}, new Date(Date.now() + 60_000)),
    'without a time': says(JSON.stringify({ ...claims(me), expiresAt: new Date(Date.now() + 30_000) })),
    'the key of a program': statement(me, { kid: randomUUID() }),
    'a part of an account': statement(me, { sub_account: randomUUID() }),
    'no words': says('{}'),
  };
  for (const [what, headers] of Object.entries(wrong)) expect(await open(who, headers), what).toMatchObject(REFUSED);
  expect(await desks()).toEqual([]);
  // Nothing of it was the wallet's fault.
  expect((await open(who, good)).status).toBe(200);
});

it('a copied statement opens nothing, however it is written, and of two at the same moment one opens', async () => {
  const good = statement();
  expect((await open(wallet(), good)).status).toBe(200);
  expect(await open(wallet(), good)).toMatchObject(REFUSED);
  // The last letter of a signature holds four bits that nobody reads: sixteen ways to write the same one.
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const signature = good[EDGE_SIGNATURE_HEADER]!;
  const other = letters[letters.indexOf(signature.at(-1)!) ^ 1]!;
  const again = { ...good, [EDGE_SIGNATURE_HEADER]: signature.slice(0, -1) + other };
  expect(app.settings.accountOf(again), 'still a good signature').not.toBeNull();
  expect(await open(wallet(), again)).toMatchObject(REFUSED);
  const next = statement();
  const both = await Promise.all([open(wallet(), next), open(wallet(), next)]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
  expect(await desks()).toHaveLength(2);
});

it('a statement is not used up by a desk that did not open', async () => {
  const good = statement();
  const { message } = (await server.inject({ method: 'POST', url: '/v1/sign-in', payload: { wallet: wallet().address } })).json();
  const wrong = await server.inject({
    method: 'POST',
    url: '/v1/firms',
    headers: good,
    payload: { name: 'x', message, signature: await wallet().signMessage({ message }) },
  });
  expect(wrong.statusCode).toBe(401);
  expect((await open(wallet(), good)).status).toBe(200);
});

it('through their front door everybody has one address, so the limits count for the account', async () => {
  Object.assign(app.settings, { callerLimits: { signInRequestsPerHour: 100, newDesksPerDay: 1 } });
  const me = randomUUID();
  expect((await open(wallet(), statement(me))).status).toBe(200);
  expect((await open(wallet(), statement())).status).toBe(200);
  expect(await open(wallet(), statement(me, { mfa: false }))).toMatchObject({
    status: 429,
    body: { code: 'payout_desk.too_many_new_desks' },
  });
});

it('switched off, any wallet opens a desk, and the page learns which it is', async () => {
  const says = async () => (await server.inject('/v1/config')).json().accountsOnly;
  expect(await says()).toBe(true);
  Object.assign(app.settings, { accountsOnly: false });
  expect(await says()).toBe(false);
  expect((await open(wallet())).status).toBe(200);
  expect(await desks()).toEqual([null]);
});
