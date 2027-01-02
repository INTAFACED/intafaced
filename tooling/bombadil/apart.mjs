// What lies in their own wallet on the network where orders from it trade (svc-onchain-desk). Our practice network there gives $10,000 and 6 ETH to whoever
// asks, Home and Money count them, and neither the exchange nor the first chain knows of them. So that network is asked itself.
import { NETWORK } from '../../packages/onchain-desk-contract/src/network.ts';
import { ROOMS } from '../beta/beta-rooms-list.mjs';

const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const [USDC, WETH] = ['USDC', 'WETH'].map((symbol) => NETWORK.tokens.find((one) => one.symbol === symbol).address);
/** Whoever trades with them keeps what they paid. Anybody else they sent a coin to is an account made for one of their own orders, and the page counts it. */
const TRADES = [NETWORK.cow.settlement, NETWORK.cow.vaultRelayer].map((one) => one.toLowerCase());
const word = (address) => address.slice(2).toLowerCase().padStart(64, '0');

/** `node(method, params)` asks the network. Dollars and ETH as the page says them, wrapped or not. */
export async function forOrders(node, owner) {
  const of = async (coin, who) =>
    BigInt((await node('eth_call', [{ to: coin, data: `0x70a08231${word(who)}` }, 'latest'])).replace(/^0x$/, '0x0'));
  const [fuel, sent] = await Promise.all([
    node('eth_getBalance', [owner, 'latest']),
    node('eth_getLogs', [{ address: [USDC, WETH], fromBlock: '0x0', toBlock: 'latest', topics: [TRANSFER, `0x${word(owner)}`] }]),
  ]);
  const accounts = [...new Set(sent.map((one) => `0x${one.topics[2].slice(26)}`.toLowerCase()))].filter((one) => !TRADES.includes(one));
  const all = await Promise.all([owner, ...accounts].map((who) => Promise.all([of(USDC, who), of(WETH, who)])));
  const sum = (i) => all.reduce((n, one) => n + one[i], 0n);
  return { dollars: Number(sum(0)) / 1e6, eth: Number(sum(1) + BigInt(fuel)) / 1e18 };
}

const PORT = ROOMS.find((one) => one.service === 'svc-onchain-desk').practice.port;
const ask = async (method, params) => {
  const res = await fetch(`http://127.0.0.1:${PORT}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(2000),
  });
  const { result, error } = await res.json();
  if (error) throw new Error(`${method}: ${error.message}`);
  return result;
};
/** The same while that network doesn't answer: it begins later than the app and may start again. What it said last stays, and before its first word nothing. */
export const asksForOrders = (owner, node = ask) => {
  let last = { dollars: 0, eth: 0 };
  return async () => (last = await forOrders(node, owner).catch(() => last));
};
