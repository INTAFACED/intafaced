import { formatEther } from 'viem';
import { expect } from './journey.mjs';
import { TOKEN_USD, testChain } from './dex.mjs';
import { GATE_URL } from '../../../../tooling/scripts/local-test-facts.mjs';

// What the journeys read and steer on the stack's TEST chain node itself, never through INTAFACED.

const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

/** One call to the stack's TEST chain node. */
export async function chainRpc(method, params = []) {
  const res = await fetch(testChain().gateUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const body = await res.json();
  if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
  return body.result;
}

/** Mines `n` empty blocks on the stack's TEST chain (`evm_mine`, the TEST chain's own control). */
export async function mineBlocks(n) {
  for (let i = 0; i < n; i += 1) {
    const res = await fetch(testChain().gateUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'evm_mine', params: [] }),
    });
    const body = await res.json();
    if (body.error) throw new Error(`evm_mine: ${JSON.stringify(body.error)}`);
  }
}

/** Does `work` while the TEST chain puts nothing into a block, as a crowded network does, and lets it go on as the stack started it (`chainBlockSeconds`). */
export async function whileNothingIsMined(work) {
  await chainRpc('evm_setIntervalMining', [0]);
  try {
    await work();
  } finally {
    await chainRpc('evm_setIntervalMining', [Number(process.env.LOCAL_STACK_CHAIN_BLOCK_SECONDS ?? 5)]);
    await mineBlocks(4);
  }
}

/** TEST USD (base units) `address` holds on the TEST chain, read from the node itself. */
export async function chainUsd(address) {
  const res = await fetch(GATE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to: TOKEN_USD.address, data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, '0')}` }, 'latest'],
    }),
  });
  return BigInt((await res.json()).result);
}

/** The TEST chain's own receipt of `txHash`: the token transfers it made, as { token, to, value } (read from the chain). */
export async function chainTransfers(txHash) {
  const res = await fetch(GATE_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [txHash] }),
  });
  const receipt = (await res.json()).result;
  expect(receipt, `the TEST chain has a receipt for ${txHash}`).toBeTruthy();
  expect(receipt.status).toBe('0x1');
  return receipt.logs
    .filter((l) => l.topics[0] === TRANSFER_TOPIC)
    .map((l) => ({ token: l.address.toLowerCase(), to: `0x${l.topics[2].slice(26)}`, value: BigInt(l.data) }));
}

/**
 * What the network took from `sender` for `txHash`, in ETH to the last digit: what their balance lost in its block, so never our own sum of a receipt.
 * Only for a transaction that carries no ETH and is the sender's only one in its block.
 */
export async function chainFee(sender, txHash) {
  const { blockNumber } = await chainRpc('eth_getTransactionReceipt', [txHash]);
  const at = async (method, block) => BigInt(await chainRpc(method, [sender, `0x${block.toString(16)}`]));
  const block = BigInt(blockNumber);
  expect((await at('eth_getTransactionCount', block)) - (await at('eth_getTransactionCount', block - 1n))).toBe(1n);
  const paid = (await at('eth_getBalance', block - 1n)) - (await at('eth_getBalance', block));
  expect(paid, 'the network took a fee').toBeGreaterThan(0n);
  return formatEther(paid);
}
