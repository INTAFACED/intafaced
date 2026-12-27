import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { RpcProxy } from '../support/rpc-proxy.js';
import { World } from '../support/world.js';

/** A round of several steps that stops between two of them, with the real server: what it says about itself, and what it refuses. */
let w: World;
let proxy: RpcProxy;
beforeAll(async () => {
  w = await World.create(inject('postgres'));
  proxy = new RpcProxy(w.chain.url);
  await proxy.start();
});
afterAll(async () => {
  await w?.stop();
  await proxy?.stop();
});

it('the newest block is replaced, and the second step has no answer: not ready until our picture is whole, and nothing is asked for', async () => {
  const { client } = w.chain;
  await client.mine({ blocks: 40, interval: 2 });
  // One block for each question about logs, so ten in one step, and "paid" after more blocks than that.
  await w.start({ env: { PAYOUT_DESK_RPC_URL: proxy.url, PAYOUT_DESK_LOG_RANGE: '1', PAYOUT_DESK_PAID_AFTER_SECONDS: '25' } });
  const firm = await w.newFirm();
  const draft = await w.create(firm, w.people(1));
  await client.mine({ blocks: 30, interval: 2 });
  const ready = async () => (await w.call('GET', '/ready')).status;
  const whole = async () => (await w.sql<{ whole: boolean }[]>`SELECT whole FROM scan_cursor`)[0]!.whole;
  const request = () =>
    w.call('POST', `/v1/payouts/${draft.id}/request`, { key: firm.key, body: { version: 1, acceptWarnings: draft.warnings } });
  // Up to the newest block, and not between two steps of the round that gets there.
  const tip = await client.getBlockNumber();
  await w.until(
    'that it is up to date',
    async () => {
      const [cursor] = await w.sql<{ head_number: string; whole: boolean }[]>`SELECT head_number, whole FROM scan_cursor`;
      return BigInt(cursor!.head_number) === tip && cursor!.whole && (await ready()) === 200;
    },
    { mine: false },
  );

  proxy.rule = (call) =>
    call.method === 'eth_getLogs' && BigInt((call.params[0] as { fromBlock: string }).fromBlock) > tip - 3n ? 'fail' : undefined;
  await client.request({ method: 'anvil_reorg' as never, params: [1, []] as never });
  await client.mine({ blocks: 1, interval: 2 });
  await w.until('a round that stops half-way', async () => !(await whole()), { mine: false });
  expect(await ready()).toBe(503);
  const refused = await request();
  expect([refused.status, refused.body.error?.code]).toEqual([503, 'payout_desk.not_up_to_date']);

  // The node answers again, and there is no newer block.
  proxy.rule = () => undefined;
  await w.until('that it is whole again', async () => (await ready()) === 200, { mine: false });
  expect(await whole()).toBe(true);
  expect((await request()).status).toBe(200);
  await w.kill();
});
