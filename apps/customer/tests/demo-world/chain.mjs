import { privateKeyToAccount } from 'viem/accounts';
import { DEMO_DEPOSIT_ROUTE, DEMO_GAS_ETH, demoWalletKey } from './seed.mjs';
import { DEMO_USDC, DEMO_WALLET_USDC } from './wallet.mjs';

const DEMO_GAS_WEI = BigInt(DEMO_GAS_ETH * 1000) * 10n ** 15n;
const DEMO_BLOCK = 98_765_432n;

const BALANCE_OF = '0x70a08231';

const hex = (v) => `0x${BigInt(v).toString(16)}`;
const refused = (code, message) => ({ error: { code, message } });

export function demoChain(method, params = [], { chainId, now }) {
  const owner = privateKeyToAccount(demoWalletKey()).address.toLowerCase();
  const block = {
    number: hex(DEMO_BLOCK),
    timestamp: hex(Math.floor(now / 1000)),
    hash: `0x${'d'.repeat(64)}`,
    parentHash: `0x${'c'.repeat(64)}`,
    transactions: [],
  };
  switch (method) {
    case 'eth_chainId':
      return { result: hex(chainId) };
    case 'eth_blockNumber':
      return { result: block.number };
    case 'eth_getBlockByNumber':
      return { result: block };
    case 'eth_getBalance':
      return { result: hex(String(params[0]).toLowerCase() === owner ? DEMO_GAS_WEI : 0n) };
    case 'eth_gasPrice':
      return { result: hex(100_000_000n) };
    case 'eth_estimateGas':
      return { result: hex(55_000n) };
    case 'eth_call':
      if (String(params[0]?.to).toLowerCase() === DEMO_DEPOSIT_ROUTE.token && String(params[0]?.data).startsWith(BALANCE_OF))
        return {
          result: `0x${(String(params[0].data).toLowerCase().endsWith(owner.slice(2)) ? DEMO_WALLET_USDC : 0n).toString(16).padStart(64, '0')}`,
        };
      if (String(params[0]?.to).toLowerCase() === DEMO_USDC) return { result: `0x${DEMO_WALLET_USDC.toString(16).padStart(64, '0')}` };
      return refused(-32000, 'execution reverted');
    default:
      return refused(-32601, `The demo chain does not answer ${method}`);
  }
}
