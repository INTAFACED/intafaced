/**
 * What the beta's guests do: a firm with nothing but a wallet made in the page pays people, on the network and the service as
 * tooling/beta/beta-rooms.mjs starts them. It needs Anvil, so CI doesn't run it: `pnpm test:practice`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { freePort, throughout, until } from '@intafaced/feature-test-kit';
import type { Approval, Payout, Receipt, TypedData } from '@intafaced/payout-desk-contract';
import { createPublicClient, http } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { furnish, startAnvil } from '../support/local-chain.js';
import { migrate, ServerProcess } from '../support/world.js';

const folder = mkdtempSync(join(tmpdir(), 'payout-desk-keys-'));
const keys = join(folder, 'keys.json');
let databaseUrl = '';
let network: ChildProcess | undefined;
let service!: ServerProcess;

async function startNetwork(): Promise<{ epoch: string; contract: string; url: string }> {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'test/practice-chain/server.ts'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    env: { ...process.env, PRACTICE_PORT: String(port), PRACTICE_KEEP: join(folder, 'chain'), PRACTICE_ANVIL_IMAGE: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
    // A group of its own, so that Anvil dies in the same moment.
    detached: true,
  });
  let said = '';
  network = child;
  child.stdout.setEncoding('utf8').on('data', (text: string) => (said += text));
  const line = await until('the practice network', async () => /^READY (.+)$/m.exec(said)?.[1], {
    good: (x) => x !== undefined,
    seconds: 180,
  });
  const { epoch, PAYOUT_DESK_CONTRACT: contract } = JSON.parse(line ?? '') as Record<string, string>;
  return { epoch: epoch ?? '', contract: contract ?? '', url: `http://127.0.0.1:${port}` };
}
async function start() {
  const { epoch, contract, url } = await startNetwork();
  service = await ServerProcess.start({
    APP_ENV: 'dev',
    DATABASE_URL: databaseUrl,
    PAYOUT_DESK_PRACTICE: 'on',
    PAYOUT_DESK_RPC_URL: url,
    PAYOUT_DESK_CONTRACT: contract,
    PAYOUT_DESK_MAX_PEOPLE: '50',
    PAYOUT_DESK_MAX_USDC_PER_PERSON: '500',
    PAYOUT_DESK_MAX_USDC_PER_PAYOUT: '5000',
    PAYOUT_DESK_PAID_AFTER_SECONDS: '10',
    PAYOUT_DESK_TEST_FINAL_SECONDS: '30',
    PAYOUT_DESK_SIGN_IN_REQUESTS_PER_HOUR: '100',
    PAYOUT_DESK_NEW_DESKS_PER_DAY: '20',
    PAYOUT_DESK_SECRET_FILE: keys,
    PAYOUT_DESK_RELAYER_KEY_FILE: keys,
    PAYOUT_DESK_RELAY_MAX_GAS: '15000000',
    PAYOUT_DESK_RELAY_MAX_ETH_PER_DAY: '10',
    PAYOUT_DESK_RELAY_MAX_ETH_PER_FIRM_PER_DAY: '1',
    PAYOUT_DESK_POLL_MS: '1000',
  });
  return { epoch, url };
}
/** As the box can lose them: at once, and in the middle of whatever they do. */
async function crash(): Promise<void> {
  // The first one of a run finds nothing yet.
  const running = network;
  if (running === undefined) return;
  if (running.exitCode === null && running.signalCode === null && running.pid !== undefined) {
    const gone = new Promise((resolve) => running.once('exit', resolve));
    process.kill(-running.pid, 'SIGKILL');
    await gone;
  }
  await service.kill();
}

beforeAll(async () => {
  writeFileSync(keys, JSON.stringify({ serverSecret: randomBytes(32).toString('hex'), payout_relayer: generatePrivateKey() }));
  databaseUrl = inject('postgres');
  await migrate(databaseUrl);
});
afterAll(async () => {
  await crash();
  rmSync(folder, { recursive: true, force: true });
});

const call = async <T>(method: 'GET' | 'POST', path: string, { body, key, once }: { body?: unknown; key?: string; once?: string } = {}) => {
  const answer = await fetch(service.url + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(once ? { 'idempotency-key': once } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: answer.status, body: (await answer.json()) as T };
};
const ok = async <T>(...asked: Parameters<typeof call>): Promise<T> => {
  const { status, body } = await call<T>(...asked);
  if (status !== 200) throw new Error(`${asked[1]}: ${status} ${JSON.stringify(body)}`);
  return body;
};

class Firm {
  readonly wallet = privateKeyToAccount(generatePrivateKey());
  key = '';
  async signIn(): Promise<this> {
    const { message } = await ok<{ message: string }>('POST', '/v1/sign-in', { body: { wallet: this.wallet.address } });
    const signature = await this.wallet.signMessage({ message });
    this.key = (await ok<{ sessionKey: string }>('POST', '/v1/firms', { body: { name: 'Practice', message, signature } })).sessionKey;
    return this;
  }
  read = (id: string) => ok<Payout>('GET', `/v1/payouts/${id}`, { key: this.key });
  async ask(amounts: readonly string[], once: string): Promise<{ payout: Payout; code: string }> {
    const lines = amounts.map((amount) => ({ address: `0x${randomBytes(20).toString('hex')}`, amount }));
    const made = await ok<Payout>('POST', '/v1/payouts', { key: this.key, once, body: { title: once, list: { lines } } });
    const body = { version: made.version, acceptWarnings: made.warnings };
    const payout = await ok<Payout>('POST', `/v1/payouts/${made.id}/request`, { key: this.key, body });
    return { payout, code: payout.approveUrl?.split('/').at(-1) ?? '' };
  }
  async approve(code: string): Promise<void> {
    const seen = await ok<Approval>('GET', `/v1/approvals/${code}`);
    const data: TypedData | undefined = seen.toSign[0]?.typedData;
    const signature = await this.wallet.signTypedData(data as never);
    await ok('POST', `/v1/approvals/${code}`, { body: { version: seen.payout.version, wallet: this.wallet.address, signature } });
  }
  paid = (id: string) =>
    until('the payout to be paid', () => this.read(id), { good: (p) => p.state === 'paid', seconds: 120, told: () => service.output });
  holds = async (code: string) => (await ok<Approval>('GET', `/v1/approvals/${code}`)).walletHolds;
}

it('a firm with a wallet made in the page pays its people once, and all of it is still there after a crash', async () => {
  const { epoch, url } = await start();
  const firm = await new Firm().signIn();
  const first = await firm.ask(['420.50', '180.25', '75.10'], 'first');
  await until('the money that is not real', () => firm.holds(first.code), { good: (x) => x === '10000', seconds: 60 });
  await firm.approve(first.code);
  const paid = await firm.paid(first.payout.id);
  expect(paid).toMatchObject({ result: { paid: '675.85', paidPeople: 3, returnedPeople: 0 } });
  const page = await (await fetch(paid.transaction?.url.replace(/^.*(?=\/practice)/, service.url) ?? '')).text();
  for (const amount of ['675.85', '420.5', '180.25', '75.1']) expect(page).toContain(`>${amount}<`);
  // The whole of it opens only with the desk's own link. Whoever is paid gets a page with their payment and nothing of the others.
  const whole = `${service.url}/practice/tx/${paid.transaction?.hash}`;
  for (const at of [whole, `${whole}?seen=`, `${whole}?seen=${'A'.repeat(32)}`]) expect((await fetch(at)).status, at).toBe(404);
  const code = paid.lines[1]?.receiptUrl?.split('/').at(-1) ?? '';
  const receipt = await ok<Receipt>('GET', `/v1/receipts/${code}`);
  const own = await (await fetch(receipt.proofUrl?.replace(/^.*(?=\/practice)/, service.url) ?? '')).text();
  expect(own).toContain('>180.25<');
  for (const said of [own, JSON.stringify(receipt)].map((t) => t.toLowerCase()))
    for (const secret of ['675.85', '420.5', '75.1', paid.transaction?.hash, paid.lines[0]?.address, paid.lines[2]?.address])
      expect(said).not.toContain(secret?.toLowerCase());

  // After some days in use what it holds is larger than what one request to it may be by itself, and all of it has to come back.
  await Promise.all(
    [...Array(60)].map(async () => {
      const [address, code] = [20, 24_000].map((n) => `0x${randomBytes(n).toString('hex')}`);
      const answer = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'anvil_setCode', params: [address, code] }),
      });
      expect(await answer.json()).toMatchObject({ result: null });
    }),
  );
  await until('it to be written down', () => statSync(join(folder, 'chain')).size, { good: (n) => n > 2.5 * 1024 ** 2, seconds: 120 });

  // Approved, and gone in the same moment: whatever the network had of it by then, these people are paid once.
  const second = await firm.ask(['400', '99.999999'], 'second');
  await firm.approve(second.code);
  await crash();
  expect((await start()).epoch, 'the same network goes on').toBe(epoch);
  await firm.signIn();
  expect(await firm.read(first.payout.id)).toMatchObject({ state: 'paid', transaction: { hash: paid.transaction?.hash } });
  await firm.paid(second.payout.id);
  expect(await firm.holds(second.code)).toBe('8824.150001');

  // Somebody else has a wallet, a desk and money of their own, and sees nothing of this one.
  const other = await new Firm().signIn();
  expect(await ok('GET', '/v1/payouts', { key: other.key })).toEqual({ payouts: [] });
  expect((await call('GET', `/v1/payouts/${first.payout.id}`, { key: other.key })).status).toBe(404);
  // What the network can do for us, nobody can ask for from outside.
  for (const path of ['/practice/tx/0x12', '/practice/payment/nobody', '/practice', '/practice/fund', '/practice/mint'])
    expect((await fetch(service.url + path)).status, path).toBe(404);
}, 600_000);

it('a file that cannot be read is set aside, and another network begins under another name', async () => {
  await crash();
  const before = Date.now();
  writeFileSync(join(folder, 'chain'), '{"epoch":"1","contr');
  const { epoch } = await startNetwork();
  expect(Number(epoch)).toBeGreaterThanOrEqual(before);
}, 300_000);

// Catches: a network that ends itself for good once all it holds is more than 10 MB, because nobody reads such an answer to its end.
it('a network with more than 10 MB to keep goes on, and comes back after a crash', async () => {
  await crash();
  const { url } = await startNetwork();
  const ask = async (method: string, ...params: unknown[]): Promise<unknown> => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    return ((await answer.json()) as { result: unknown }).result;
  };
  // Noise, because what it holds is packed.
  const account = (n: number) => `0x${String(n).padStart(40, '7')}`;
  for (let n = 1; n <= 13; n++) await ask('anvil_setCode', account(n), `0x${randomBytes(500_000).toString('hex')}`);
  await until('a block after that, kept', async () => statSync(join(folder, 'chain')).size, { good: (n) => n > 10_485_760, seconds: 90 });
  await crash();

  const again = await startNetwork();
  expect(again.url).toBeDefined();
  expect(String(await ask('eth_getCode', account(1), 'latest'))).toHaveLength(1_000_002);
}, 300_000);

it('a network that was away tells the right time again, so the service is ready all through a quiet minute', async () => {
  await crash();
  // What was kept ten minutes ago, as after a night with some restarts.
  const old = await startAnvil({
    port: await freePort(),
    finalAfter: 20,
    more: ['--timestamp', String(Math.floor(Date.now() / 1000) - 600)],
  });
  const { contract } = await furnish(old.client);
  await old.client.mine({ blocks: 25 });
  const state = await old.client.request({ method: 'anvil_dumpState' } as never);
  const at = { epoch: '600', contract, block: Number(await old.client.getBlockNumber({ cacheTime: 0 })) };
  await old.stop();
  writeFileSync(join(folder, 'chain'), JSON.stringify({ ...at, state }));
  await migrate(databaseUrl);

  const { epoch, url } = await start();
  expect(epoch, 'what was kept goes on').toBe(at.epoch);
  const network = createPublicClient({ transport: http(url) });
  await until('the service to be ready', async () => (await call('GET', '/ready')).status, { good: (s) => s === 200, seconds: 60 });
  // Its blocks come every two seconds for a minute, and then one a minute: long enough to see two of those.
  const ages = await throughout(
    200_000,
    async () => {
      const age = Date.now() / 1000 - Number((await network.getBlock()).timestamp);
      const { status, body } = await call('GET', '/ready');
      expect(status, `${JSON.stringify(body)}, the newest block is ${Math.round(age)} seconds old`).toBe(200);
      return age;
    },
    1_000,
  );
  const oldest = Math.max(...ages);
  // It was really quiet, and no block was older than the time between two of them.
  expect(oldest).toBeGreaterThan(50);
  expect(oldest).toBeLessThan(75);
}, 600_000);
