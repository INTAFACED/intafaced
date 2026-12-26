import { formatAmount, SCALE } from '@intafaced/money-math';
import { hexOf, lowerHex } from '@intafaced/feature-kit';
import {
  createPublicClient,
  createTestClient,
  http,
  parseAbi,
  parseEther,
  parseEventLogs,
  publicActions,
  TransactionReceiptNotFoundError,
  walletActions,
  type Address,
  type Hex,
} from 'viem';
import { CHAIN, TOKEN, TOKEN_DECIMALS } from './chain/network.js';

/**
 * Trying the desk without a wallet and without money. The network is Anvil on this machine with Circle's code
 * and our real contract (`test/practice-chain`), and here is what a real one doesn't do: it gives, and it shows its transactions itself.
 * Nothing here runs unless `PAYOUT_DESK_PRACTICE` says so, and `env.ts` refuses that beside a real network.
 */

const TOKEN_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function balanceOf(address account) view returns (uint256)',
  'function mint(address to, uint256 amount) returns (bool)',
]);
/** One of the accounts every Anvil has, known to everybody. On the practice network it may make USDC. */
const MINTER: Address = '0xa0Ee7A142d267C1f36714E4a8F75612F20a79720';
const UNIT = 10n ** BigInt(TOKEN_DECIMALS);
/** A firm that holds less than the most that one payout may cost is filled up, so that it can always make the next one. */
const LOW = 5_000n * UNIT;
const FULL = 10_000n * UNIT;
const FOR_FEES = parseEther('100');

const clientOf = (node: string) =>
  createTestClient({ mode: 'anvil', chain: CHAIN, transport: http(node, { timeout: 10_000 }), pollingInterval: 250 })
    .extend(publicActions)
    .extend(walletActions);

export interface Move {
  readonly from: Address;
  readonly to: Address;
  readonly amount: string;
}
export interface Transaction {
  readonly hash: Hex;
  readonly done: boolean;
  readonly block: string;
  readonly moves: readonly Move[];
}

export class Practice {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly waiting = new Set<Address>();

  private constructor(private readonly client: ReturnType<typeof clientOf>) {}

  /** Refuses a node that isn't a practice network, whatever its address is, and gives our own account what it needs for fees. */
  static async begin(node: string, relayer: Address | undefined): Promise<Practice> {
    const client = clientOf(node);
    const version = await createPublicClient({ transport: http(node, { timeout: 10_000 }) }).request({ method: 'web3_clientVersion' });
    if (!/^anvil\//i.test(version)) throw new Error('practice.not_a_practice_network: the node at PAYOUT_DESK_RPC_URL is not Anvil');
    if (relayer !== undefined) await client.setBalance({ address: relayer, value: FOR_FEES });
    return new Practice(client);
  }

  /** Nobody waits for it. One after the other, and one for a wallet at a time, so that two presses give one gift. */
  topUp(wallet: Address): void {
    if (this.waiting.has(wallet)) return;
    this.waiting.add(wallet);
    this.queue = this.queue
      .then(() => this.give(wallet))
      // The next sign-in or payout asks again.
      .catch(() => undefined)
      .finally(() => this.waiting.delete(wallet));
  }
  private async give(wallet: Address): Promise<void> {
    const token = { address: TOKEN, abi: TOKEN_ABI } as const;
    const holds = await this.client.readContract({ ...token, functionName: 'balanceOf', args: [wallet] });
    if (holds >= LOW) return;
    const hash = await this.client.writeContract({ ...token, functionName: 'mint', args: [wallet, FULL - holds], account: MINTER });
    await this.client.waitForTransactionReceipt({ hash, timeout: 30_000 });
  }
  async idle(): Promise<void> {
    await this.queue;
  }

  /** What one transaction moved, read from the network. Null when it doesn't have it. */
  async transaction(hash: Hex): Promise<Transaction | null> {
    try {
      const receipt = await this.client.getTransactionReceipt({ hash });
      const logs = receipt.logs.filter((log) => lowerHex(log.address) === TOKEN);
      return {
        hash,
        done: receipt.status === 'success',
        block: receipt.blockNumber.toString(),
        moves: parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs }).map(({ args }) => ({
          from: args.from,
          to: args.to,
          amount: formatAmount((args.value * SCALE) / UNIT),
        })),
      };
    } catch (err) {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    }
  }
}

const TRANSACTION = /^0x[0-9a-f]{64}$/;
export const hashIn = (text: string): Hex | null => (TRANSACTION.test(text) ? hexOf(text) : null);

/** The page that stands where a real network has its explorer. Everything in it comes from the network: addresses, amounts, a block's number. */
export function transactionPage(tx: Transaction | null): string {
  const address = (a: Address) => `<code>${a}</code>`;
  const row = (m: Move) => `<tr><td>${address(m.from)}</td><td>${address(m.to)}</td><td class="n">${m.amount}</td></tr>`;
  const said =
    tx === null
      ? '<h1>Not here</h1><p>The practice network does not have this transaction.</p>'
      : `<h1>One transaction</h1><p><code>${tx.hash}</code></p><p>${tx.done ? 'Done' : 'Failed, nothing moved'}, in block ${tx.block}. ${
          tx.done ? 'First the total leaves the firm, then each person gets their part, in the same moment.' : ''
        }</p><table><thead><tr><th>From</th><th>To</th><th class="n">USDC</th></tr></thead><tbody>${tx.moves.map(row).join('')}</tbody></table>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>One transaction · INTAFACED</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/page.css"></head><body><div class="glass"><main class="one-tx">${said}<p class="small">This is for practice: the money isn’t real.</p></main></div></body></html>`;
}
