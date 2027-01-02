import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NETWORK, type CowOrderWire, type OrderView, type Step, type TypedData, type WalletView } from '@intafaced/onchain-desk-contract';
import { FreezeUnanswered, hexOf, lowerHex } from '@intafaced/feature-kit';
import { partial } from '@intafaced/service-kit/testing';
import { permissionStep, placesRepeat, placesStop, takenBy, wayHomeOf, wrongIn, type Act } from '@intafaced/onchain-desk-contract/signed';
import { decodeFunctionData, encodeFunctionData, getAddress, keccak256, parseUnits, toHex, type Address, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { App } from '../../src/app.js';
import { lower, type Chain } from '../../src/chain/chain.js';
import { COW, tokenAt, TOKENS, type Token } from '../../src/chain/network.js';
import { fromAny } from '../../src/chain/way.js';
import { SETTLEMENT_ABI, TOKEN_ABI } from '../../src/cow/abi.js';
import { askDoubtful, finalAnswered, follows, matchTrades, scanOnce, writeOffer } from '../../src/chain/scanner.js';
import type { OrderBook, Outcome, PlacedOrder } from '../../src/cow/order-book.js';
import { orderUid } from '../../src/cow/order.js';
import { encodeRepeat, encodeStop, planId, readTerms, STOP_ORDER, throughAccount, type Call, type PlanParams } from '../../src/cow/plan.js';
import { cancellation, cancelOrder, draftOrder, submitOrder } from '../../src/domain/orders.js';
import { heldFor } from '../../src/domain/freeze.js';
import { placeOnce } from '../../src/domain/place.js';
import { draftRepeat, draftStop, readWallet, setApprovals, stopPlan, withdraw } from '../../src/domain/plans.js';
import { chainUnavailable, Refusal } from '../../src/errors.js';
import { Relay, type RelayedPlan } from '../../src/relay/relay.js';
import { must } from '../../src/must.js';
import { openDatabase, type Sql } from '../../src/store/db.js';
import { COW_STOP, cowStop } from '../support/cow-stop.js';
import { ownDatabase } from '../support/database.js';
import { MAX_OPEN_FOR, MAX_TOLERANCE_BPS, MemoryChain, REPEAT } from './memory-chain.js';

export const LIMITS = { address: REPEAT, maxOpenFor: MAX_OPEN_FOR, maxToleranceBps: MAX_TOLERANCE_BPS };

export const [USDC, WETH] = TOKENS as [Token, Token];
export const usdc = (whole: number): bigint => BigInt(Math.round(whole * 1e6));
export const eth = (whole: number): bigint => BigInt(Math.round(whole * 1e6)) * 10n ** 12n;

/** `beside`: the database of this test run. Each file gets one of its own next to it. */
export async function migrated(beside: string): Promise<Sql> {
  const url = await ownDatabase(beside);
  const cwd = fileURLToPath(new URL('../..', import.meta.url));
  const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
    cwd,
    env: { ...process.env, DATABASE_URL: url },
    encoding: 'utf8',
  });
  if (done.status !== 0) throw new Error(`migrations failed:\n${done.stdout}${done.stderr}`);
  return openDatabase(url, 5);
}

/** What another app, a false page or a person by hand can put into the same order account, and this desk could never have made. */
export const FOREIGN = [
  'many parts',
  'absurd tolerance',
  'in pieces',
  'buying',
  'pays a stranger',
  'more than it is worth',
  'another feed',
  'rubbish',
] as const;
export function foreign(
  kind: (typeof FOREIGN)[number],
  who: { wallet: Address; stranger: Address },
  now: number,
  salt: bigint,
  strike = 1_800,
): PlanParams {
  const word = toHex(salt, { size: 32 });
  const repeat = {
    sellToken: USDC.address,
    buyToken: WETH.address,
    receiver: who.wallet,
    sellPerPart: usdc(50),
    leastPerPart: 0n,
    appData: word,
  };
  const times = { parts: 2, firstAt: now + 200, every: 900, openFor: 900, toleranceBps: 300 };
  const cows = {
    receiver: who.wallet,
    sellAmount: eth(1),
    buyAmount: usdc(strike * 0.9),
    validTo: now + 7_200,
    strike: eth(strike),
    appData: word,
  };
  const ours = {
    sellToken: WETH.address,
    buyToken: USDC.address,
    receiver: who.wallet,
    sellAmount: eth(1),
    leastAmount: usdc(strike * 0.9),
    trigger: eth(strike),
    validTo: now + 7_200,
    appData: word,
  };
  const repeated = (change: object) => ({ handler: REPEAT, salt: word, staticInput: encodeRepeat({ ...repeat, ...times, ...change }) });
  const stopped = (change: object) => ({ handler: COW_STOP, salt: word, staticInput: cowStop({ ...cows, ...change }) });
  const byOurs = (change: object) => ({ handler: STOP_ORDER, salt: word, staticInput: encodeStop({ ...ours, ...change }) });
  switch (kind) {
    case 'many parts':
      return repeated({ parts: 1_001 });
    case 'absurd tolerance':
      return repeated({ toleranceBps: 20_000 });
    case 'in pieces':
      return stopped({ isPartiallyFillable: true });
    case 'buying':
      return stopped({ isSellOrder: false });
    case 'pays a stranger':
      return byOurs({ receiver: who.stranger });
    case 'more than it is worth':
      return byOurs({ leastAmount: usdc(strike) + 1n });
    case 'another feed':
      return stopped({ sellTokenPriceOracle: USDC.feed });
    case 'rubbish':
      return { handler: '0x000000000000000000000000000000000000dead', salt: word, staticInput: '0x1234' };
  }
}

/** The owner makes one order impossible, from the account that owns it. */
export const invalidate = (uid: Hex): Call => ({
  target: COW.settlement.address,
  callData: encodeFunctionData({ abi: SETTLEMENT_ABI, functionName: 'invalidateOrder', args: [uid] }),
});

const AT_A_BLOCK = new Set(['balance', 'allowance', 'filled', 'planAgreed', 'root', 'schedule', 'ask', 'priced', 'price', 'gaps']);

/** A person with a wallet of their own, for these tests alone: whoever reads this can sign for it, on a chain that is only in memory. */
export const PERSON = privateKeyToAccount(keccak256(toHex('a person in memory')));
/** What their wallet does with what we hand it. The types say nothing of the fields, as in a wallet, which is given plain JSON. */
const signs = ({ domain: { verifyingContract: at, ...domain }, types, primaryType, message }: TypedData): Promise<Hex> =>
  PERSON.signTypedData<Record<string, unknown>, string>({
    domain: { ...domain, ...(at === undefined ? {} : { verifyingContract: getAddress(at) }) },
    types,
    primaryType,
    message,
  });

/** CoW's order book in memory: it keeps what is offered, and forgets when it is told to. */
class MemoryBook {
  readonly held = new Map<Hex, { order: CowOrderWire; owner: Address }>();
  /** Everything it was ever offered. */
  readonly ever = new Set<Hex>();
  /** Every signed order it was ever shown. Whoever saw one can trade it, whatever the book answered. */
  readonly signed = new Map<Hex, { order: CowOrderWire; owner: Address }>();
  /** What it answers to signed orders. `refuses`: no for good, and it has the signature by then. `silent`: nothing, and nobody knows. */
  mood: 'takes' | 'refuses' | 'silent' = 'takes';
  private readonly dropped = new Set<Hex>();
  registerAppData = async () => ({ at: 'yes', value: null }) as const;
  status = async (uid: Hex): Promise<Outcome<'open' | 'cancelled'>> =>
    this.mood === 'silent'
      ? { at: 'unknown' }
      : this.dropped.has(uid)
        ? { at: 'yes', value: 'cancelled' }
        : this.held.has(uid)
          ? { at: 'yes', value: 'open' }
          : { at: 'no', reason: 'NotFound', text: 'not found' };
  cancel = async (uid: Hex): Promise<Outcome<null>> => {
    if (this.mood === 'silent') return { at: 'unknown' };
    if (this.held.delete(uid)) this.dropped.add(uid);
    return { at: 'yes', value: null };
  };
  place = async ({ order, from, scheme }: PlacedOrder): Promise<Outcome<null>> => {
    const uid = orderUid(order, from);
    if (scheme === 'eip712') {
      this.signed.set(uid, { order, owner: from.toLowerCase() as Address });
      if (this.mood === 'silent') return { at: 'unknown' };
      if (this.mood === 'refuses') return { at: 'no', reason: 'UnsupportedToken', text: 'it takes none of these now' };
    }
    this.ever.add(uid);
    this.held.set(uid, { order, owner: from.toLowerCase() as Address });
    return { at: 'yes', value: null };
  };
}

/** The desk's own rules, scanner and relay, in one process, on a chain in memory. Only the database is real. */
export class MemoryDesk {
  readonly book = new MemoryBook();
  /** What svc-identity says: who froze their account, or nothing at all. `asked`: what is done the moment it has been asked. */
  readonly identity: { readonly frozen: Set<string>; silent: boolean; asked: (person: string) => void } = {
    frozen: new Set(),
    silent: false,
    asked: () => undefined,
  };
  relay!: Relay;
  readonly app: App;
  /** Every order that this person ever signed, also one that never got to CoW. */
  readonly signed = new Map<Hex, { order: CowOrderWire; owner: Address }>();
  /** Told of every draft that the screen lets through, with what the person agreed to and what they read. */
  heard: (made: { steps: readonly Step[]; act: Act; wallet: Address; view: WalletView }) => Promise<void> = async () => undefined;

  constructor(
    readonly chain: MemoryChain,
    readonly sql: Sql,
  ) {
    // The class has a `block` that makes blocks; the desk asks for one by its number or hash under that name. Every question goes to one
    // of the nodes behind the address, and what that node cannot answer is an answer that did not come.
    const asked = new Proxy(partial<Chain>({}), {
      get: (nothing, name) => {
        const what: unknown = name === 'block' ? async (n: bigint | Hex) => chain.block_(n) : Reflect.get(chain, name);
        if (typeof what !== 'function') return what;
        const once = async (input: unknown[]) => {
          await chain.silence;
          return chain
            .asked(() => (what as (...x: unknown[]) => Promise<unknown>)(...input))
            .catch((err: unknown) => {
              throw err instanceof Error && err.message === 'no such block' ? chainUnavailable(err) : err;
            });
        };
        // As in the real one: a question that names a block by its hash is asked again when a node does not have it.
        return (...input: unknown[]) =>
          AT_A_BLOCK.has(String(name)) && String(input.at(-1)).length === 66 ? fromAny(() => once(input)) : once(input);
      },
    });
    this.app = {
      sql,
      practice: null,
      chain: asked,
      book: partial<OrderBook>(this.book),
      freeze: {
        frozen: async (person) => {
          this.identity.asked(person);
          if (this.identity.silent) throw new FreezeUnanswered('silent');
          return this.identity.frozen.has(person);
        },
      },
      settings: {
        fee: { bps: NETWORK.fee.mostBps, recipient: lowerHex(NETWORK.fee.recipient), label: 'TEST' },
        repeat: LIMITS,
        stops: true,
        repeatOrders: [LIMITS],
        maxOffMarketBps: 500,
        confirmations: 2,
        retrySeconds: 10,
        logsAgainMs: 1,
        relay: true,
        answersWithinMs: 60_000,
      },
      log: { info: () => undefined, warn: () => undefined },
    };
    this.restart();
  }

  /** Everything the process remembered is gone. */
  restart(): void {
    const { app } = this;
    this.relay = new Relay({
      chain: app.chain,
      book: app.book,
      log: app.log,
      plans: async (now) => {
        const rows = await app.sql<{ plan: Hex; account: Address; handler: Address; salt: Hex; static_input: Hex }[]>`
          SELECT p.plan, p.account, p.handler, p.salt, p.static_input FROM plans p
          WHERE p.ends_at >= ${now} AND EXISTS (SELECT 1 FROM schedules s WHERE s.account = p.account AND s.plan = p.plan AND s.revoked_block IS NULL)`;
        return rows.flatMap((row): RelayedPlan[] => {
          const params = { handler: row.handler, salt: row.salt, staticInput: row.static_input };
          const terms = readTerms(params, [LIMITS]);
          return terms === null ? [] : [{ id: row.plan, account: row.account, params, terms }];
        });
      },
      document: async () => null,
      retrySeconds: app.settings.retrySeconds,
      follows: (head) => follows(app, head),
      offers: (plan, uid) => writeOffer(app, { account: plan.account, uid, plan: plan.id }),
      held: (plan) => heldFor(app, plan.terms.receiver),
    });
  }

  async empty(): Promise<void> {
    await this
      .sql`TRUNCATE plans, elsewhere, offers, schedules, fundings, fills, invalidated, doubtful_blocks, later_events, scan_cursor, scan_checkpoints, signed_orders, turned_down, begun, app_data CASCADE`;
    await scanOnce(this.app, 0n);
  }
  /** A round that fails is tried again in the next one, as the server does. */
  scan = async (): Promise<void> => {
    await this.round(() => scanOnce(this.app, 0n));
    if (this.chain.finality !== 'hangs') await finalAnswered(this.app);
    await this.round(() => askDoubtful(this.app));
    await this.round(() => matchTrades(this.app));
    await this.hand();
  };
  /** Signed orders go to CoW and are looked after. Its waits go by the clock of the machine, which stands still here, so each round is due at once. */
  hand = async (): Promise<void> => {
    if (this.chain.people.size === 0) return;
    await this.sql`UPDATE signed_orders SET next_try_at = now()`;
    await this.round(() => placeOnce(this.app).then(() => undefined));
  };
  private async round(work: () => Promise<void>): Promise<void> {
    await work().catch((err: unknown) => {
      if (!(err instanceof Refusal) || this.chain.nodes.length === 0) throw err;
    });
  }
  /** Everything there is gets counted. A chain that replaced a longer one is first as long again: until then we cannot tell it from a node that is behind. */
  settle = async (): Promise<void> => {
    this.chain.mine(3 + Math.max(0, this.chain.highest - Number((await this.chain.latest()).number)));
    for (let i = 0; i < 3; i++) await this.scan();
  };
  /** What our service does by itself in so many seconds. */
  async pass(seconds: number, step = 20): Promise<void> {
    for (const end = this.chain.time + seconds; this.chain.time < end;) {
      this.chain.goTo(Math.min(this.chain.time + step, end));
      await this.scan();
      await this.round(() => this.relay.tick());
      // A node that never answers this must hold up nothing.
      if (this.chain.finality !== 'hangs') await this.relay.quiet();
    }
  }
  setPrice(dollars: number): void {
    this.chain.push(USDC, 100_000_000n);
    this.chain.push(WETH, BigInt(Math.round(dollars * 100)) * 1_000_000n);
  }

  view = async (wallet: Address): Promise<WalletView> => {
    const view = await readWallet(this.app, wallet);
    await this.holdsWhatItSays(view);
    return view;
  };
  /**
   * Two things that every answer has to keep, whatever happened before. Whatever this wallet placed up to the block that it names is in it, so nobody places
   * it a second time. And each sum in it is that of the orders it shows, so nothing is needed for an order that nobody can see, nor left out for one they can.
   */
  private async holdsWhatItSays(view: WalletView): Promise<void> {
    const at = BigInt(view.countedTo);
    const block = this.chain.block_(at);
    if (block?.hash === view.countedHash)
      for (const e of await this.chain.events(0n, at)) {
        const terms = e.kind === 'created' && e.account === view.account.toLowerCase() ? readTerms(e.params, [LIMITS]) : null;
        if (e.kind !== 'created' || terms?.receiver.toLowerCase() !== view.wallet.toLowerCase()) continue;
        const id = planId(e.params);
        if (![...view.plans, ...view.elsewhere].some((p) => p.id === id))
          throw new Error(`everything up to block ${at} is said to be here, and ${id} of block ${e.block} isn't`);
      }
    for (const b of view.balances) {
      const token = must(tokenAt(b.token), 'a coin of ours');
      const uses = view.plans.filter((p) => p.sellToken === b.token).reduce((n, p) => n + parseUnits(p.stillUses, token.decimals), 0n);
      const said = [b.neededForOrders, b.neededForPlans, b.neededFromAccount].map((x) => parseUnits(x, token.decimals));
      const shown = [takenBy(view, b.token, 'orders'), takenBy(view, b.token, 'plans'), uses];
      if (said.some((n, i) => n !== shown[i]))
        throw new Error(`${token.symbol}: ${said.join(', ')} is said to be needed, and the orders shown take ${shown.join(', ')}`);
    }
    // The app makes the way home itself. It has to be the same one, and everything that still runs has to be in it.
    const kept = JSON.stringify(view.withoutUs);
    if (JSON.stringify(wayHomeOf(hexOf(view.wallet), { ...view, plans: [], elsewhere: [] })) !== kept)
      throw new Error('the way home is another one than the app makes');
    const left = [...view.plans.filter((p) => p.canStop), ...view.elsewhere.filter((o) => o.handler !== null)].find(
      (o) => !kept.includes(o.id.slice(2)),
    );
    if (left) throw new Error(`${left.id} still runs, and the way home leaves it out`);
  }
  /**
   * The screen opens every step and refuses what it doesn't know, down to the last byte. So whatever this desk drafts has to pass there, or
   * nobody could order or end anything any more. Every random story goes through here.
   */
  private async opened<T extends { readonly steps: Step[] }>(
    wallet: Address,
    draft: Promise<T>,
    act: (is: T, view: WalletView) => Act | null,
  ): Promise<T> {
    const made = await draft;
    const view = await this.view(wallet).catch(() => null);
    const agreed = view === null || view.late ? null : act(made, view);
    const wrong = agreed && view && wrongIn(made.steps, agreed, { wallet, view });
    if (wrong) throw new Error(`the screen would refuse this step as ${wrong}: ${JSON.stringify(made.steps)}`);
    if (agreed && view) await this.heard({ steps: made.steps, act: agreed, wallet, view });
    return made;
  }
  repeat = (input: Omit<Parameters<typeof draftRepeat>[1], 'sellToken' | 'buyToken'>) =>
    this.opened(input.wallet, draftRepeat(this.app, { sellToken: USDC.address, buyToken: WETH.address, ...input }), (made) =>
      placesRepeat({
        id: made.planId,
        fee: this.app.settings.fee,
        terms: {
          sellToken: USDC.address,
          buyToken: WETH.address,
          receiver: input.wallet,
          sellPerPart: parseUnits(input.sellPerPart, USDC.decimals),
          leastPerPart: parseUnits(made.leastPerPart, WETH.decimals),
          parts: input.parts,
          firstAt: made.firstAt,
          every: input.everySeconds,
          openFor: input.openForSeconds,
          toleranceBps: input.toleranceBps,
        },
      }),
    );
  stop = (input: Omit<Parameters<typeof draftStop>[1], 'sellToken' | 'buyToken'>) =>
    this.opened(input.wallet, draftStop(this.app, { sellToken: WETH.address, buyToken: USDC.address, ...input }), (made) =>
      placesStop({
        id: made.planId,
        fee: this.app.settings.fee,
        terms: {
          sellToken: WETH.address,
          buyToken: USDC.address,
          receiver: input.wallet,
          sellAmount: parseUnits(input.sellAmount, WETH.decimals),
          leastAmount: parseUnits(made.terms.atLeast, USDC.decimals),
          trigger: parseUnits(input.trigger, 18),
          validTo: made.terms.endsAt,
        },
      }),
    );
  end = (wallet: Address, id: string) => {
    const draft = stopPlan(this.app, { id, walletText: wallet });
    return this.opened(wallet, draft, ({ steps }, view) => {
      const plans = view.plans.filter((p) => p.id === id);
      // Ended already, and nothing of it is left to end. The screen offers no stop then.
      if (steps.length === 0 && plans.every((p) => !p.canStop)) return null;
      // One that another app made is ended by the service too, but the screen doesn't offer that yet.
      return plans.length > 0 ? { does: 'end', plans } : null;
    });
  };
  approvals = (wallet: Address, to: 'needed' | 'nothing' = 'needed') =>
    this.opened(wallet, setApprovals(this.app, wallet, { to }), () => ({ does: 'allow', to }));
  /** The page makes this step itself, out of the two figures it shows: what is allowed now, and what the open orders need. */
  raises = (view: WalletView): Step[] =>
    view.balances.flatMap((b) => {
      const token = TOKENS.find((t) => t.address === b.token)!;
      const one = (of: 'orders' | 'plans', how: string, now: string, needed: string): Step[] => {
        if (how !== 'low') return [];
        const units = parseUnits(needed, token.decimals);
        const spender = of === 'orders' ? COW.vaultRelayer.address : COW.poller.address;
        const step = permissionStep(token.address, {
          wallet: view.wallet as Address,
          spender,
          now: parseUnits(now, token.decimals),
          units,
          label: '',
        });
        const wrong = wrongIn([step], { does: 'raise', token: token.address, of, units }, { wallet: view.wallet as Address, view });
        if (wrong) throw new Error(`the screen would refuse its own step as ${wrong}`);
        return [step];
      };
      return [
        ...one('orders', b.orderApproval, b.allowedForOrders, b.neededForOrders),
        ...one('plans', b.planApproval, b.allowedForPlans, b.neededForPlans),
      ];
    });
  /** The same way down, where the rest may be another app's and the person says that it isn't needed. */
  cuts = (view: WalletView): Step[] =>
    view.balances.flatMap((b) => {
      const token = TOKENS.find((t) => t.address === b.token)!;
      const one = (of: 'orders' | 'plans', how: string, now: string, needed: string): Step[] => {
        if (how !== 'shared') return [];
        const units = parseUnits(needed, token.decimals);
        const spender = of === 'orders' ? COW.vaultRelayer.address : COW.poller.address;
        const wallet = view.wallet as Address;
        const step = permissionStep(token.address, { wallet, spender, now: parseUnits(now, token.decimals), units, label: '' });
        const wrong = wrongIn([step], { does: 'cut', token: token.address, of, units }, { wallet, view });
        if (wrong) throw new Error(`the screen would refuse its own step as ${wrong}`);
        return [step];
      };
      return [
        ...one('orders', b.orderApproval, b.allowedForOrders, b.neededForOrders),
        ...one('plans', b.planApproval, b.allowedForPlans, b.neededForPlans),
      ];
    });
  home = (wallet: Address, othersAreDone = false) =>
    this.opened(wallet, withdraw(this.app, wallet, { othersAreDone }), () => ({ does: 'bring home' }));

  /** A swap or a limit order: the permission, the signature, and then it goes to the service, as the page does it. */
  async sign(give: {
    sell: Token;
    buy: Token;
    amount: string;
    atLeast: string;
    seconds: number;
    /** What happens once it is drafted. */
    before?: (uid: string) => Promise<void>;
  }): Promise<OrderView> {
    const wallet = PERSON.address;
    const draft = await this.opened(
      wallet,
      draftOrder(this.app, {
        wallet,
        sellToken: give.sell.address,
        buyToken: give.buy.address,
        sellAmount: give.amount,
        atLeast: give.atLeast,
        validForSeconds: give.seconds,
      }),
      () => ({ does: 'order', token: give.sell.address, units: parseUnits(give.amount, give.sell.decimals) }),
    );
    await give.before?.(draft.uid);
    for (const step of draft.steps)
      if (!(await this.holds(step)) || !this.chain.send(wallet, step.to, step.data).ok)
        throw new Error('the permission did not go through');
    const signature = await signs(draft.typedData);
    this.signed.set(draft.uid, { order: draft.order, owner: lower(wallet) });
    return submitOrder(this.app, { wallet, order: draft.order, signature });
  }
  /** Calls it back with a signature. It costs nothing, and whoever has the order already is not asked. */
  async callBack(uid: Hex): Promise<OrderView> {
    const { typedData } = await cancellation(this.app, uid);
    return cancelOrder(this.app, uid, await signs(typedData));
  }
  /** What its owner sends to make it impossible. */
  ruledOut = (uid: Hex) =>
    this.opened(
      PERSON.address,
      cancellation(this.app, uid).then(({ onChain }) => ({ steps: [onChain] })),
      () => ({ does: 'rule out', uid }),
    );

  /** What the page asks just before it sends a step. */
  async holds({ onlyIf }: Step): Promise<boolean> {
    if (onlyIf === null) return true;
    const { functionName, args } = decodeFunctionData({ abi: TOKEN_ABI, data: onlyIf.data as Hex });
    if (functionName !== 'allowance') throw new Error('the page asks something new');
    return toHex(await this.chain.allowance(onlyIf.to as Address, { owner: args[0], spender: args[1] }), { size: 32 }) === onlyIf.result;
  }
  /** The customer lets their own order account do these things. */
  asAccount = (wallet: Address, calls: readonly Call[]) => this.chain.send(wallet, COW.accounts.address, throughAccount(calls));
  approve = (token: Token, wallet: Address, units: bigint, spender: Address = COW.poller.address) =>
    this.chain.send(wallet, token.address, encodeFunctionData({ abi: TOKEN_ABI, functionName: 'approve', args: [spender, units] }));
}

/** A named no is an answer. Anything else is a fault. */
export async function answer<T>(ask: Promise<T>): Promise<T | string> {
  try {
    return await ask;
  } catch (err) {
    if (err instanceof Refusal) return err.code;
    throw err;
  }
}
