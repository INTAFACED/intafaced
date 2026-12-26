/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import { until } from '@intafaced/feature-test-kit';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Address, Hex, PrivateKeyAccount } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { frontDoor } from '@intafaced/feature-kit';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import { digestOf } from '../../src/chain/chain.js';
import { readChain } from '../../src/chain/scanner.js';
import { toSign } from '../../src/domain/approvals.js';
import { firmById } from '../../src/domain/firms.js';
import { createPayout, versionOf } from '../../src/domain/payouts.js';
import { registerApi } from '../../src/routes/api.js';
import type { Sql } from '../../src/store/db.js';
import { addressOf, FINAL_AFTER, signed, SimChain, simOf } from '../support/sim-chain.js';
import { ask as askApproval, payoutOf, simApp, simDatabase, simFirm } from '../support/sim-desk.js';

/** Who asks, how often they may, and with which key: the real calls, without a port. */
let sql: Sql;
let stop: () => Promise<void>;
let app: App;
let server: FastifyInstance;
beforeAll(async () => ({ sql, stop } = await simDatabase()));
afterAll(() => stop?.());

const DOOR = '10.0.0.7';
const wallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
/** `from`: whose connection it is. `said`: what stands in the header about who asks. */
async function post(path: string, payload: object, from = '203.0.113.1', said?: string, headers: Record<string, string> = {}) {
  const r = await server.inject({
    method: 'POST',
    url: path,
    payload,
    remoteAddress: from,
    headers: { ...headers, ...(said === undefined ? {} : { 'x-forwarded-for': said }) },
  });
  return { status: r.statusCode, body: r.json() as Record<string, any> };
}
const ask = (who = wallet(), from?: string, said?: string) => post('/v1/sign-in', { wallet: who.address }, from, said);
async function openDesk(who = wallet(), from?: string) {
  const { message } = (await ask(who, from)).body as { message: string };
  return post('/v1/firms', { name: 'Desk', message, signature: await who.signMessage({ message }) }, from);
}
const limits = (signInRequestsPerHour: number, newDesksPerDay: number) =>
  Object.assign(app.settings, { callerLimits: { signInRequestsPerHour, newDesksPerDay } });

beforeEach(async () => {
  const relayer = wallet().address.toLowerCase() as Address;
  const chain = new SimChain(relayer);
  app = simApp(sql, chain, relayer, 100_000);
  await simFirm(sql, addressOf(1));
  await sql`TRUNCATE caller_marks`;
  chain.pass(FINAL_AFTER + 5);
  await readChain(app);
  Object.assign(app.settings, { door: frontDoor(DOOR) });
  server = Fastify();
  registerApi(server, app);
});

it('one caller may only ask to sign in so often, a wrong signature counts as well, and nobody else notices', async () => {
  limits(4, 100);
  const me = wallet();
  const { message } = (await ask(me)).body as { message: string };
  for (let i = 0; i < 3; i++)
    expect((await post('/v1/firms', { name: 'x', message, signature: `0x${'11'.repeat(65)}` })).body.code).toBe(
      'payout_desk.sign_in_invalid',
    );
  const refused = await ask();
  expect(refused.status).toBe(429);
  // The name stands at the top, and where it always was.
  expect(refused.body).toMatchObject({ code: 'payout_desk.too_many_sign_ins', error: { code: 'payout_desk.too_many_sign_ins' } });
  expect((await ask(wallet(), '203.0.113.2')).status).toBe(200);
  // An hour later it is forgotten.
  await sql`UPDATE caller_marks SET at = at - interval '61 minutes'`;
  expect((await ask()).status).toBe(200);
});

it('one caller may only open so many desks in a day; signing in to one that is there is no new desk', async () => {
  limits(1_000, 2);
  const first = wallet();
  expect((await openDesk(first)).body.created).toBe(true);
  expect((await openDesk()).body.created).toBe(true);
  const third = wallet();
  expect(await openDesk(third)).toMatchObject({ status: 429, body: { code: 'payout_desk.too_many_new_desks' } });
  expect((await openDesk(first)).body.created).toBe(false);
  // Nothing of the refused one stays, and from somewhere else it works.
  expect(await sql`SELECT 1 FROM firms WHERE wallet = ${third.address.toLowerCase()}`).toHaveLength(0);
  expect((await openDesk(third, '203.0.113.9')).body.created).toBe(true);
  await sql`UPDATE caller_marks SET at = at - interval '25 hours'`;
  expect((await openDesk()).body.created).toBe(true);
});

it('the front door says who asks, and from anybody else that header counts for nothing', async () => {
  limits(1, 100);
  // Two people behind the door, each with their own hour.
  expect((await ask(wallet(), DOOR, '198.51.100.1')).status).toBe(200);
  expect((await ask(wallet(), DOOR, '198.51.100.2')).status).toBe(200);
  expect((await ask(wallet(), DOOR, '198.51.100.1')).status).toBe(429);
  // What the caller wrote in front of it themselves does not help.
  expect((await ask(wallet(), DOOR, '192.0.2.99, 198.51.100.1')).status).toBe(429);
  // Not through the door: a new name each time, and still the same caller.
  expect((await ask(wallet(), '203.0.113.5', '192.0.2.1')).status).toBe(200);
  expect((await ask(wallet(), '203.0.113.5', '192.0.2.2')).status).toBe(429);
});

it('nothing that leads back to an address is kept, and nothing at all after a day', async () => {
  limits(100, 100);
  await ask();
  const [row] = await sql<{ caller: string }[]>`SELECT caller FROM caller_marks`;
  expect(row!.caller).toMatch(/^[0-9a-f]{64}$/);
  await sql`UPDATE caller_marks SET at = at - interval '25 hours'`;
  await ask(wallet(), '203.0.113.8');
  expect(await sql`SELECT 1 FROM caller_marks`).toHaveLength(1);
});

it('two at the same moment do not both get the last place', async () => {
  limits(3, 100);
  const answers = await Promise.all(Array.from({ length: 8 }, () => ask()));
  expect(answers.filter((a) => a.status === 200)).toHaveLength(3);
});

it("a firm's key works in its own header, because the front door takes the other one away; two different ones are none", async () => {
  limits(100, 100);
  const [one, two] = [(await openDesk()).body.sessionKey as string, (await openDesk()).body.sessionKey as string];
  const read = (headers: Record<string, string>) => server.inject({ method: 'GET', url: '/v1/firm', headers }).then((r) => r.statusCode);
  expect(await read({ 'x-payout-desk-key': one })).toBe(200);
  expect(await read({ authorization: `Bearer ${one}` })).toBe(200);
  expect(await read({ 'x-payout-desk-key': one, authorization: `Bearer ${one}` })).toBe(200);
  expect(await read({ 'x-payout-desk-key': one, authorization: `Bearer ${two}` })).toBe(401);
  expect(await read({ 'x-payout-desk-key': `${one}x` })).toBe(401);
  expect(await read({})).toBe(401);
});

it('what cannot be read, and what is not there, is refused by name as well', async () => {
  expect((await post('/v1/sign-in', { wallet: 'nobody' })).body.code).toBe('payout_desk.input_invalid');
  const nothing = await server.inject({ method: 'GET', url: '/v1/nothing' });
  expect([nothing.statusCode, nothing.json().code]).toEqual([404, 'payout_desk.not_found']);
});

it('wrong approvals count and good ones do not, nor does a node that does not answer', async () => {
  limits(3, 100);
  const [firm, second] = [addressOf(5), addressOf(6)];
  const chain = simOf(app.chain);
  const holder = await simFirm(sql, firm, second);
  await readChain(app);
  const list = { lines: [{ address: addressOf(7), amount: '1', reference: 'one' }] };
  const id = await createPayout(app, { holder, keyed: { key: 'k', hash: 'k' }, input: { title: 'Two approvers', list } });
  await askApproval(app, holder, id);
  const payout = await payoutOf(sql, id);
  const sign = (who: Address, signature: Hex) => post(`/v1/approvals/${payout.approval_code}`, { version: 1, wallet: who, signature });
  const good = signed(
    firm,
    digestOf(toSign(app, { firm: await firmById(sql, holder.firmId), payout, version: await versionOf(sql, id, 1), role: 'firm' })),
  );
  const wrong: Hex = `0x${'22'.repeat(65)}`;

  // The node is down. Refused four times, and nobody has done anything wrong.
  const real = chain.acceptSignature;
  chain.acceptSignature = () => Promise.reject(new Error('503'));
  for (let i = 0; i < 4; i++) expect((await sign(second, wrong)).body.code).toBe('payout_desk.chain_unavailable');
  // The same good one again and again, as somebody sends it who got no answer.
  let asked = 0;
  chain.acceptSignature = (...args) => (asked++, real(...args));
  for (let i = 0; i < 6; i++) expect((await sign(firm, good)).status).toBe(200);
  expect(await sql`SELECT 1 FROM caller_marks WHERE what = 'approval'`).toHaveLength(0);

  // Twelve good ones at the same moment, from an office behind one address: none is called wrong.
  let most = 0;
  let now = 0;
  let came = 0;
  chain.acceptSignature = async (...args) => {
    most = Math.max(most, ++now);
    came++;
    // Each stays until three are in here at once, or nobody else comes. If more were let in, they would all be here by then.
    await until(
      'three at once',
      () => now >= 3 || came === 12,
      (is) => is,
    );
    now--;
    return real(...args);
  };
  const office = await Promise.all(Array.from({ length: 12 }, () => sign(firm, good)));
  expect(office.map((r) => r.status)).toEqual(Array.from({ length: 12 }, () => 200));
  expect(most).toBeLessThanOrEqual(3);
  expect(await sql`SELECT 1 FROM caller_marks WHERE what LIKE 'approval%'`).toHaveLength(0);
  chain.acceptSignature = (...args) => (asked++, real(...args));

  // Ten wrong ones at the same moment: three are looked at, and the others are refused before the node is asked.
  asked = 0;
  const answers = await Promise.all(Array.from({ length: 10 }, () => sign(second, wrong)));
  expect(answers.map((r) => r.body.code).sort()).toEqual([
    ...Array.from({ length: 3 }, () => 'payout_desk.signature_invalid'),
    ...Array.from({ length: 7 }, () => 'payout_desk.too_many_wrong_approvals'),
  ]);
  expect(asked).toBe(3);
  // A sign-in from there still works: that is counted by itself.
  expect((await ask()).status).toBe(200);
});
