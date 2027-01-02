import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { practiceFees, practiceFromSetting, practiceKeyFees } from './practice.js';

const ETH = 10n ** 18n;
const [ONE, TWO] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`];
let stop = (): void => undefined;
afterEach(() => stop());

/** Who sends the coins, and the only one whose own balance may be written over. */
const GIVER = `0x${'d0'.repeat(20)}`;
const HASH = `0x${'a'.repeat(64)}`;
/** A node that has these coins, and writes down to whom some were sent. */
async function node(version: string, coins: Record<string, bigint>) {
  const [given, written]: [string[], string[]] = [[], []];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += String(part);
    const { id, method, params = [] } = JSON.parse(body) as { id: number; method: string; params?: unknown[] };
    const who = typeof params[0] === 'string' ? params[0] : '';
    if (method === 'anvil_setBalance' && who.toLowerCase() !== GIVER) written.push(who);
    if (method === 'eth_sendTransaction') {
      const { from, to, value } = params[0] as { from: string; to: string; value: string };
      if (from.toLowerCase() !== GIVER) throw new Error('somebody else’s coins');
      given.push(to);
      coins[to] = (coins[to] ?? 0n) + BigInt(value);
    }
    const result =
      method === 'web3_clientVersion'
        ? version
        : method === 'eth_chainId'
          ? '0x1'
          : method === 'eth_getBalance'
            ? `0x${(coins[who] ?? 0n).toString(16)}`
            : method === 'eth_blockNumber'
              ? '0x1'
              : method === 'eth_sendTransaction'
                ? HASH
                : method === 'eth_getTransactionReceipt'
                  ? { transactionHash: HASH, status: '0x1', blockNumber: '0x1', blockHash: HASH, logs: [] }
                  : null;
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  stop = () => void server.close();
  return { given, written, coins, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

describe('coins for the network’s fee on a practice network of ours', () => {
  // Catches: somebody whose wallet can pay for nothing, one whose coins are set back, and somebody else’s wallet being filled.
  it('fills every wallet of that person that is empty, and no other', async () => {
    const at = await node('anvil/v1.4.0', { [ONE]: 0n, [TWO]: 5n * ETH });
    const give = practiceFees({ node: at.url, walletsOf: async (who) => (who === 'a' ? [ONE, TWO] : []) });
    await give('b');
    expect(at.given).toEqual([]);
    await give('a');
    await give('a');
    expect(at.given).toEqual([ONE]);
    expect(at.coins).toEqual({ [ONE]: ETH / 100n, [TWO]: 5n * ETH });
  });
  // Catches: a balance that is written over, so that coins lie in somebody's wallet which nobody ever sent, or some are gone that they had.
  it('sends what is missing, and never writes over what lies in somebody’s wallet or under their key', async () => {
    const at = await node('anvil/v1.4.0', { [ONE]: ETH / 1000n, [TWO]: 0n });
    await practiceFees({ node: at.url, walletsOf: async () => [ONE, TWO] })('a');
    expect([at.written, at.given, at.coins]).toEqual([[], [ONE, TWO], { [ONE]: ETH / 100n, [TWO]: ETH / 100n }]);
    at.coins[ONE] = ETH;
    const gives = practiceKeyFees({ node: at.url });
    expect(await gives('a', { chainId: 1, key: getAddress(ONE), costs: 1n })).toBe(ETH);
    expect([at.written, at.given.length, at.coins[ONE]]).toEqual([[], 2, ETH]);
  });
  // Catches: somebody who sends the coins on and opens the page again, for as many as they like, and ten pages at once that each fill it.
  it('fills one person’s wallets a few times a day, one at a time, and everybody else’s all the same', async () => {
    const at = await node('anvil/v1.4.0', {});
    let [now, asked] = [0, 0];
    const give = practiceFees({
      node: at.url,
      now: () => now,
      walletsOf: async (who) => (asked++, who === 'a' ? [ONE, TWO] : [`0x${'3'.repeat(40)}`]),
    });
    await Promise.all(Array.from({ length: 10 }, () => give('a')));
    expect([asked, at.given]).toEqual([1, [ONE, TWO]]);
    for (let i = 0; i < 6; i++) {
      at.coins[ONE] = 0n;
      await give('a');
    }
    expect(at.given).toHaveLength(5);
    await give('b');
    expect(at.given).toHaveLength(6);
    now = 86_400_000;
    await give('a');
    expect(at.given).toHaveLength(7);
  });
  // Catches: a main key that finds nothing for a dear network, coins without end, and any on a network that isn't ours.
  it('gives a main key enough for its stop, a few times a day, and nowhere else', async () => {
    const at = await node('anvil/v1.4.0', {});
    let now = 0;
    const give = practiceKeyFees({ node: at.url, now: () => now });
    const of = { chainId: 1, key: getAddress(ONE), costs: 1n };
    expect(await give('a', of)).toBe(ETH / 100n);
    expect(await give('a', { ...of, costs: ETH / 100n })).toBe((ETH / 100n) * 8n);
    expect(await give('a', { ...of, chainId: 2 })).toBeNull();
    const gone = () => void (at.coins[ONE] = 0n);
    for (let i = 0; i < 3; i++) expect((gone(), await give('a', of))).not.toBeNull();
    gone();
    expect(await give('a', of)).toBeNull();
    expect(await give('b', of)).not.toBeNull();
    now = 86_400_000;
    gone();
    expect(await give('a', of)).not.toBeNull();
    expect(at.given).toHaveLength(7);
    stop();
    const real = await node('Geth/v1.14.0', {});
    await expect(practiceKeyFees({ node: real.url })('a', of)).rejects.toThrow('no practice network');
    expect(real.given).toEqual([]);
  });
  // Catches: a few pages that ask for the same stop at once and use up what there is for the day.
  it('gives a main key its coins once for however many ask at the same time', async () => {
    const at = await node('anvil/v1.4.0', {});
    const give = practiceKeyFees({ node: at.url });
    const of = { chainId: 1, key: getAddress(ONE), costs: 1n };
    expect(await Promise.all(Array.from({ length: 6 }, () => give('a', of)))).toEqual(Array(6).fill(ETH / 100n));
    expect(at.given).toHaveLength(1);
    expect(await give('a', { ...of, key: getAddress(TWO) })).toBe(ETH / 100n);
    at.coins[ONE] = 0n;
    expect(await give('b', of)).toBe(ETH / 100n);
    expect(at.given).toHaveLength(3);
  });
  // Catches: this trying to make coins on a network that isn't ours.
  it('gives nothing on any other network, and doesn’t start with one', async () => {
    const at = await node('Geth/v1.14.0', {});
    await expect(practiceFees({ node: at.url, walletsOf: async () => [ONE] })('a')).rejects.toThrow('no practice network');
    expect(at.given).toEqual([]);
    expect(practiceFromSetting(undefined, 'https://sepolia.base.org')).toBe(false);
    expect(practiceFromSetting('on', 'http://127.0.0.1:8545')).toBe(true);
    expect(() => practiceFromSetting('on', 'https://sepolia.base.org')).toThrow('Refusing to boot');
  });
});
