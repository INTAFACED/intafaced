import { expect, it } from 'vitest';
import { createEmbeddedWalletApi } from '../../protocol/plain';
import { readWallet, walletTokens, type NodeRead } from './where-it-sits';

// Catches: money that arrived as the token the fast way pays, or on its other network, missing from the wallet and the total.
it('the wallet looks for every coin a withdrawal can arrive as on the network it reads', () => {
  const address = '0x00000000000000000000000000000000000000aa';
  const deposit = { chainId: 421614, token: `0x${'11'.repeat(20)}`, tokenDecimals: 6, address, asset: 'USDC-PERP' };
  const pays = (chainId: number, token: string) => ({ chainId, network: 'TEST chain', token, tokenDecimals: 6 });
  const payouts = [pays(421614, deposit.token), pays(421614, `0x${'22'.repeat(20)}`), pays(84532, `0x${'33'.repeat(20)}`)];
  const on = (chainId: number) =>
    walletTokens(null, { status: 'failed' }, { chainId, deposit, payouts })!.map((token) => [token.symbol, token.address]);
  expect(on(421614)).toEqual([
    ['USDC', deposit.token],
    ['USDC', payouts[1]!.token],
  ]);
  expect(on(84532)).toEqual([['USDC', payouts[2]!.token]]);
});

const OWNER = '0x00000000000000000000000000000000000000aa';
const COINS = Array.from({ length: 8 }, (_, i) => ({ address: i ? `0x${String(i).repeat(40)}` : null, symbol: `C${i}`, decimals: 2 }));
/** What the network says of a coin at block 16. The third one doesn't answer, and of the fifth there is nothing. */
const onChain = (method: string, params: readonly unknown[]): string | null => {
  const [what, at] = params as [string | { to: string; data: string }, string];
  expect(at).toBe('0x10');
  const i = COINS.findIndex((coin) => coin.address === (typeof what === 'string' ? null : what.to));
  expect(method).toBe(i ? 'eth_call' : 'eth_getBalance');
  return i === 2 ? null : i === 4 ? '0x0' : `0x${(100 + i).toString(16)}`;
};
const BLOCK = { number: '0x10', timestamp: '0x6a000000' };

// Catches: a page that asks our service once for every coin, and one silent coin that takes the others with it or stands as zero.
it('asks our service for the block and then for all coins at once, and a coin without an answer is the only one unread', async () => {
  const asked: string[] = [];
  const api = createEmbeddedWalletApi({
    call: async (
      { path }: { path: string },
      input: { method: string; params: unknown[]; reads: { method: string; params: unknown[] }[] },
    ) => {
      asked.push(path);
      if (path === 'embeddedWallet.read') return { ok: true, data: { chainId: 1, result: BLOCK, error: null } };
      const answers = input.reads.map(({ method, params }) => {
        const result = onChain(method, params);
        return result && { result, error: null };
      });
      return { ok: true, data: { chainId: 1, answers } };
    },
  } as never);
  const ours = await readWallet(
    (method, params) => api.read(method, params, 1),
    1,
    OWNER,
    COINS,
    (asks) => api.readAll(asks, 1),
  );
  expect(asked).toEqual(['embeddedWallet.read', 'embeddedWallet.readAll']);
  expect(ours).toMatchObject({ ok: true, block: '16', unread: ['C2'], missed: [COINS[2]!.address] });
  expect(ours.ok && ours.rows.map((row) => `${row.symbol} ${row.amount}`)).toEqual([
    'C0 1',
    'C1 1.01',
    'C3 1.03',
    'C5 1.05',
    'C6 1.06',
    'C7 1.07',
  ]);

  // A wallet in the browser is asked coin by coin, and says the same.
  let questions = 0;
  const browser: NodeRead = async (method, params) => {
    questions += 1;
    const answer = method === 'eth_getBlockByNumber' ? BLOCK : onChain(method, params);
    if (answer === null) throw new Error('no answer');
    return answer;
  };
  expect(await readWallet(browser, 1, OWNER, COINS)).toEqual(ours);
  expect(questions).toBe(9);
});

// Catches: coins that count as zero when the shared question itself gets no answer, and a long list that our service turns away.
it('calls every coin unread when nobody answers, and splits a list that is too long for one question', async () => {
  const sizes: number[] = [];
  const api = createEmbeddedWalletApi({
    call: async (_: unknown, { reads }: { reads: unknown[] }) => {
      sizes.push(reads.length);
      return reads.length === 16
        ? { ok: false }
        : { ok: true, data: { chainId: 1, answers: reads.map(() => ({ result: '0x64', error: null })) } };
    },
  } as never);
  const many = Array.from({ length: 18 }, (_, i) => ({ address: `0x${String(10 + i).repeat(20)}`, symbol: `C${i}`, decimals: 2 }));
  const seen = await readWallet(
    async () => BLOCK,
    1,
    OWNER,
    many,
    (asks) => api.readAll(asks, 1),
  );
  expect(sizes.sort()).toEqual([16, 2]);
  expect(seen.ok && [seen.unread.length, seen.rows.map((row) => row.symbol)]).toEqual([16, ['C16', 'C17']]);
});
