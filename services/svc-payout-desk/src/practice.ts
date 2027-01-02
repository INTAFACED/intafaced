import { createHmac, timingSafeEqual } from 'node:crypto';
import { formatAmount, SCALE, type Amount } from '@intafaced/money-math';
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
import { toTokenUnits } from './money.js';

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
/** What a firm in practice is filled up to: two of the largest payouts it may make. */
export const purseFor = (perPayout: Amount): Amount => perPayout * 2n;
/** The quick blocks go on for a minute after the last one was asked for. */
const HURRY_MS = 50_000;
const FOR_FEES = parseEther('100');

const clientOf = (node: string) =>
  createTestClient({ mode: 'anvil', chain: CHAIN, transport: http(node, { timeout: 10_000 }), pollingInterval: 250 })
    .extend(publicActions)
    .extend(walletActions);

export interface Move {
  readonly from: Address;
  readonly to: Address;
  readonly amount: string;
  readonly logIndex: number;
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
  private hurried = 0;

  private constructor(
    private readonly client: ReturnType<typeof clientOf>,
    private readonly perPayout: Amount,
  ) {}

  /** Refuses a node that isn't a practice network, whatever its address is, and gives our own account what it needs for fees. */
  static async begin(node: string, relayer: Address | undefined, perPayout: Amount): Promise<Practice> {
    const client = clientOf(node);
    const version = await createPublicClient({ transport: http(node, { timeout: 10_000 }) }).request({ method: 'web3_clientVersion' });
    if (!/^anvil\//i.test(version)) throw new Error('practice.not_a_practice_network: the node at PAYOUT_DESK_RPC_URL is not Anvil');
    if (relayer !== undefined) await client.setBalance({ address: relayer, value: FOR_FEES });
    return new Practice(client, perPayout);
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
    // A firm that holds less than the most that one payout may cost is filled up, so that it can always make the next one.
    if (holds >= toTokenUnits(this.perPayout)) return;
    const missing = toTokenUnits(purseFor(this.perPayout)) - holds;
    const hash = await this.client.writeContract({ ...token, functionName: 'mint', args: [wallet, missing], account: MINTER });
    await this.client.waitForTransactionReceipt({ hash, timeout: 30_000 });
  }
  /**
   * While nobody does anything this network makes a block a minute, and what has ended is certain only twenty blocks later. Whoever waits for that
   * gets quick blocks for a minute, as after a payout. A payment of nothing is enough for it.
   */
  hurry(): void {
    if (Date.now() - this.hurried < HURRY_MS) return;
    this.hurried = Date.now();
    this.queue = this.queue
      .then(() => this.client.sendTransaction({ account: MINTER, to: MINTER, value: 0n }))
      // Whoever still looks at it asks again.
      .catch(() => undefined);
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
        moves: parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs }).map(({ args, logIndex }) => ({
          from: args.from,
          to: args.to,
          amount: formatAmount((args.value * SCALE) / UNIT),
          logIndex,
        })),
      };
    } catch (err) {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    }
  }
}

const TRANSACTION = /^0x[0-9a-f]{64}$/;
/** What the desk puts on a link to a whole transaction. Without the server's secret nobody can make one, so whoever is paid sees only their own part. */
export const sealOf = (secret: string, hash: Hex): string =>
  createHmac('sha256', secret).update(`transaction:${hash}`).digest('base64url').slice(0, 32);
export function sealedHash(secret: string, text: string, seal: unknown): Hex | null {
  if (!TRANSACTION.test(text) || typeof seal !== 'string') return null;
  const hash = hexOf(text);
  const [ours, theirs] = [sealOf(secret, hash), seal].map((s) => Buffer.from(s));
  return ours !== undefined && theirs?.length === ours.length && timingSafeEqual(ours, theirs) ? hash : null;
}

/**
 * The pages that stand where a real network has its explorer. Everything in them comes from the network: addresses, amounts, a block's number.
 * `only`: one payment, for the person who got it, and nothing of the others.
 */
export function transactionPage(tx: Transaction | null, only?: number): string {
  const address = (a: Address) => `<code>${a}</code>`;
  const row = (m: Move) => `<tr><td>${address(m.from)}</td><td>${address(m.to)}</td><td class="n">${m.amount}</td></tr>`;
  const own = only !== undefined;
  const moves = tx?.moves.filter((m) => !own || m.logIndex === only) ?? [];
  const title = own ? 'Your payment' : 'One transaction';
  const words = own
    ? 'It came from the payout contract, which held it only for this one moment.'
    : 'First the total leaves the firm, then each person gets their part, in the same moment.';
  const said =
    tx === null || moves.length === 0
      ? `<h1>Not here</h1><p>${own ? 'The practice network does not have this payment.' : 'Open the transaction from your desk: its link is made for you.'}</p>`
      : `<h1>${title}</h1>${own ? '' : `<p><code>${tx.hash}</code></p>`}<p>${tx.done ? 'Done' : 'Failed, nothing moved'}, in block ${tx.block}. ${
          tx.done ? words : ''
        }</p><table><thead><tr><th>From</th><th>To</th><th class="n">USDC</th></tr></thead><tbody>${moves.map(row).join('')}</tbody></table>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><title>${title} · INTAFACED</title><link rel="icon" href="data:,"><link rel="stylesheet" href="/assets/page.css"></head><body><div class="glass surfaceControls"><main class="one-tx">${said}<p class="small">This is for practice: the money isn’t real.</p></main></div></body></html>`;
}
