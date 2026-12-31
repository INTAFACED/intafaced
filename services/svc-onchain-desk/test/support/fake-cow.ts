/* oxlint-disable typescript/no-explicit-any -- what a stranger sends to an order book can be anything */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { CowOrderWire } from '@intafaced/onchain-desk-contract';
import { concatHex, encodeFunctionData, getAddress, isHex, keccak256, parseAbi, recoverAddress, toHex, type Address, type Hex } from 'viem';
import { COW, TOKENS } from '../../src/chain/network.js';
import { SETTLEMENT_ABI, TOKEN_ABI } from '../../src/cow/abi.js';
import { cancellationDigest, orderDigest, uidOf } from '../../src/cow/order.js';
import { chainClient, SOLVER, USDC, type LocalChain, type LocalClient } from './local-chain.js';
import { REAL } from './real-code.js';

/**
 * A stand-in for CoW's order book and for one solver. The order book checks what CoW's published code checks
 * (github.com/cowprotocol/services, crates/orderbook and crates/shared/src/order_validation.rs); the solver settles through the real
 * settlement contract. It is a fake: it has one price, no competition and no auction. In a test the price is what the test says. In practice it
 * is what the live order book gives for that very amount, and without one nothing is quoted and nothing trades.
 */
const YEAR = 31_536_000;
const MOST_LIMIT_ORDERS = 10;
const PROTOCOL_BPS = 2n;
const MOST_PARTNER_BPS = 100;

const ERC1271 = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);
const MARKET = parseAbi([
  'function quote(address sell, address buy, uint256 amount) view returns (uint256)',
  'function swap(address sell, address buy, uint256 amount) returns (uint256)',
  'function setPrice(address sell, address buy, uint256 up, uint256 down)',
]);
export const TRAMPOLINE = parseAbi(['struct Hook { address target; bytes callData; uint256 gasLimit; }', 'function execute(Hook[] hooks)']);
const SETTLE = parseAbi([
  'struct Trade { uint256 sellTokenIndex; uint256 buyTokenIndex; address receiver; uint256 sellAmount; uint256 buyAmount; uint32 validTo; bytes32 appData; uint256 feeAmount; uint256 flags; uint256 executedAmount; bytes signature; }',
  'struct Interaction { address target; uint256 value; bytes callData; }',
  'function settle(address[] tokens, uint256[] clearingPrices, Trade[] trades, Interaction[][3] interactions)',
]);

interface Hook {
  target: Address;
  callData: Hex;
  gasLimit: string;
}
export interface Held {
  uid: Hex;
  order: CowOrderWire;
  owner: Address;
  scheme: 'eip712' | 'eip1271';
  signature: Hex;
  hooks: Hook[];
  partnerBps: number;
  partner: Address | null;
  limit: boolean;
  status: 'open' | 'fulfilled' | 'cancelled' | 'expired';
}
/** What the settlement contract is told of an order. That one may trade in pieces is something this desk never writes itself. */
type Settled = Pick<Held, 'owner' | 'scheme' | 'signature' | 'hooks'> & {
  order: Pick<CowOrderWire, 'sellToken' | 'buyToken' | 'receiver' | 'sellAmount' | 'buyAmount' | 'validTo' | 'appData'>;
};
export interface Answer {
  status: number;
  body: unknown;
}
/** What a dishonest solver may try to change on the way. */
export interface Tampering {
  receiver?: Address;
  sellAmount?: bigint;
  buyAmount?: bigint;
  validTo?: number;
  hooks?: Hook[];
  /** Only so much of an order that may trade in pieces. */
  readonly piece?: bigint;
  /** What the live market gives for it: the market contract trades at just that. */
  readonly out?: bigint;
}
const no = (errorType: string, description = errorType, status = 400): Answer => ({ status, body: { errorType, description } });

function readAppData(text: unknown): { hooks: Hook[]; partnerBps: number; partner: Address | null } | null {
  if (typeof text !== 'string' || text.length > 8_192) return null;
  try {
    const { metadata } = JSON.parse(text) as {
      metadata?: { hooks?: { pre?: Hook[] }; partnerFee?: { volumeBps?: number; recipient?: string } };
    };
    const fee = metadata?.partnerFee;
    if (fee !== undefined && (!Number.isInteger(fee.volumeBps) || fee.volumeBps! < 1 || !/^0x[0-9a-fA-F]{40}$/.test(fee.recipient ?? '')))
      return null;
    const hooks = metadata?.hooks?.pre ?? [];
    if (hooks.some((h) => !isHex(h.callData) || !/^\d+$/.test(h.gasLimit))) return null;
    return {
      hooks,
      partnerBps: Math.min(fee?.volumeBps ?? 0, MOST_PARTNER_BPS),
      partner: fee === undefined ? null : getAddress(fee.recipient as Address),
    };
  } catch {
    return null;
  }
}

/** What this many units bring at the market right now, or null when nobody knows. */
export type LiveMarket = (sell: Address, buy: Address, units: bigint) => bigint | null;
/** What it holds, to be written down and put back. */
export interface KeptBook {
  readonly orders: readonly Held[];
  readonly appData: readonly (readonly [Hex, string])[];
}

export class FakeCow {
  readonly orders = new Map<Hex, Held>();
  readonly appData = new Map<Hex, string>();
  /** Every order that was posted, repeats included. */
  readonly posts: Hex[] = [];
  /** What the solver kept for partners, in units of the bought token. */
  readonly partnerFees = new Map<Address, bigint>();
  /**
   * What happens to the next requests. `lost`: it does what it was asked and then answers with a 502. `down`: it does nothing and
   * answers 503. `odd`: it does nothing and answers with a page.
   */
  readonly trouble: ('lost' | 'down' | 'odd')[] = [];
  /** False: takes orders but trades nothing. */
  solving = true;
  /** The network's cost that a solver earns back, in dollars. */
  gasDollars = 0.05;
  readonly client: LocalClient;
  /** A door beside CoW's own, for whoever runs it. Null: not mine. */
  also: (method: string, path: string, body: unknown) => Promise<Answer | null> = async () => null;
  private server: Server | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private busy: Promise<void> = Promise.resolve();
  url = '';

  /** How often the solver has gone round, also when it was told to do nothing. */
  rounds = 0;

  constructor(
    readonly chain: Pick<LocalChain, 'url' | 'market' | 'now'>,
    private readonly live: LiveMarket | null = null,
  ) {
    this.client = chainClient(chain.url, SOLVER);
  }

  async start(port = 0, solveEveryMs = 150): Promise<void> {
    this.server = createServer((req, res) => {
      void (async () => {
        const trouble = this.trouble.shift();
        if (trouble === 'down') return void res.writeHead(503).end();
        if (trouble === 'odd') return void res.writeHead(200, { 'content-type': 'text/html' }).end('<html>Hello</html>');
        const { status, body } = await this.answer(req).catch((err: Error) => no('InternalServerError', err.message, 500));
        if (trouble === 'lost') return void res.writeHead(502, { 'content-type': 'text/html' }).end('<html>Bad gateway</html>');
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      })();
    });
    await new Promise<void>((resolve) => this.server!.listen(port, '127.0.0.1', resolve));
    const address = this.server.address();
    if (typeof address === 'object' && address) this.url = `http://127.0.0.1:${address.port}`;
    this.timer = setInterval(() => {
      this.busy = this.busy
        .then(() => (this.solving ? this.solve() : undefined))
        .catch(() => undefined)
        .then(() => void this.rounds++);
    }, solveEveryMs);
  }

  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
    await this.busy;
  }

  heldFor = (owner: Address): Held[] => [...this.orders.values()].filter((o) => getAddress(o.owner) === getAddress(owner));

  private async answer(req: IncomingMessage): Promise<Answer> {
    let text = '';
    for await (const chunk of req) text += String(chunk);
    let body: any = null;
    if (text !== '')
      try {
        body = JSON.parse(text);
      } catch {
        return { status: 422, body: 'not JSON' };
      }
    const mine = await this.also(String(req.method), String(req.url), body);
    if (mine !== null) return mine;
    const [, , , what, id] = req.url!.split('/');
    switch (`${req.method} ${what}`) {
      case 'POST quote':
        return this.quote(body);
      case 'POST orders':
        return this.take(body);
      case 'DELETE orders':
        return this.cancel(body);
      case 'PUT app_data':
        return this.file(id as Hex, body);
      case 'GET orders': {
        const held = this.orders.get(id as Hex);
        return held ? { status: 200, body: { uid: held.uid, status: held.status } } : no('NotFound', 'Order was not found', 404);
      }
      default:
        return no('NotFound', 'no such route', 404);
    }
  }

  private file(hash: Hex, body: any): Answer {
    if (typeof body?.fullAppData !== 'string') return { status: 422, body: 'no fullAppData' };
    if (keccak256(toHex(body.fullAppData)) !== hash) return no('AppDataMismatch');
    if (readAppData(body.fullAppData) === null) return no('InvalidAppData');
    const known = this.appData.has(hash);
    this.appData.set(hash, body.fullAppData);
    return { status: known ? 200 : 201, body: hash };
  }

  kept = (): KeptBook => ({ orders: [...this.orders.values()], appData: [...this.appData] });
  putBack({ orders, appData }: KeptBook): void {
    for (const held of orders) this.orders.set(held.uid, { ...held });
    for (const [hash, text] of appData) this.appData.set(hash, text);
  }

  async marketOut(sell: Address, buy: Address, units: bigint): Promise<bigint> {
    if (this.live !== null) {
      const out = this.live(sell, buy, units);
      if (out === null) throw new Error('there is no live price');
      return out;
    }
    return this.client.readContract({ address: this.chain.market, abi: MARKET, functionName: 'quote', args: [sell, buy, units] });
  }

  private async gasIn(token: Address): Promise<bigint> {
    const dollars = BigInt(Math.round(this.gasDollars * 1e6));
    return getAddress(token) === getAddress(USDC.address) ? dollars : this.marketOut(USDC.address, token, dollars);
  }

  private async quote(body: any): Promise<Answer> {
    if (![body.sellToken, body.buyToken].every((a) => TOKENS.some((t) => t.address === a))) return no('UnsupportedToken');
    if (readAppData(body.appData) === null) return no('InvalidAppData');
    const all = BigInt(body.sellAmountBeforeFee);
    const cost = await this.gasIn(body.sellToken).catch(() => null);
    if (cost !== null && cost >= all) return no('SellAmountDoesNotCoverFee');
    const out = cost === null ? 0n : await this.marketOut(body.sellToken, body.buyToken, all - cost).catch(() => 0n);
    if (cost === null || out === 0n) return no('NoLiquidity', 'no route found', 404);
    const quote = { sellAmount: String(all - cost), feeAmount: String(cost), buyAmount: String(out - (out * PROTOCOL_BPS) / 10_000n) };
    return { status: 200, body: { quote, expiration: new Date(Date.now() + 60_000).toISOString(), protocolFeeBps: '2', verified: true } };
  }

  private async take(body: any): Promise<Answer> {
    const amounts = [body.sellAmount, body.buyAmount, body.feeAmount];
    if (!amounts.every((a) => typeof a === 'string' && /^\d+$/.test(a)) || !isHex(body.signature) || typeof body.validTo !== 'number')
      return { status: 422, body: 'cannot be read' };
    if (body.feeAmount !== '0') return no('NonZeroFee');
    if (body.sellAmount === '0' || body.buyAmount === '0') return no('ZeroAmount');
    if (body.sellToken === body.buyToken) return no('SameBuyAndSellToken');
    if (body.sellTokenBalance !== 'erc20') return no('UnsupportedSellTokenSource');
    if (body.buyTokenBalance !== 'erc20') return no('UnsupportedBuyTokenDestination');

    const full = /^0x[0-9a-f]{64}$/.test(body.appData) ? this.appData.get(body.appData) : (body.appData as string);
    if (full === undefined) return no('InvalidAppData', 'the full app data for this hash is not known');
    const hash = keccak256(toHex(full));
    if (body.appDataHash !== undefined && body.appDataHash !== hash) return no('AppDataHashMismatch');
    const read = readAppData(full);
    if (read === null) return no('InvalidAppData');

    const { sellToken, buyToken, receiver, sellAmount, buyAmount, validTo, kind, partiallyFillable } = body;
    const order: CowOrderWire = {
      sellToken,
      buyToken,
      receiver,
      sellAmount,
      buyAmount,
      validTo,
      appData: hash,
      feeAmount: '0',
      kind,
      partiallyFillable,
      sellTokenBalance: 'erc20',
      buyTokenBalance: 'erc20',
    };
    const now = await this.chain.now();
    if (validTo < now + 60) return no('InsufficientValidTo');
    if (validTo > now + YEAR) return no('ExcessiveValidTo');

    const digest = orderDigest(order);
    let owner: Address;
    if (body.signingScheme === 'eip712') {
      owner = await recoverAddress({ hash: digest, signature: body.signature }).catch(() => '0x' as Address);
      if (body.from !== undefined && owner.toLowerCase() !== body.from.toLowerCase()) return no('WrongOwner');
    } else if (body.signingScheme === 'eip1271') {
      owner = getAddress(body.from);
      // As the settlement contract itself would ask.
      const asked = { address: owner, abi: ERC1271, functionName: 'isValidSignature', args: [digest, body.signature] } as const;
      const magic = await this.client.readContract({ ...asked, account: COW.settlement.address }).catch(() => null);
      if (magic !== '0x1626ba7e') return no('InvalidEip1271Signature');
    } else return no('IncompatibleSigningScheme');

    const uid = uidOf(digest, owner, validTo);
    this.posts.push(uid);
    if (this.orders.has(uid)) return no('DuplicatedOrder', 'order already exists');
    const [balance, allowance] = await Promise.all([
      this.balance(sellToken, owner),
      this.client.readContract({ address: sellToken, abi: TOKEN_ABI, functionName: 'allowance', args: [owner, COW.vaultRelayer.address] }),
    ]);
    if (allowance < BigInt(sellAmount)) return no('InsufficientAllowance');
    if (balance < BigInt(sellAmount) && !(await this.hooksWork(read.hooks))) return no('InsufficientBalance');

    const worth = await this.marketOut(sellToken, buyToken, BigInt(sellAmount)).catch(() => 0n);
    const limit = BigInt(buyAmount) > worth;
    const open = [...this.orders.values()].filter((o) => o.owner === owner && o.limit && o.status === 'open').length;
    if (limit && open >= MOST_LIMIT_ORDERS) return no('TooManyLimitOrders');
    this.orders.set(uid, { uid, order, owner, scheme: body.signingScheme, signature: body.signature, ...read, limit, status: 'open' });
    return { status: 201, body: uid };
  }

  balance(token: Address, owner: Address): Promise<bigint> {
    return this.client.readContract({ address: token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [owner] });
  }

  /** The real one simulates the hooks and reads the balance afterwards. Here: would each hook go through, and do something? */
  private async hooksWork(hooks: readonly Hook[]): Promise<boolean> {
    if (hooks.length === 0) return false;
    for (const hook of hooks) {
      const answer = await this.client
        .call({ account: REAL.trampoline.address, to: hook.target, data: hook.callData, gas: BigInt(hook.gasLimit) })
        .catch(() => null);
      if (answer?.data === undefined || BigInt(answer.data) === 0n) return false;
    }
    return true;
  }

  private async cancel(body: any): Promise<Answer> {
    const [uid, ...more] = body.orderUids as Hex[];
    if (uid === undefined || more.length > 0) return { status: 422, body: 'this stand-in takes one at a time' };
    const held = this.orders.get(uid);
    if (!held) return no('OrderNotFound', 'Order not found', 404);
    const by = await recoverAddress({ hash: cancellationDigest(uid), signature: body.signature }).catch(() => '0x');
    if (by.toLowerCase() !== held.owner.toLowerCase()) return no('WrongOwner', 'WrongOwner', 401);
    if (held.status === 'cancelled') return no('AlreadyCancelled');
    if (held.status === 'fulfilled') return no('OrderFullyExecuted');
    if (held.status === 'expired') return no('OrderExpired');
    held.status = 'cancelled';
    return { status: 200, body: 'Cancelled' };
  }

  /** One round of the solver: every open order that the market can fill after all fees. */
  async solve(): Promise<void> {
    const now = await this.chain.now();
    for (const held of this.orders.values()) {
      if (held.status !== 'open') continue;
      if (held.order.validTo < now) held.status = 'expired';
      else await this.fill(held).catch(() => false);
    }
  }

  /** What the customer gets from the market after the network's cost, CoW's fee and the partner's. */
  async offer(held: Held): Promise<{ toUser: bigint; partner: bigint; out: bigint }> {
    const buy = held.order.buyToken as Address;
    const out = await this.marketOut(held.order.sellToken as Address, buy, BigInt(held.order.sellAmount));
    const partner = (out * BigInt(held.partnerBps) + 9_999n) / 10_000n;
    return { out, partner, toUser: out - partner - (out * PROTOCOL_BPS) / 10_000n - (await this.gasIn(buy)) };
  }

  async fill(held: Held): Promise<boolean> {
    const { toUser, partner, out } = await this.offer(held);
    if (toUser < BigInt(held.order.buyAmount) || (await this.settle(held, toUser, this.live === null ? {} : { out })) === null)
      return false;
    held.status = 'fulfilled';
    if (held.partner !== null) this.partnerFees.set(held.partner, (this.partnerFees.get(held.partner) ?? 0n) + partner);
    return true;
  }

  /** Sends the trade through the real settlement contract. Null when that refuses it. */
  async settle(held: Settled, toUser: bigint, change: Tampering = {}): Promise<Hex | null> {
    try {
      const hash = await this.client.sendTransaction({ to: COW.settlement.address, data: this.settlement(held, toUser, change) });
      const receipt = await this.client.waitForTransactionReceipt({ hash });
      return receipt.status === 'success' ? hash : null;
    } catch {
      return null;
    }
  }

  settlement(held: Settled, toUser: bigint, change: Tampering = {}): Hex {
    const { order } = held;
    const sell = order.sellToken as Address;
    const buy = order.buyToken as Address;
    const sellAmount = change.sellAmount ?? BigInt(order.sellAmount);
    const sold = change.piece ?? sellAmount;
    const hooks = (change.hooks ?? held.hooks).map((h) => ({ ...h, gasLimit: BigInt(h.gasLimit) }));
    const call = (target: Address, callData: Hex) => ({ target, value: 0n, callData });
    const before =
      hooks.length === 0
        ? []
        : [call(REAL.trampoline.address, encodeFunctionData({ abi: TRAMPOLINE, functionName: 'execute', args: [hooks] }))];
    const during = [
      ...(change.out === undefined
        ? []
        : [call(this.chain.market, encodeFunctionData({ abi: MARKET, functionName: 'setPrice', args: [sell, buy, change.out, sold] }))]),
      call(sell, encodeFunctionData({ abi: TOKEN_ABI, functionName: 'approve', args: [this.chain.market, sold] })),
      call(this.chain.market, encodeFunctionData({ abi: MARKET, functionName: 'swap', args: [sell, buy, sold] })),
    ];
    const trade = {
      sellTokenIndex: 0n,
      buyTokenIndex: 1n,
      receiver: change.receiver ?? (order.receiver as Address),
      sellAmount,
      buyAmount: change.buyAmount ?? BigInt(order.buyAmount),
      validTo: change.validTo ?? order.validTo,
      appData: order.appData as Hex,
      feeAmount: 0n,
      // Sell, plain tokens; the second bit says that it may trade in pieces, and the kind of signature sits from the sixth bit on.
      flags: (held.scheme === 'eip712' ? 0n : 64n) + (change.piece === undefined ? 0n : 2n),
      executedAmount: change.piece ?? 0n,
      signature: held.scheme === 'eip712' ? held.signature : concatHex([held.owner, held.signature]),
    };
    // Sold times the first price is bought times the second, so the customer gets exactly `toUser`.
    return encodeFunctionData({ abi: SETTLE, functionName: 'settle', args: [[sell, buy], [toUser, sold], [trade], [before, during, []]] });
  }

  filled(uid: Hex): Promise<bigint> {
    return this.client.readContract({ address: COW.settlement.address, abi: SETTLEMENT_ABI, functionName: 'filledAmount', args: [uid] });
  }
}
