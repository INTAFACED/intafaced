import { tool } from './stack.mjs';

export const CHAIN_ID = 84532;
/** TEST USD, the stack's TEST dollar token. */
export const TOKEN_USD = { address: '0x000000000000000000000000000000000000d011', name: 'TEST USD', decimals: 6 };
/** TEST USDC, the chain's dollar coin Money values at one dollar (seed-test-chain.ts TEST_TOKENS.USDC); `usdc` funds 25. */
export const TOKEN_USDC = { address: '0x0000000000000000000000000000000000005dc0', name: 'TEST USDC', decimals: 6 };

/** The stack's TEST chain: `{ chain: 'running', gate, gateUrl }` or `{ chain: 'absent' }` (no anvil on this stack). */
export function testChain() {
  return JSON.parse(tool('local-test-chain.mjs', 'status'));
}

/** The TEST chain's own figure: `token`'s balance of `address`, in its smallest unit. */
export async function chainBalance(token, address) {
  const data = `0x70a08231${address.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`;
  const res = await fetch(testChain().gateUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data }, 'latest'] }),
  });
  return BigInt((await res.json()).result);
}

/**
 * Funds `address` on the TEST chain (TEST ETH for gas, 10,000 TEST Token A and B); refuses by name with no chain.
 * `stable` funds 100 TEST USD only and sets its TEST ETH to zero; `plain` adds 10,000 TEST Token C, the token with no
 * permit; `usdc` adds 25 TEST USDC and nothing else.
 */
export function fundOnTestChain(address, kind) {
  return kind ? tool('local-test-chain.mjs', 'fund', address, kind) : tool('local-test-chain.mjs', 'fund', address);
}
