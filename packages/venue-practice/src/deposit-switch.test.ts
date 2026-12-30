import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { encodeFunctionData, keccak256, pad, parseAbiItem, toHex } from 'viem';
import { startChainDeposits } from '@intafaced/venue-sim';
import { freshFiles } from './fresh-file.testkit.js';
import { a, market, money, person, send, world as worldIn, type Person, type World } from './practice.testkit.js';

/**
 * The TEST chain as the stack runs it: a payment waits for the next block, and the exchange wants three of them. Whoever pays has the dollars gone from
 * their wallet long before the exchange has looked.
 */
const address = (n: number) => toHex(n, { size: 20 });
const route = { chainId: 84_532, token: address(20), tokenDecimals: 6, address: address(21), asset: 'USDC', confirmations: 3 };
interface Log {
  readonly from: string;
  readonly units: bigint;
  readonly block: number;
  readonly hash: string;
}
const freshFile = freshFiles();
const closing: (() => void)[] = [];
afterEach(() => {
  for (const close of closing.splice(0)) close();
});

async function chain() {
  const state = { head: 10, answers: true, onHead: null as null | (() => void) };
  const [logs, pool] = [[] as Log[], [] as Omit<Log, 'block'>[]];
  let sent = 0;
  const mine = (blocks = 1) => {
    for (let i = 0; i < blocks; i += 1) {
      state.head += 1;
      logs.push(...pool.splice(0).map((one) => ({ ...one, block: state.head })));
    }
  };
  const answer = (method: string, [asked]: { fromBlock: string; toBlock: string }[]) => {
    if (method === 'eth_chainId') return toHex(route.chainId);
    if (method === 'web3_clientVersion') return 'anvil/v1';
    if (method === 'eth_blockNumber') {
      const now = toHex(state.head);
      state.onHead?.();
      return now;
    }
    if (method === 'txpool_content') {
      const input = (units: bigint) =>
        encodeFunctionData({
          abi: [parseAbiItem('function transfer(address to, uint256 value)')],
          args: [route.address, units],
        });
      const pending = Object.fromEntries(pool.map(({ from, units }) => [from, { 0: { from, to: route.token, input: input(units) } }]));
      return { pending, queued: {} };
    }
    if (method === 'eth_getLogs')
      return logs
        .filter(({ block }) => block >= Number(asked!.fromBlock) && block <= Number(asked!.toBlock))
        .map(({ from, units, block, hash }) => ({
          address: route.token,
          topics: [keccak256(toHex('Transfer(address,address,uint256)')), pad(from as `0x${string}`), pad(route.address)],
          data: toHex(units, { size: 32 }),
          blockNumber: toHex(block),
          transactionHash: hash,
          logIndex: '0x0',
          removed: false,
        }));
    return true;
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { id, method, params } = JSON.parse(body);
    if (!state.answers) return void res.end(JSON.stringify({ id, jsonrpc: '2.0', error: { code: -32602, message: 'away' } }));
    res.end(JSON.stringify({ id, jsonrpc: '2.0', result: answer(method, params ?? []) }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  closing.push(() => server.close());
  return {
    state,
    mine,
    pays(who: Person, dollars: number) {
      pool.push({ from: who.wallet.address.toLowerCase(), units: BigInt(dollars) * 10n ** 6n, hash: toHex(++sent, { size: 32 }) });
    },
    rpcUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  };
}
/** The watcher looks once when it starts, and then not for an hour: so what is found, is found because somebody asked. */
async function world() {
  const [w, c] = [worldIn({ path: freshFile() }), await chain()];
  w.live('BTC', { bid: '99990', ask: '100010', mark: '100000' });
  closing.push(await startChainDeposits({ sim: w.venue, route, rpcUrl: c.rpcUrl, intervalMs: 3_600_000 }));
  return { w, c };
}
const seen = async (w: World, who: Person) => (await w.venue.practiceRuns(who.account)).value;
const begins = async (w: World, who: Person, turn: string) => (await w.venue.startRun(who.account, { turn, start: a('100000') })).value;
const trades = async (w: World, who: Person) => {
  await send(w, who, market('buy', { amount: '0.1', price: '101000' }));
  await send(w, who, market('sell', { amount: '0.1', price: '99000', reduceOnly: true }));
};
const came = async (w: World, who: Person) => (await w.venue.arrivals(who.account)).value.map(({ amount }) => amount);

describe('a deposit that is under way while another account takes the place of the one it was sent to', () => {
  // Catches: dollars gone from the wallet that land on the account that came after, because the exchange hadn't looked at the chain yet.
  it.each([
    ['sent, and in no block yet', 0],
    ['in a block that nobody has read', 1],
  ])('holds a fresh start back while it is %s, and is credited once to the account it was sent to', async (_, blocks) => {
    const { w, c } = await world();
    const who = person(`under-way-${blocks}`);
    await trades(w, who);
    const [first, had] = [await seen(w, who), await money(w, who)];
    // nothing here has noticed it, so the page offers the fresh start
    c.pays(who, 6);
    c.mine(blocks);
    expect((await seen(w, who)).holds).toBe(null);
    for (const press of [0, 1]) {
      expect(await begins(w, who, first.turn), `press ${press}`).toMatchObject({ stands: first.stands, refused: 'money_on_its_way' });
    }
    expect(await money(w, who)).toBe(had);

    c.mine(3);
    const next = await begins(w, who, first.turn);
    const worth = a(had) + a('6');
    expect(next).toMatchObject({ refused: null, now: { worth: a('100000') }, kept: [{ run: first.stands, worth }] });
    expect([await money(w, who), await came(w, who)]).toEqual(['100000', []]);

    // the way back is held the same way, and each account keeps what was sent to it
    c.pays(who, 7);
    const back = async () => (await w.venue.bringRunBack(who.account, { turn: next.turn, run: first.stands })).value;
    expect(await back()).toMatchObject({ stands: next.stands, refused: 'money_on_its_way' });
    c.mine(4);
    expect(await back()).toMatchObject({ stands: first.stands, refused: null, now: { worth }, kept: [{ worth: a('100007') }] });
    expect(await came(w, who)).toEqual([a('6')]);
  });

  // Catches: one person's deposit that holds back everybody.
  it('holds back nobody else', async () => {
    const { w, c } = await world();
    const [ann, ben] = [person('ann'), person('ben')];
    const his = await seen(w, ben);
    await seen(w, ann);
    c.pays(ann, 6);
    expect(await begins(w, ben, his.turn)).toMatchObject({ refused: null, now: { worth: a('100000') } });
  });

  // Catches: a chain that can't be read taken for one with nothing on it.
  it('leaves everything as it is while nobody can say, and goes on once somebody can', async () => {
    const { w, c } = await world();
    const who = person('away');
    await trades(w, who);
    const first = await seen(w, who);
    c.pays(who, 6);
    c.mine(4);
    c.state.answers = false;
    await expect(begins(w, who, first.turn)).rejects.toMatchObject({ refusal: { code: 'venue_down' } });
    expect((await seen(w, who)).turn).toBe(first.turn);
    c.state.answers = true;
    expect(await begins(w, who, first.turn)).toMatchObject({ refused: null, kept: [{ run: first.stands }] });
    expect(await came(w, who)).toEqual([]);
  });

  // Catches: a payment that gets into a block between the look at what waits and the look at the blocks, and is in neither.
  it('misses none that gets into a block while it looks, also for two presses at once', async () => {
    const { w, c } = await world();
    const who = person('between');
    await trades(w, who);
    const [first, had] = [await seen(w, who), await money(w, who)];
    c.pays(who, 6);
    c.state.onHead = () => c.mine();
    const both = await Promise.all([begins(w, who, first.turn), begins(w, who, first.turn)]);
    expect(both).toMatchObject([{ refused: 'money_on_its_way' }, { refused: 'money_on_its_way' }]);
    c.state.onHead = null;
    c.mine(3);
    const [one, two] = await Promise.all([begins(w, who, first.turn), begins(w, who, first.turn)]);
    expect(two).toMatchObject({ stands: one.stands, refused: null, kept: [{ run: first.stands, worth: a(had) + a('6') }] });
  });
});
