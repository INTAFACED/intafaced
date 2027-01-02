import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localAccount } from '../support/local-chain.js';
import { RpcProxy } from '../support/rpc-proxy.js';
import { newWorld, startAlone } from '../support/side-by-side.js';
import type { TestFirm, World } from '../support/world.js';

/** Alone in its world, because it counts who waits for whom in the database. */
let w: World;
beforeAll(async () => {
  w = await newWorld();
  await startAlone(w);
});
afterAll(() => w?.stop());

describe('somebody who is being shut out at this very moment', () => {
  const someKey = { scope: 'full', revokeOthers: false, days: 30 };
  const lasting = async (firm: { id: string }) => ({
    keys: (await w.sql`SELECT scope FROM firm_keys WHERE firm_id = ${firm.id} AND revoked_at IS NULL`).map((k) => k.scope),
    webhooks: (await w.sql`SELECT url FROM webhook_endpoints WHERE firm_id = ${firm.id} AND removed_at IS NULL`).length,
    payouts: (await w.sql`SELECT 1 FROM payouts WHERE firm_id = ${firm.id} AND state NOT IN ('withdrawn', 'closed')`).length,
  });
  /** Holds something in the database until `meanwhile` is done with all that it has to try. */
  async function while_(hold: (tx: postgres.TransactionSql) => Promise<unknown>, meanwhile: () => Promise<void>): Promise<void> {
    await w.sql.begin(async (tx) => {
      await hold(tx);
      await meanwhile();
    });
  }
  const waiting = async (count: number) =>
    (await w.sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND application_name = 'svc-payout-desk'`).length >= count;

  type Asks = (firm: TestFirm) => Promise<{ status: number }>;
  /** What becomes of a request that comes just when the wallet takes its desk back. It has ended everything there and is not through yet. */
  async function halfWay(asks: Asks, prepares: (firm: TestFirm) => Promise<unknown> = async () => undefined) {
    // Somebody opened it on the word of a node, and prepared a payout there.
    const firm = await w.newFirm();
    await w.sql`UPDATE firms SET signs_itself = false WHERE id = ${firm.id}`;
    const payout = await w.create(firm, w.people(1));
    await prepares(firm);
    const signed = await w.signIn(firm.signers[0]!);
    let [back, asked] = [Promise.resolve({ status: 0 }), Promise.resolve({ status: 0 })];
    // The wallet has ended every key and webhook, and is just withdrawing that payout.
    await while_(
      (tx) => tx`SELECT 1 FROM payouts WHERE id = ${payout.id} FOR UPDATE`,
      async () => {
        back = w.call('POST', '/v1/firms', { body: { name: 'Mine', ...signed } });
        await w.until('the wallet to be half way', () => waiting(1), { mine: false });
        let isAnswered = false;
        asked = asks(firm).finally(() => (isAnswered = true));
        await w.until('the other one to be answered, or to wait', async () => isAnswered || (await waiting(2)), { mine: false });
      },
    );
    expect((await back).status).toBe(200);
    return { answer: await asked, left: await lasting(firm) };
  }
  /** The wallet's own new sign-in, and nothing else. */
  const ONLY_THE_WALLET = { keys: ['session'], webhooks: 0, payouts: 0 };
  const shutOut = { status: 401, body: { error: { code: 'payout_desk.key_invalid' } } };

  it.each<[string, Asks]>([
    ['key', (firm) => w.call('POST', '/v1/keys', { key: firm.key, body: someKey })],
    ['webhook', (firm) => w.call('POST', '/v1/webhooks', { key: firm.key, body: { url: w.firmServer.url('elsewhere') } })],
    [
      'payout',
      (firm) =>
        w.call('POST', '/v1/payouts', {
          key: firm.key,
          idempotencyKey: 'late',
          body: { title: 'Not yours', list: { lines: w.people(2) } },
        }),
    ],
  ])('makes no %s that lasts, when the wallet takes its desk back', async (_what, asks) => {
    const { answer, left } = await halfWay(asks);
    expect(answer).toMatchObject(shutOut);
    expect(left).toEqual(ONLY_THE_WALLET);
  });

  it('brings no withdrawn payout back either', async () => {
    let id = '';
    const { answer, left } = await halfWay(
      (firm) => w.call('POST', `/v1/payouts/${id}/take-up`, { key: firm.key }),
      async (firm) => {
        ({ id } = await w.create(firm, w.people(1)));
        // Only one that was offered for signing can come back. Any other is over for good as soon as it is withdrawn.
        await w.ok('POST', `/v1/payouts/${id}/request`, { key: firm.key, body: { version: 1, acceptWarnings: 0 } });
        await w.ok('POST', `/v1/payouts/${id}/withdraw`, { key: firm.key });
        expect(await w.sql`SELECT state FROM payouts WHERE id = ${id}`).toEqual([{ state: 'withdrawn' }]);
      },
    );
    expect(answer).toMatchObject(shutOut);
    expect(left).toEqual(ONLY_THE_WALLET);
  });

  /** A server whose node calls every signature of the firm's wallet good, asked by a stranger just when the wallet takes its desk back. */
  async function deceived(path: string, settings?: Record<string, unknown>) {
    const proxy = new RpcProxy(w.chain.url);
    await proxy.start();
    const usual = w.server;
    await startAlone(w, { env: { PAYOUT_DESK_RPC_URL: proxy.url } });
    const { server } = w;
    w.server = usual;
    try {
      let [message, id] = ['', ''];
      const { answer, left } = await halfWay(
        () =>
          w.call('POST', path, {
            server,
            body: { ...(settings ? {} : { name: 'Not yours' }), message, signature: `0x${'ab'.repeat(65)}` },
          }),
        async (firm) => {
          const wallet = firm.wallet.toLowerCase().slice(2);
          proxy.rule = ({ method }, raw) => {
            if (!raw.includes(wallet)) return undefined;
            return method === 'eth_getCode' ? 'a contract' : raw.includes('1626ba7e') ? 'good signature' : undefined;
          };
          id = firm.id;
          ({ message } = await w.ok('POST', '/v1/sign-in', { body: { wallet: firm.wallet, ...(settings ? { settings } : {}) } }));
        },
      );
      return { answer, left, firm: (await w.sql`SELECT name, second_approver FROM firms WHERE id = ${id}`)[0] };
    } finally {
      await w.kill(server);
      await proxy.stop();
    }
  }

  it.each([
    ['gets no new sign-in', '/v1/firms', undefined],
    [
      'changes no settings',
      '/v1/firm/settings',
      { name: 'Not yours', secondApprover: localAccount(5).address, maxPerPerson: null, maxPerPayout: null },
    ],
  ])('%s either, when a node calls their signature good', async (_what, path, settings) => {
    const { answer, left, firm } = await deceived(path, settings);
    expect(answer).toMatchObject({ body: { error: { code: 'payout_desk.sign_in_invalid' } } });
    expect(left).toEqual(ONLY_THE_WALLET);
    expect(firm).toEqual({ name: 'Mine', second_approver: null });
  });

  it('a key that was made just before the wallet takes its desk back is ended with the others', async () => {
    const firm = await w.newFirm();
    await w.sql`UPDATE firms SET signs_itself = false WHERE id = ${firm.id}`;
    const signed = await w.signIn(firm.signers[0]!);
    let [back, asked] = [Promise.resolve({ status: 0 }), Promise.resolve({ status: 0 })];
    await while_(
      // Here the key stands still in the middle of being made, and the wallet comes after it.
      (tx) => tx`SELECT 1 FROM firm_keys WHERE firm_id = ${firm.id} FOR UPDATE`,
      async () => {
        asked = w.call('POST', '/v1/keys', { key: firm.key, body: someKey });
        await w.until('the key to be half made', () => waiting(1), { mine: false });
        back = w.call('POST', '/v1/firms', { body: { name: 'Mine', ...signed } });
        await w.until('the wallet to wait for it', () => waiting(2), { mine: false });
      },
    );
    expect([(await asked).status, (await back).status]).toEqual([200, 200]);
    expect(await lasting(firm)).toEqual(ONLY_THE_WALLET);
  });

  it('makes no key after the sign-in it comes from was ended', async () => {
    const firm = await w.newFirm();
    let asked = Promise.resolve({ status: 0 });
    await while_(
      (tx) => tx`UPDATE firm_keys SET revoked_at = now() WHERE firm_id = ${firm.id}`,
      async () => {
        let isAnswered = false;
        asked = w.call('POST', '/v1/keys', { key: firm.key, body: someKey }).finally(() => (isAnswered = true));
        await w.until('it to be answered, or to wait', async () => isAnswered || (await waiting(1)), { mine: false });
      },
    );
    expect(await asked).toMatchObject({ status: 401, body: { error: { code: 'payout_desk.key_invalid' } } });
    expect((await lasting(firm)).keys).toEqual([]);
  });

  it('a sign-in that still counts makes its key as before', async () => {
    const firm = await w.newFirm();
    const { apiKey } = await w.ok('POST', '/v1/keys', { key: firm.key, body: someKey });
    expect((await w.call('GET', '/v1/firm', { key: apiKey })).status).toBe(200);
  });
});
