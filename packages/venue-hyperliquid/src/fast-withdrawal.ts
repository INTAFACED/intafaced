import { decodeFunctionResult, encodeFunctionData, isHex, parseAbi, type Hex } from 'viem';
import { compare, mul, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueWithdrawalNetwork } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import { arr, messageOf, obj, str, type Json } from './wire-json.js';

/**
 * External: Hyperliquid's `sendToEvmWithData` sends USDC from the trading account to a wallet on another network: HyperCore hands it to
 * Circle's CoreDepositWallet on HyperEVM, which burns it over CCTP, and Circle's forwarder mints it on the other network
 * (developers.circle.com/cctp/concepts/cctp-on-hypercore; Hyperliquid docs, exchange endpoint, "Send to EVM with data").
 * TESTNET ONLY: every address below is a test network's, and nothing here can name another.
 */
export interface FastWithdrawalChain extends UserVenueWithdrawalNetwork {
  /** External: Circle's own number for the network (developers.circle.com/cctp/concepts/supported-chains-and-domains). */
  readonly domain: number;
  readonly rpcUrl: string;
  /** External: how many blocks the network's public RPC answers in one `eth_getLogs`. */
  readonly logRange: number;
}

export const FAST_WITHDRAWAL_CHAINS: readonly FastWithdrawalChain[] = [
  {
    chainId: 421_614,
    network: 'Arbitrum Sepolia',
    token: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
    tokenDecimals: 6,
    domain: 3,
    rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
    logRange: 400_000,
  },
  {
    chainId: 84_532,
    network: 'Base Sepolia',
    token: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    tokenDecimals: 6,
    domain: 6,
    rpcUrl: 'https://sepolia.base.org',
    logRange: 200,
  },
];

const HYPER_EVM_RPC_URL = 'https://rpc.hyperliquid-testnet.xyz/evm';
const HYPER_EVM_DOMAIN = 19;
const CORE_DEPOSIT_WALLET = '0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206';
/** External: Circle's CCTP V2 contracts have one address on every test network. */
const MESSAGE_TRANSMITTER = '0xe737e5cebeeba77efe34d4aa090756590b1ce275';
const TOKEN_MESSENGER = '0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa';
const MESSAGE_RECEIVED = '0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** The gas the wallet signs for on HyperEVM. Circle's guide for a forwarded withdrawal names this number. */
export const FAST_WITHDRAWAL_GAS = 200_000;
/**
 * External: an account that has never sent anything pays 1 USDC once with its first send, unless whoever funded it paid that already
 * (Hyperliquid docs, "Activation gas fee"). Its bridge's own withdrawal never takes it, and counts as a first send.
 */
export const OPENING_FEE = parseAmount('1');

/** External: where HyperCore sends USDC that leaves for HyperEVM ("System addresses", token 0). */
export const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';

const OPEN_FRESH_MS = 10_000;
const USUAL_FRESH_MS = 10 * 60_000;
const USUAL_BLOCKS = 400_000;
const USUAL_SAMPLES = 15;
const USUAL_NEEDS = 3;
const RANGES_PER_READ = 6;
/** A public RPC is many machines, and one may be a little behind the head another named: this much is read again. */
const REREAD_SECONDS = 60;
const CENT = parseAmount('0.01');

const CORE_DEPOSIT_WALLET_ABI = parseAbi([
  'function paused() view returns (bool)',
  'function calculateCrossChainWithdrawalFee(bool shouldForward, uint32 destinationChainId) view returns (uint256)',
]);

const hex = (n: number): string => `0x${n.toString(16)}`;
const fromHex = (value: Json | undefined, what: string): number => {
  const n = Number.parseInt(str(value, what), 16);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(`${what} is not a number: ${String(value)}`);
  return n;
};
/** USDC has six decimals on every network here. */
const usdc = (units: bigint): Amount => units * 10n ** 12n;

export interface FastWithdrawalArrival {
  readonly chain: FastWithdrawalChain;
  readonly txHash: string;
  readonly recipient: string;
  /** What left the trading account, and what of it the network's fee took. */
  readonly amount: Amount;
  readonly networkFee: Amount;
  readonly arrivedAt: Date;
}

export interface FastWithdrawalOpen {
  readonly chain: FastWithdrawalChain;
  readonly networkFee: Amount;
  readonly arrivalSeconds: number | null;
}

interface Message {
  readonly from: string;
  readonly nonce: string;
  readonly recipient: string;
  readonly units: bigint;
  readonly feeUnits: bigint;
}

/**
 * External: the `MessageReceived` event of Circle's MessageTransmitterV2: (sourceDomain, sender, messageBody). The body is a burn message
 * whose hook data CoreDepositWallet fills with the Hyperliquid account it came from and the nonce that account signed. Only a message
 * the CoreDepositWallet itself burnt counts: anybody can write the same hook data into a burn of their own.
 */
export function readMessage(data: string): Message | null {
  const d = data.slice(2).toLowerCase();
  if (d.length < 256 || Number.parseInt(d.slice(0, 64), 16) !== HYPER_EVM_DOMAIN) return null;
  if (d.slice(88, 128) !== TOKEN_MESSENGER.slice(2)) return null;
  const at = Number.parseInt(d.slice(128, 192), 16) * 2;
  const length = Number.parseInt(d.slice(at, at + 64), 16) * 2;
  const body = d.slice(at + 64, at + 64 + length);
  const bytes = (from: number, count: number) => body.slice(from * 2, (from + count) * 2);
  if (body.length < (228 + 60) * 2 || bytes(112, 20) !== CORE_DEPOSIT_WALLET.slice(2)) return null;
  return {
    recipient: `0x${bytes(48, 20)}`,
    units: BigInt(`0x${bytes(68, 32)}`),
    feeUnits: BigInt(`0x${bytes(164, 32)}`),
    from: `0x${bytes(260, 20)}`,
    nonce: BigInt(`0x${bytes(280, 8)}`).toString(),
  };
}

export class FastWithdrawals {
  private readonly found = new Map<string, FastWithdrawalArrival>();
  private readonly searchedTo = new Map<string, number>();
  private readonly paces = new Map<number, number>();
  private readonly took: { readonly chainId: number; readonly seconds: number }[] = [];
  private opened: { readonly atMs: number; readonly read: Promise<readonly { chain: FastWithdrawalChain; networkFee: Amount }[]> } | null =
    null;
  private usual: { readonly atMs: number; readonly read: Promise<void> } | null = null;

  constructor(
    private readonly deps: {
      readonly fetch: FetchLike;
      /** The networks it is offered to. */
      readonly to: readonly FastWithdrawalChain[];
      readonly clock: () => Date;
      readonly timeoutMs: number;
      readonly warn: (message: string) => void;
    },
  ) {}

  /** The networks the route pays now, each with the fee the contract charges now. Empty while Circle has it paused. Throws when it can't be read. */
  async open(): Promise<readonly FastWithdrawalOpen[]> {
    const now = this.deps.clock().getTime();
    if (this.opened === null || now - this.opened.atMs >= OPEN_FRESH_MS) {
      const read = this.readOpen();
      const mine = { atMs: now, read };
      this.opened = mine;
      read.catch(() => {
        if (this.opened === mine) this.opened = null;
      });
    }
    const [routes] = await Promise.all([this.opened.read, this.measure(now)]);
    return routes.map((r) => ({ ...r, arrivalSeconds: this.usualSeconds(r.chain.chainId) }));
  }

  private async readOpen() {
    const abi = CORE_DEPOSIT_WALLET_ABI;
    const call = async (data: Hex): Promise<Hex> => {
      const answer = await this.rpc(HYPER_EVM_RPC_URL, 'eth_call', [{ to: CORE_DEPOSIT_WALLET, data }, 'latest']);
      if (!isHex(answer)) throw new Error('eth_call answered no bytes');
      return answer;
    };
    const feeTo = async (chain: FastWithdrawalChain) => {
      const functionName = 'calculateCrossChainWithdrawalFee';
      const data = await call(encodeFunctionData({ abi, functionName, args: [true, chain.domain] }));
      return { chain, networkFee: usdc(decodeFunctionResult({ abi, functionName, data })) };
    };
    const [paused, routes] = await Promise.all([
      call(encodeFunctionData({ abi, functionName: 'paused' })),
      Promise.all(this.deps.to.map(feeTo)),
    ]);
    return decodeFunctionResult({ abi, functionName: 'paused', data: paused }) ? [] : routes;
  }

  /**
   * External: what Hyperliquid takes for the gas of the send, on top of the amount: the gas signed for at HyperEVM's price, in HYPE or its
   * worth in USDC. The venue publishes no exact figure and took up to twice this sum, so this is the most it can be, in whole cents.
   */
  async sendCost(hypePrice: Amount): Promise<Amount> {
    const wei = BigInt(str(await this.rpc(HYPER_EVM_RPC_URL, 'eth_gasPrice', []), 'gas price'));
    const most = mul(wei * BigInt(FAST_WITHDRAWAL_GAS) * 3n, hypePrice, 'ceil');
    const cents = (most + CENT - 1n) / CENT;
    return (cents > 0n ? cents : 1n) * CENT;
  }

  /** The withdrawal's own arrival in the wallet, or null while no network shows it. */
  async arrival(of: { readonly from: string; readonly nonce: string; readonly chainId?: number }): Promise<FastWithdrawalArrival | null> {
    const key = `${of.from.toLowerCase()}:${of.nonce}`;
    const known = this.found.get(key);
    if (known) return known;
    const chains = FAST_WITHDRAWAL_CHAINS.filter((c) => of.chainId === undefined || c.chainId === of.chainId);
    const seen = await Promise.all(
      chains.map((chain) =>
        this.search(chain, key, of).catch((error: unknown) => {
          this.deps.warn(`fast withdrawal: ${chain.network} can't be read now: ${messageOf(error)}`);
          return null;
        }),
      ),
    );
    const arrived = seen.find((a) => a !== null) ?? null;
    if (arrived === null) return null;
    this.found.set(key, arrived);
    for (const chain of chains) this.searchedTo.delete(`${chain.chainId}:${key}`);
    this.took.push({ chainId: arrived.chain.chainId, seconds: (arrived.arrivedAt.getTime() - Number(of.nonce)) / 1000 });
    return arrived;
  }

  private async search(
    chain: FastWithdrawalChain,
    key: string,
    of: { readonly from: string; readonly nonce: string },
  ): Promise<FastWithdrawalArrival | null> {
    const progress = `${chain.chainId}:${key}`;
    const head = await this.block(chain, 'latest');
    const signedAt = Math.floor(Number(of.nonce) / 1000);
    const pace = await this.pace(chain, head);
    let from = this.searchedTo.get(progress) ?? (await this.blockBefore(chain, head, { second: signedAt, pace }));
    for (let i = 0; i < RANGES_PER_READ && from <= head.number; i++) {
      const to = Math.min(from + chain.logRange - 1, head.number);
      for (const log of await this.messages(chain, from, to)) {
        const message = readMessage(str(log.data, 'log data'));
        if (message === null || message.nonce !== of.nonce || message.from !== of.from.toLowerCase()) continue;
        const arrived = await this.paid(chain, log, message);
        if (arrived !== null) return arrived;
      }
      from = to + 1;
    }
    this.searchedTo.set(progress, Math.max(0, Math.min(from, head.number - Math.ceil(REREAD_SECONDS / pace))));
    return null;
  }

  /** The money itself: the transaction went through and its token moved to the wallet, all but the fee. */
  private async paid(chain: FastWithdrawalChain, log: Record<string, Json>, message: Message): Promise<FastWithdrawalArrival | null> {
    const txHash = str(log.transactionHash, 'log transaction').toLowerCase();
    const receipt = await this.rpc(chain.rpcUrl, 'eth_getTransactionReceipt', [txHash]);
    if (receipt === null) return null;
    const r = obj(receipt, 'receipt');
    if (r.status !== '0x1') return null;
    const net = message.units - message.feeUnits;
    const moved = arr(r.logs, 'receipt logs').some((entry) => {
      const l = obj(entry, 'receipt log');
      const topics = arr(l.topics, 'receipt topics').map((t) => String(t).toLowerCase());
      return (
        String(l.address).toLowerCase() === chain.token &&
        topics[0] === TRANSFER &&
        topics[2]?.slice(-40) === message.recipient.slice(2) &&
        BigInt(str(l.data, 'transfer amount')) === net
      );
    });
    if (!moved) return null;
    return {
      chain,
      txHash,
      recipient: message.recipient,
      amount: usdc(message.units),
      networkFee: usdc(message.feeUnits),
      arrivedAt: new Date((await this.secondOf(chain, log)) * 1000),
    };
  }

  usualSeconds(chainId: number | null): number | null {
    const own = this.took.filter((t) => t.chainId === chainId);
    // The wait is Hyperliquid's and Circle's, before the last network plays a part: with few arrivals on one, all of them tell.
    const of = (own.length >= USUAL_NEEDS ? own : this.took).slice(-USUAL_SAMPLES).map((t) => t.seconds);
    if (of.length < USUAL_NEEDS) return null;
    of.sort((a, b) => a - b);
    const middle = of[Math.floor(of.length / 2)];
    return middle === undefined ? null : Math.max(1, Math.ceil(middle));
  }

  /** How long the route took for everybody who used it lately, from the networks that answer for many blocks at once. */
  private async measure(now: number): Promise<void> {
    if (this.usual === null || now - this.usual.atMs >= USUAL_FRESH_MS) {
      const first = this.usual === null;
      const read = Promise.all(FAST_WITHDRAWAL_CHAINS.filter((c) => c.logRange >= USUAL_BLOCKS).map((chain) => this.lately(chain))).then(
        (lists) => {
          const lately = lists.flat();
          if (lately.length >= USUAL_NEEDS) this.took.splice(0, this.took.length, ...lately);
        },
        (error: unknown) => this.deps.warn(`fast withdrawal: how long it takes can't be read now: ${messageOf(error)}`),
      );
      this.usual = { atMs: now, read };
      if (!first) return;
    }
    if (this.took.length === 0) await this.usual.read;
  }

  private async lately(chain: FastWithdrawalChain) {
    const head = await this.block(chain, 'latest');
    const logs = await this.messages(chain, Math.max(0, head.number - USUAL_BLOCKS + 1), head.number);
    const ours = logs.flatMap((log) => {
      const message = readMessage(str(log.data, 'log data'));
      return message === null ? [] : [{ log, nonce: Number(message.nonce) }];
    });
    return Promise.all(
      ours.slice(-USUAL_SAMPLES).map(async ({ log, nonce }) => ({
        chainId: chain.chainId,
        seconds: (await this.secondOf(chain, log)) - nonce / 1000,
      })),
    );
  }

  private async messages(chain: FastWithdrawalChain, from: number, to: number): Promise<Record<string, Json>[]> {
    const filter = { address: MESSAGE_TRANSMITTER, topics: [MESSAGE_RECEIVED], fromBlock: hex(from), toBlock: hex(to) };
    return arr(await this.rpc(chain.rpcUrl, 'eth_getLogs', [filter]), 'logs').map((l) => obj(l, 'log'));
  }

  private async secondOf(chain: FastWithdrawalChain, log: Record<string, Json>): Promise<number> {
    if (typeof log.blockTimestamp === 'string') return fromHex(log.blockTimestamp, 'log time');
    return (await this.block(chain, str(log.blockNumber, 'log block'))).second;
  }

  private async block(chain: FastWithdrawalChain, at: string): Promise<{ number: number; second: number }> {
    const b = obj(await this.rpc(chain.rpcUrl, 'eth_getBlockByNumber', [at, false]), 'block');
    return { number: fromHex(b.number, 'block number'), second: fromHex(b.timestamp, 'block time') };
  }

  /** Seconds a block, over the last thousand. */
  private async pace(chain: FastWithdrawalChain, head: { number: number; second: number }): Promise<number> {
    const known = this.paces.get(chain.chainId);
    if (known !== undefined) return known;
    const before = await this.block(chain, hex(Math.max(0, head.number - 1000)));
    const pace = Math.max(0.05, (head.second - before.second) / Math.max(1, head.number - before.number));
    this.paces.set(chain.chainId, pace);
    return pace;
  }

  /** A block shortly before the second the wallet signed for. */
  private async blockBefore(
    chain: FastWithdrawalChain,
    head: { number: number; second: number },
    at: { readonly second: number; readonly pace: number },
  ): Promise<number> {
    let near = head;
    for (let i = 0; i < 8; i++) {
      const ahead = near.second - at.second;
      if (ahead <= 0 && ahead > -120) return near.number;
      const guess = Math.max(0, Math.min(head.number, near.number - Math.ceil((ahead + 30) / at.pace)));
      if (guess === near.number) return guess;
      near = await this.block(chain, hex(guess));
    }
    if (near.second > at.second) throw new Error(`${chain.network} has no block found for ${at.second}`);
    return near.number;
  }

  private async rpc(url: string, method: string, params: readonly unknown[]): Promise<Json> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.deps.timeoutMs);
    try {
      const res = await this.deps.fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`${method} answered HTTP ${res.status}`);
      const answer = obj(JSON.parse(text), `${method} answer`);
      if (answer.error !== undefined && answer.error !== null) throw new Error(`${method}: ${JSON.stringify(answer.error)}`);
      return answer.result ?? null;
    } finally {
      clearTimeout(timer);
    }
  }
}

export const fastWithdrawalChains = (notTo: readonly number[] = []): readonly FastWithdrawalChain[] =>
  FAST_WITHDRAWAL_CHAINS.filter((c) => !notTo.includes(c.chainId));

export function fastWithdrawalChain(chainId: number): FastWithdrawalChain | null {
  return FAST_WITHDRAWAL_CHAINS.find((c) => c.chainId === chainId) ?? null;
}

/**
 * Whether this account still owes the one-time fee, from its own history (oldest first): it is spent once the venue took it, once somebody
 * else paid it by funding the account, or once the account has moved anything out.
 */
export function owesOpeningFee(updates: readonly Json[], user: string): boolean {
  const me = user.toLowerCase();
  return !updates.some((entry) => {
    const delta = obj(obj(entry, 'ledger update').delta, 'ledger delta');
    if (delta.type === 'accountActivationGas' || delta.type === 'withdraw') return true;
    if (delta.type !== 'send' && delta.type !== 'spotTransfer' && delta.type !== 'internalTransfer') return false;
    const from = String(delta.user ?? '').toLowerCase();
    const to = String(delta.destination ?? '').toLowerCase();
    if (from === me) return to !== me;
    return to === me && typeof delta.fee === 'string' && compare(parseAmount(delta.fee), OPENING_FEE) >= 0;
  });
}
