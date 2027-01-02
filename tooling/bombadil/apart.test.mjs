// What lies in the wallet for orders from it. `node --test tooling/bombadil/apart.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asksForOrders, forOrders } from './apart.mjs';

const [ME, ORDER, SETTLES] = ['0x' + 'a'.repeat(40), '0x' + 'b'.repeat(40), '0x9008D19f58AAbD9eD0D60971565AA8510560ab41'];
const word = (address) => address.slice(2).toLowerCase().padStart(64, '0');
const hex = (n) => `0x${BigInt(n).toString(16)}`;
/** A network on which each holds dollars and wrapped ETH, and `sentTo` says where theirs went. */
const network =
  (holds, sentTo = []) =>
  async (method, params) => {
    if (method === 'eth_getBalance') return hex(1e18);
    if (method === 'eth_getLogs') return sentTo.map((to) => ({ topics: ['', '', `0x${word(to)}`] }));
    const [dollars, eth] = holds[`0x${params[0].data.slice(-40)}`] ?? [0, 0];
    return params[0].to.startsWith('0x1c7D') ? hex(dollars * 1e6) : hex(eth * 1e18);
  };

// Catches: the false alarms of the night of 2 January, $28,000 of test coins that the page counted and the judge didn't know.
test('the test coins there are ten thousand dollars and six ETH', async () => {
  assert.deepEqual(await forOrders(network({ [ME]: [10_000, 5] }), ME), { dollars: 10_000, eth: 6 });
});
test('what an account of their own order holds is still theirs, and what was paid in a trade is not', async () => {
  const node = network({ [ME]: [9000, 5], [ORDER]: [600, 0], [SETTLES.toLowerCase()]: [400, 0] }, [ORDER, SETTLES, ORDER]);
  assert.deepEqual(await forOrders(node, ME), { dollars: 9600, eth: 6 });
});
test('while the network is silent its last word stays', async () => {
  let up = false;
  const node = (...asked) => (up ? network({ [ME]: [10_000, 5] })(...asked) : Promise.reject(new Error('silent')));
  const asks = asksForOrders(ME, node);
  assert.deepEqual(await asks(), { dollars: 0, eth: 0 });
  up = true;
  await asks();
  up = false;
  assert.deepEqual(await asks(), { dollars: 10_000, eth: 6 });
});
