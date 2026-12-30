import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { practiceFees, practiceFromSetting } from './practice.js';

const ETH = 10n ** 18n;
const [ONE, TWO] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`];
let stop = (): void => undefined;
afterEach(() => stop());

/** A node that has these coins, and writes down whom it was told to give some. */
async function node(version: string, coins: Record<string, bigint>) {
  const given: string[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += String(part);
    const { id, method, params } = JSON.parse(body) as { id: number; method: string; params: [string, string] };
    if (method === 'anvil_setBalance') {
      given.push(params[0]);
      coins[params[0]] = BigInt(params[1]);
    }
    const result =
      method === 'web3_clientVersion' ? version : method === 'eth_getBalance' ? `0x${(coins[params[0]] ?? 0n).toString(16)}` : null;
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  stop = () => void server.close();
  return { given, coins, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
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
