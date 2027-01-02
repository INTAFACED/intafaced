import { createHash } from 'node:crypto';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { lowerHex } from '@intafaced/feature-kit';
import { leavesDoor, toAmount, toInstant, type Leaves, type LeavesDoor } from '@intafaced/money-contract';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import { moreCardsAddress, payOnceAddress, payTogetherAddress } from '@intafaced/personal-pay-vault';
import { practiceKey, practicePoolPlace, practiceRunner, savingsPlace } from '@intafaced/savings-pool';
import { decodeFunctionData, erc20Abi, parseAbi, zeroAddress, type Abi } from 'viem';
import { privateKeyToAddress } from 'viem/accounts';
import { z } from 'zod';
import type { Act, Transaction } from './while-paused.js';

/** `off`: they stopped payments. `over day`: more than their limit for a day lets go now. `limit unanswered`: nobody could say either. */
export type Stopped = 'off' | 'over day' | 'limit unanswered';

export interface Dollars {
  readonly chainId: number;
  readonly token: string;
}
/** Where money goes and stays its person's own. No limit counts it, and whoever has to put money behind a trade now never waits for one. */
export interface OwnPlaces {
  /** Where trading takes money in, on each network that it does: in that coin and at that address, and nowhere else. */
  readonly trading: readonly (Dollars & { readonly to: string })[];
  /** Where Spending takes theirs in. Null: nobody can say, so that counts as a payment. */
  readonly spending: ((userId: string) => string) | null;
  /**
   * The contract that puts these dollars into their own savings, who of ours moves them there, and the pool where they lie. `together`: the one that takes a
   * part out for a payment of theirs, in the step that pays it. Null: there are no savings.
   */
  readonly savings: {
    readonly at: string;
    readonly runner: string;
    readonly together: string;
    readonly poolOf: (userId: string) => string;
  } | null;
  /**
   * The contract of the cards that somebody shares, and the one that every card pays through. It takes dollars only for a card that their owner signed, up to
   * that card's own limit for a day. Both addresses follow from their code. Left out: nobody here knows them.
   */
  readonly cards?: { readonly at: string; readonly pay: string } | undefined;
}
/** Where the TEST partner of svc-bank takes in this person's dollars, as `partner/pay_in.rs` there makes it. */
export const testSpending = (userId: string): string =>
  `0x${createHash('sha256').update(`INTAFACED TEST partner pay-in:${userId}`).digest('hex').slice(24)}`;

/** What pays somebody: by itself, with its number, out of the wallet or out of trading. */
interface Payment {
  readonly wallet: string;
  /** What it is paid out of, and under which number. `signature`: anybody who has it can hand it in, once and in that time. */
  readonly by:
    | { readonly from: 'wallet'; readonly nonce: number }
    | { readonly from: 'trading'; readonly nonce: number; readonly validFrom: string | null; readonly diesAt: string }
    | {
        readonly from: 'signature';
        readonly nonce: string;
        readonly validFrom: string | null;
        readonly diesAt: string;
        readonly yes?: true;
      };
  readonly to: string;
  /** `usd`: what the exchange counts in. */
  readonly coin: { readonly chainId: number; readonly token: string | null } | 'usd' | null;
  readonly amount: string | bigint;
  /** Another limit holds it, so only “off” does here. */
  readonly uncounted?: true;
  /** The signature doesn't say which coin it is of, so it was taken for dollars. */
  readonly unnamed?: true;
}
/**
 * Somebody else can fetch money with it, now or later. `lets fetch`: whoever that is counts it, or it is a coin that nobody counts, so only "off" holds it.
 * That is also said of whatever nobody here knows: while payments are stopped only what is known to take nothing away is signed.
 * `lets anybody fetch`: dollars, and somebody we don't know. How much and when would be theirs to choose, and the network shows it under no number of this
 * wallet, so no limit could count it. The same goes for what another contract pays somebody else at this person's word. Nothing in the app asks for one.
 */
type Pays = Payment | 'lets fetch' | 'lets anybody fetch' | Setting;
/** What the contract for protected accounts is told and pays nobody there. */
interface Setting {
  readonly setsAt: number;
  readonly data: string;
}

/** All by which protected money goes to an address. Without a limit there, or past it, each waits first. */
const OUT_OF_PROTECTED = parseAbi([
  'function pay(address account, address token, address to, uint256 units)',
  'function paySlowly(address account, address token, address to, uint256 units)',
]);
/** External: Safe 1.4.1, https://docs.safe.global/reference-smart-account: an account that is protected no more does whatever its owner tells it. */
const TO_SAFE = parseAbi([
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)',
  'function approveHash(bytes32 hash)',
]);
/** External: ERC-4626, https://eips.ethereum.org/EIPS/eip-4626: savings lie in the wallet, and whoever they are paid out to is named beside the amount. */
const OUT_OF_SAVINGS = parseAbi([
  'function withdraw(uint256 units, address receiver, address owner)',
  'function redeem(uint256 shares, address receiver, address owner)',
]);
/** The same contracts take money in for whoever is named beside the amount. */
const INTO_SAVINGS = parseAbi(['function deposit(uint256 units, address receiver)', 'function mint(uint256 shares, address receiver)']);
const RIGHTS = parseAbi([
  'function approve(address spender, uint256 units)',
  'function increaseAllowance(address spender, uint256 units)',
  'function setApprovalForAll(address spender, bool all)',
  // External: Permit2, https://docs.uniswap.org/contracts/permit2/reference/allowance-transfer
  'function approve(address token, address spender, uint160 units, uint48 until)',
]);
/**
 * Orders from the wallet lie in its own order account, and these only end them or bring home what is left. External: CoW Protocol,
 * https://docs.cow.fi/cow-protocol/reference/contracts/periphery/composable-cow; the last one is our own check of an amount.
 */
const ORDERS = parseAbi([
  'struct Hook { address target; uint256 value; bytes callData; bool allowFailure; bool isDelegateCall; }',
  'struct Proof { uint256 location; bytes data; }',
  'function executeOwnHooks(Hook[] hooks)',
  'function invalidateOrder(bytes uid)',
  'function remove(bytes32 order)',
  'function setRoot(bytes32 root, Proof proof)',
  'function revokeFromShed(address handler, address funder, address owner, bytes32 salt, uint96 epoch)',
  'function requireBalance(address token, address account, uint256 units)',
]);
/** Read as the network does, which knows no capital letters. Null: it isn't one of these. */
function decoded<const Known extends Abi>(abi: Known, data: string) {
  try {
    return decodeFunctionData({ abi, data: lowerHex(data) });
  } catch {
    return null;
  }
}

/** What this service knows of the dollars that count. */
interface Known {
  /** Those that savings are made of. */
  readonly dollars: Dollars | null;
  readonly isDollars: (coin: Payment['coin']) => boolean;
  /** Those of this text that are dollars on some network, or their savings: some name the coin and not where it is. */
  readonly named: (text: string) => Dollars | null;
  readonly savings: { readonly at: string; readonly runner: string; readonly together: string } | null;
  readonly cards: OwnPlaces['cards'];
  /** Their part of their savings pool. Whoever has it takes the dollars out there, so it is held like dollars. It isn't worth one each, so no limit can count it. */
  readonly shares: Dollars | null;
}
const isSame = (one: Dollars | null, coin: Payment['coin']): boolean =>
  one !== null && coin !== null && coin !== 'usd' && coin.chainId === one.chainId && coin.token === one.token;
const isWorthDollars = ({ isDollars, shares }: Known, coin: Payment['coin']): boolean => isDollars(coin) || isSame(shares, coin);
/** Null: another coin, or nobody. */
const fetches = (known: Known, coin: Payment['coin'], who: string): Pays => {
  const { savings, dollars, shares, cards } = known;
  const isOurs =
    (who.toLowerCase() === savings?.at.toLowerCase() && (isSame(dollars, coin) || isSame(shares, coin))) ||
    (who.toLowerCase() === cards?.at.toLowerCase() && isSame(dollars, coin));
  // It takes their part of the pool and never their dollars, and only with their word for that very payment, which is counted by its own signature.
  const paysTogether = who.toLowerCase() === savings?.together.toLowerCase() && isSame(shares, coin);
  return !isWorthDollars(known, coin) || isOurs || paysTogether ? 'lets fetch' : 'lets anybody fetch';
};

/** The wallet that is asked, in small letters, and on which network. */
interface Mine {
  readonly wallet: string;
  readonly chainId: number;
}
interface Told {
  readonly to: string;
  readonly value: bigint;
  readonly data: string;
  readonly operation: bigint;
  readonly gasPrice: bigint;
}
/**
 * What a Safe is told. Null: it pays dollars or the network's own coin into this wallet, and does nothing else. One that acts as another contract, or pays
 * whoever hands it in, can do anything. What another contract than the dollars does with a word about this wallet, nobody here knows, so "off" holds that.
 */
function paidBySafe({ wallet, chainId }: Mine, { to, value, data, operation, gasPrice }: Told, { isDollars }: Known): Pays | null {
  if (operation !== 0n || gasPrice !== 0n) return 'lets anybody fetch';
  if (value > 0n) return data === '0x' && to.toLowerCase() === wallet ? null : 'lets anybody fetch';
  const call = decoded(erc20Abi, data);
  if (call?.functionName !== 'transfer' || call.args[0].toLowerCase() !== wallet) return 'lets anybody fetch';
  return isDollars({ chainId, token: to.toLowerCase() }) ? null : 'lets fetch';
}
/** What another contract pays at this wallet's word, or could pay later. Null: it pays this wallet. Undefined: it is none of these. */
function paidByAnother(mine: Mine, data: string, known: Known): Pays | null | undefined {
  const safe = decoded(TO_SAFE, data);
  if (safe?.functionName === 'approveHash') return 'lets anybody fetch';
  if (safe !== null) {
    const [to, value, inner, operation, , , gasPrice] = safe.args;
    return paidBySafe(mine, { to, value, data: inner, operation: BigInt(operation), gasPrice }, known);
  }
  const into = decoded(INTO_SAVINGS, data);
  if (into !== null) return into.args[1].toLowerCase() === mine.wallet ? undefined : 'lets anybody fetch';
  const savings = decoded(OUT_OF_SAVINGS, data);
  if (savings === null) return undefined;
  return savings.args[1].toLowerCase() === mine.wallet ? null : 'lets anybody fetch';
}

/** One thing that the wallet's order account is told: it ends an order, takes a right back, or pays this wallet. */
function endsOne(wallet: string, data: string): boolean {
  const call = decoded(ORDERS, data);
  if (call?.functionName === 'setRoot') return BigInt(call.args[0]) === 0n;
  if (call !== null) return call.functionName !== 'executeOwnHooks';
  const coin = decoded(erc20Abi, data);
  if (coin?.functionName === 'approve') return coin.args[1] === 0n;
  return coin?.functionName === 'transfer' && coin.args[0].toLowerCase() === wallet;
}
function endsOrders(wallet: string, data: string): boolean {
  const call = decoded(ORDERS, data);
  if (call?.functionName !== 'executeOwnHooks') return call?.functionName === 'invalidateOrder';
  return call.args[0].every((one) => one.value === 0n && !one.isDelegateCall && endsOne(wallet, one.callData));
}

function paidByTransaction({ chainId, from, to, value, data, nonce }: Transaction, keeper: string | undefined, known: Known): Pays | null {
  const wallet = from.toLowerCase();
  const pays = { wallet, by: { from: 'wallet', nonce } } as const;
  const own = value === '0x' ? 0n : BigInt(value);
  // First, because a few of the network's own coins beside it would hide it. What goes along with money that comes in is a payment all the same.
  const another = paidByAnother({ wallet, chainId }, data, known);
  if (another !== undefined && (another !== null || own === 0n)) return another;
  if (own > 0n) return { ...pays, to: to.toLowerCase(), coin: { chainId, token: null }, amount: own };
  if (to.toLowerCase() === keeper?.toLowerCase()) {
    const out = decoded(OUT_OF_PROTECTED, data);
    if (out === null) return { setsAt: chainId, data };
    const [, token, who] = out.args;
    return { ...pays, to: who.toLowerCase(), coin: { chainId, token: token.toLowerCase() }, amount: 0n, uncounted: true };
  }
  const right = decoded(RIGHTS, data);
  // The contract for protected accounts takes money in for the person themselves.
  if (right !== null) {
    if (right.functionName === 'approve' && right.args[0].toLowerCase() === keeper?.toLowerCase()) return null;
    const [token, who, units] = right.args.length === 4 ? right.args : [to, ...right.args];
    const coin = { chainId, token: token.toLowerCase() };
    // Taking a right away is never held. Of another coin nobody knows whether 0 is an amount, or the name of a thing that this gives away.
    return units === 0n && right.functionName === 'approve' && isWorthDollars(known, coin) ? null : fetches(known, coin, who);
  }
  const call = decoded(erc20Abi, data);
  if (call?.functionName !== 'transfer' && call?.functionName !== 'transferFrom')
    return data === '0x' || endsOrders(wallet, data) ? null : 'lets fetch';
  const [who, units] = call.functionName === 'transfer' ? call.args : [call.args[1], call.args[2]];
  const coin = { chainId, token: to.toLowerCase() };
  if (units === 0n) return null;
  if (isSame(known.shares, coin)) return who.toLowerCase() === wallet ? null : 'lets anybody fetch';
  return { ...pays, to: who.toLowerCase(), coin, amount: units };
}

const text = (it: unknown): string => (typeof it === 'string' ? it : '');
/** One payment by a signature that others can hand in (EIP-3009). Taking one back is another type. */
const HANDED_IN = /^(Transfer|Receive)WithAuthorization$/;
/** The last second that a date can say. A signature without an end has a later one. */
const LAST = 253_402_300_799n;
/** External: https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/exchange-endpoint: what leaves an account there, each with its person's own signature. */
const FROM_EXCHANGE = /^HyperliquidTransaction:(Withdraw|SendToEvmWithData|UsdSend|SpotSend|SendAsset)$/;
/** Trading itself: who trades there and at what fee, and dollars that lie elsewhere in the same account. Neither takes anything out. */
const WITHIN_EXCHANGE = /^HyperliquidTransaction:(UsdClassTransfer|ApproveAgent|ApproveBuilderFee|UserSetAbstraction)$/;
/** The same in the words of ours for practice (`VenueIntent` in packages/venue-contracts). A trade has to be closed at any time, so nobody is asked about these. */
const WITHIN_PRACTICE =
  /^(place_order|place_orders|amend_order|replace_order|move_trigger|cancel_order|cancel_orders|schedule_cancel|update_leverage|update_isolated_margin|market_margin_transfer|spot_perps_transfer|set_account_mode|set_position_mode|create_sub_account|sub_account_transfer|move_position|approve_agent|revoke_agent|approve_builder_fee|staking_transfer|staking_delegate|borrow|repay)$/;
/** Words of ours that move no money: whose wallet it is, and what somebody wants to show or see. */
const SAYS_ONLY = /^(WalletProof|OpenPurchase|ShowTrading)$/;
/** Whom these words are for: us, or one part of us. */
const FOR_US = /^INTAFACED( |$)/;
/** What a friend signs for somebody else's protected account. */
const HELPS = /^(Recover|StandWithOwner)$/;
/** What goes to one of these, one for each coin, comes to whoever sent it, on the exchange's own network. */
const COMES_BACK = /^0x20{31}[0-9a-f]{8}$/;
/**
 * How long an exchange takes an order of this number. External: Hyperliquid, https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/nonces-and-api-wallets:
 * a number is a time in milliseconds, and is taken from a day before it until two days after it. Of ours for practice one counts in milliseconds
 * (packages/venue-practice) and one in millionths of a second (packages/venue-sim), both for as long. Neither takes a number of the other: it lies in 1970 or
 * thousands of years ahead. When it begins isn't said, so it counts from now on.
 */
const DAY_S = 86_400;
/** From here on a number can't be a time in milliseconds: that would be the year 5138. */
const IN_MILLIONTHS = 1e14;
const takenBy = {
  exchange: (nonce: number) => ({
    validFrom: toInstant(BigInt(Math.floor(nonce / 1_000) - DAY_S)),
    diesAt: toInstant(BigInt(Math.ceil(nonce / 1_000) + 2 * DAY_S)),
  }),
  practice: (nonce: number) => ({
    validFrom: null,
    diesAt: toInstant(BigInt(Math.ceil(nonce / (nonce < IN_MILLIONTHS ? 1_000 : 1_000_000)) + 2 * DAY_S)),
  }),
} as const;
/** An exchange trades several dollars, each under a name of its own with "USD" in it. Each counts as one. Its name can stand before more: "USDC:0x6d1e…". */
const isUsd = (coin: unknown): boolean => /USD/i.test(text(coin).split(/[:\s]/, 1)[0] ?? '');
/** An exchange can pay out smaller parts than a dollar coin has. What is left of the last one counts as a whole one. */
function inMillionths(amount: string): string {
  const [, whole, part = ''] = /^(\d+)(?:\.(\d+))?$/.exec(amount) ?? [];
  if (whole === undefined || part.length <= 6) return amount;
  return toAmount(BigInt(whole + part.slice(0, 6)) + (/[1-9]/.test(part.slice(6)) ? 1n : 0n));
}
const said = (json: string): Readonly<Record<string, unknown>> => {
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(json));
  } catch {
    return {};
  }
};

type Typed = Extract<Act, { is: 'typed' }>;
/** Only the fields that its type names are signed. Whatever else a page writes into the message, the exchange never sees. */
function signedOf({ primaryType, types, message }: Typed): Readonly<Record<string, unknown>> {
  const fields = z.array(z.object({ name: z.string() })).safeParse(types[primaryType]);
  return Object.fromEntries((fields.data ?? []).flatMap(({ name }) => (Object.hasOwn(message, name) ? [[name, message[name]]] : [])));
}

/** A whole number in any of the ways that it can be signed in. It throws where it is none, and then nothing is signed. */
const whole = (it: unknown): bigint => BigInt(z.union([z.string().min(1), z.number().int(), z.bigint()]).parse(it));
/** The coin whose own contract reads this signature. Null: nobody can tell. */
function namedBy({ domain }: Typed): Dollars | null {
  const token = text(domain.verifyingContract).toLowerCase();
  try {
    return { chainId: Number(whole(domain.chainId)), token: z.string().min(1).parse(token) };
  } catch {
    return null;
  }
}
/** Where nobody can tell, it is taken for dollars. */
const coinOf = (act: Typed, dollars: Dollars | null): Dollars | null => namedBy(act) ?? dollars;
/** A signature that can be handed in for longer may outlive what was true of its address when it was signed. Ours last for ten minutes. */
const OWN_LASTS_MS = 3_600_000;

function paidBySignature(act: Typed, { keeper, known }: { keeper: string | undefined; known: Known }): Pays | null {
  const { primaryType, from } = act;
  const { dollars } = known;
  const message = signedOf(act);
  const wallet = from.toLowerCase();
  if (HANDED_IN.test(primaryType)) {
    const coin = coinOf(act, dollars);
    if (!known.isDollars(coin)) return 'lets fetch';
    const [amount, after, before] = [whole(message.value), whole(message.validAfter), whole(message.validBefore)];
    const instant = (at: bigint) => toInstant(at > LAST ? LAST : at);
    const by = {
      from: 'signature',
      nonce: text(message.nonce).toLowerCase(),
      validFrom: after === 0n ? null : instant(after),
      diesAt: instant(before),
    } as const;
    const pays = { wallet, by, to: text(message.to).toLowerCase(), coin, amount };
    return amount === 0n ? null : namedBy(act) === null ? { ...pays, unnamed: true } : pays;
  }
  if (primaryType.startsWith('Permit')) {
    const coin = coinOf(act, dollars);
    // Some name the coin in the message, and are read by another contract than the coin's own.
    return fetches(known, known.named(JSON.stringify(message)) ?? coin, text(message.spender));
  }
  // Anybody can hand in what a Safe is told by signature. What it signs itself can be a payment too.
  if (primaryType === 'SafeMessage') return 'lets anybody fetch';
  if (primaryType === 'SafeTx') {
    const [value, operation, gasPrice] = [whole(message.value), whole(message.operation), whole(message.gasPrice)];
    const told = { to: text(message.to), value, data: text(message.data), operation, gasPrice };
    return paidBySafe({ wallet, chainId: Number(whole(act.domain.chainId)) }, told, known);
  }
  // It lets our contract put dollars into the pool that the plan names, which has to be their own. Only our own runner keeps to what somebody chose here.
  if (primaryType === 'SavingsPlan') {
    const isTheirs = known.shares !== null && text(message.pool).toLowerCase() === known.shares.token;
    return isTheirs && text(message.runner).toLowerCase() === known.savings?.runner ? 'lets fetch' : 'lets anybody fetch';
  }
  // A part of a payment out of their own savings. The contract puts it into their wallet and that payment in, or does nothing.
  if (primaryType === 'FromSavings') {
    const isTheirs = known.shares !== null && text(message.pool).toLowerCase() === known.shares.token;
    const isOurs = isSame(
      namedBy(act),
      known.shares && { chainId: known.shares.chainId, token: known.savings?.together.toLowerCase() ?? null },
    );
    return isTheirs && isOurs ? 'lets fetch' : 'lets anybody fetch';
  }
  // A swap. For how little it goes is up to whoever wrote it, so "off" holds it also when the other coin comes back to this wallet.
  if (primaryType === 'Order') {
    const to = text(message.receiver).toLowerCase();
    const isOthers = /^0x[0-9a-f]{40}$/.test(to) && to !== zeroAddress && to !== wallet;
    // What a contract of ours may take by a permit, it isn't meant to receive from a swap.
    return isOthers && isWorthDollars(known, known.named(text(message.sellToken))) ? 'lets anybody fetch' : 'lets fetch';
  }
  const shared = known.cards;
  if (shared && dollars !== null && text(act.domain.verifyingContract).toLowerCase() === shared.at.toLowerCase()) {
    const diesAt = () => {
      const at = whole(message.deadline);
      return toInstant(at > LAST ? LAST : at);
    };
    const by = (nonce: unknown) => ({ from: 'signature', nonce: text(nonce).toLowerCase(), validFrom: null, diesAt: diesAt() }) as const;
    // So much can leave in a day with it from now on, so it has to fit into what may leave today.
    if (primaryType === 'CardTerms' && text(message.holder).toLowerCase() !== wallet)
      return { wallet, by: by(message.slot), to: shared.at.toLowerCase(), coin: dollars, amount: whole(message.limit) };
    // A yes to one payment of somebody else, out of this wallet. It counts under that payment's own number.
    if (primaryType === 'ApproveCardPayment')
      return {
        wallet,
        by: { ...by(message.paymentId), yes: true },
        to: shared.pay.toLowerCase(),
        coin: dollars,
        amount: whole(message.amount),
      };
  }
  const pays = (at: keyof typeof takenBy, nonce: unknown, what: { coin: unknown; to: unknown; amount: unknown }): Payment => ({
    wallet,
    by: { from: 'trading', nonce: Number(nonce), ...takenBy[at](Number(nonce)) },
    to: text(what.to).toLowerCase(),
    coin: what.coin === undefined || isUsd(what.coin) ? 'usd' : null,
    amount: inMillionths(text(what.amount)),
  });
  if (FROM_EXCHANGE.test(primaryType)) {
    const { destination, destinationRecipient, token, amount, time, nonce } = message;
    const to = destination ?? destinationRecipient;
    return COMES_BACK.test(text(to).toLowerCase()) ? null : pays('exchange', time ?? nonce, { coin: token, to, amount });
  }
  // Whatever else is told an exchange of its own user can hand the whole account to somebody.
  if (primaryType.startsWith('HyperliquidTransaction:')) return WITHIN_EXCHANGE.test(primaryType) ? null : 'lets anybody fetch';
  const [app, there] = [text(act.domain.name), text(act.domain.verifyingContract).toLowerCase()];
  // Its orders. They are signed as one number, so nobody here can read them.
  if (primaryType === 'Agent') return app === 'Exchange' ? null : 'lets fetch';
  if (SAYS_ONLY.test(primaryType)) return FOR_US.test(app) ? null : 'lets fetch';
  if (HELPS.test(primaryType)) return keeper !== undefined && there === keeper.toLowerCase() ? null : 'lets fetch';
  // Practice says it in its own words (`buildTypedData` in packages/venue-sim).
  const kind = primaryType === 'Action' ? text(message.kind) : '';
  const { destination: to, asset: coin = null, amount, direction } = said(text(message.payload));
  if (kind === 'withdraw' || kind === 'usd_send') return pays('practice', message.nonce, { coin, to, amount });
  // Out of what somebody else trades for them it comes back to their own account.
  return WITHIN_PRACTICE.test(kind) || (kind === 'vault_transfer' && direction === 'withdraw') ? null : 'lets fetch';
}

/** Trading takes in dollars, on each of its networks, so whatever it takes in counts as dollars wherever else it goes. */
export function dollarsIn({ dollars, own }: { readonly dollars: Dollars | null; readonly own: OwnPlaces }): readonly Dollars[] {
  return dollars === null ? [] : [dollars, ...own.trading.map(({ chainId, token }) => ({ chainId, token }))];
}
/** Every coin that the app trades or counts, from the same lists. */
export function coinsIn(at: Parameters<typeof dollarsIn>[0]) {
  const all = [...dollarsIn(at), ...NETWORK.tokens.map(({ address }) => ({ chainId: NETWORK.chainId, token: address.toLowerCase() }))];
  return (coin: Dollars): boolean => all.some((one) => isSame(one, coin));
}
/**
 * Asked of svc-money right before a wallet that we made signs. Decided by what is signed: a plain transfer to an address, a payment that others hand in,
 * what trading pays out to somebody else, and whatever lets others fetch money. While payments are stopped nothing else is signed than what is known to
 * take nothing away: trading itself, taking something back, and money that comes home. A freeze holds trading too. Whatever sends the network's own coin
 * is a payment, also a swap out of it: anybody can write a few bytes beside a payment. `door` null: nobody counts anything here.
 */
export function whatLeaves(deps: {
  readonly door: LeavesDoor | null;
  readonly dollars: Dollars | null;
  readonly own: OwnPlaces;
  /** The contract for protected accounts on that network. */
  readonly keeperOn?: (chainId: number) => string | undefined;
  /** Whether a protected account is this person's own. Left out, and also when nobody can say: it isn't. */
  readonly ownAccount?: (userId: string, at: { readonly chainId: number; readonly to: string }) => Promise<boolean>;
  /** Whether a call to that contract takes nothing out and loosens nothing: the same list that a freeze goes by. Left out, and when nobody can say: it does. */
  readonly tightens?: (call: { readonly chainId: number; readonly data: string }) => Promise<boolean>;
}) {
  const { door, dollars, own, keeperOn, ownAccount, tightens } = deps;
  const all = dollarsIn({ dollars, own });
  const isDollars = (coin: Payment['coin']) => coin === 'usd' || all.some((one) => isSame(one, coin));
  const knownOf = (userId: string): Known => {
    const shares = own.savings && dollars && { chainId: dollars.chainId, token: own.savings.poolOf(userId.toLowerCase()).toLowerCase() };
    const named = (words: string) => [...all, ...(shares ? [shares] : [])].find(({ token }) => words.toLowerCase().includes(token)) ?? null;
    return { dollars, isDollars, named, savings: own.savings, cards: own.cards, shares };
  };
  const staysTheirs = (userId: string, { by, wallet, to, coin, uncounted }: Payment): boolean =>
    ((by.from === 'trading' || uncounted === true) && to === wallet) ||
    (coin !== null &&
      coin !== 'usd' &&
      own.trading.some((one) => one.chainId === coin.chainId && one.token === coin.token && one.to === to));
  /** No limit counts it, and a card or the bank pays others out of it, so "off" holds it. */
  const intoSpending = (userId: string, { to, coin }: Payment): boolean =>
    (coin === 'usd' || isSame(dollars, coin)) && to === own.spending?.(userId);
  /** Out of the wallet alone, sent by itself or by a signature that names its coin and goes at once: only there it is certain on which network it arrives. */
  const protects = async (userId: string, { by, to, coin, unnamed }: Payment): Promise<boolean> =>
    (by.from === 'wallet' ||
      (by.from === 'signature' && unnamed !== true && by.validFrom === null && Date.parse(by.diesAt) <= Date.now() + OWN_LASTS_MS)) &&
    coin !== null &&
    coin !== 'usd' &&
    coin.token !== null &&
    !!(await ownAccount?.(userId, { chainId: coin.chainId, to }));
  const paidBy = (act: Act, known: Known): Pays | null => {
    if (act.is === 'transaction') return paidByTransaction(act, keeperOn?.(act.chainId), known);
    if (act.is === 'typed') return paidBySignature(act, { keeper: keeperOn?.(Number(act.domain.chainId)), known });
    // Whoever has the key has all of it.
    if (act.is === 'key') return 'lets fetch';
    // As long as the short form of something else: a Safe takes that for its owner's word, and nobody can read here what it says.
    return act.bytes === 32 ? 'lets anybody fetch' : null;
  };
  const sendOf = ({ wallet, by, to, coin, amount: units }: Payment): Leaves['send'] => {
    const amount = !isDollars(coin) ? null : typeof units === 'bigint' ? toAmount(units) : units;
    if (by.from === 'trading') return { ...by, wallet, to, amount };
    if (coin === 'usd') throw new Error('a wallet pays in a coin of its network');
    const its = coin !== null && coin.token !== null && amount !== null ? { chainId: coin.chainId, token: coin.token } : null;
    if (by.from === 'wallet') return { ...by, coin: its, wallet, to, amount };
    if (amount === null || its === null) throw new Error('only dollars are counted by their signature');
    return { ...by, coin: its, wallet, to, amount };
  };
  /** What svc-money is told of it. Null: nothing of it is counted, and nobody else would count it. */
  const countedOf = async (userId: string, pays: Pays): Promise<Leaves['send']> => {
    if (typeof pays === 'string' || 'setsAt' in pays || pays.uncounted || intoSpending(userId, pays)) return null;
    if (!(await protects(userId, pays))) return sendOf(pays);
    const send = sendOf(pays);
    // A part of the app promises the same payment there by its number, so it has to hear that this one stays theirs.
    return send?.from === 'signature' ? { ...send, staysTheirs: true } : null;
  };
  /** Another owner, friends or heir, another wallet for every day, a higher limit and an account that is protected no more let somebody else at the money later, so "off" holds those too. */
  const asksNobody = async (userId: string, pays: Pays): Promise<boolean> => {
    if (typeof pays === 'string') return false;
    if ('setsAt' in pays) return !!(await tightens?.({ chainId: pays.setsAt, data: pays.data }).catch(() => false));
    return staysTheirs(userId, pays);
  };
  return async (userId: string, act: Act): Promise<Stopped | null> => {
    if (door === null) return null;
    try {
      const pays = paidBy(act, knownOf(userId));
      if (pays === null || (await asksNobody(userId, pays))) return null;
      // What goes into their own protected account or their Spending counts for nothing, and waits while payments are stopped.
      const { no } = await door.ask({ userId: userId.toLowerCase(), send: await countedOf(userId, pays) });
      if (no === null) return pays === 'lets anybody fetch' ? 'over day' : null;
      return no === 'over_day' ? 'over day' : no;
    } catch {
      return 'limit unanswered';
    }
  };
}

/**
 * Whether a wallet that we made pays nobody for this person now, so not even the network's fee for their own main key. It counts nothing. When nobody can
 * say it, that holds too.
 */
export const paysNobody =
  ({ door }: { readonly door: LeavesDoor | null }) =>
  async (userId: string): Promise<boolean> =>
    door !== null &&
    door.ask({ userId: userId.toLowerCase(), send: null }).then(
      ({ no }) => no === 'off',
      () => true,
    );

const addressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((one) => one.toLowerCase());
const coinSchema = z.object({ chainId: z.number().int().positive(), token: addressSchema });
const placesSchema = z.object({
  ...coinSchema.shape,
  /** Where trading takes money in, and in which coin. */
  trading: z.array(coinSchema.extend({ to: addressSchema })).max(20),
  /** `TEST`: at svc-bank's own partner for tests. */
  spending: z.enum(['TEST']).nullable(),
  /** `TEST`: svc-savings practises on this machine, with a runner that follows from the secret we share. */
  savings: z.enum(['TEST']).nullable(),
});
/** A wallet can't tell what it counts without all three, so with one of them missing the service doesn't start. */
export function leavesFromSetting(at: {
  readonly url: string | undefined;
  readonly secret: string | undefined;
  /** PROTOCOL_DOLLARS: which coin counts, and where it stays its person's own. */
  readonly dollars: string | undefined;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
}): Parameters<typeof whatLeaves>[0] {
  const { url, secret, s2s } = at;
  if (url === undefined) return { door: null, dollars: null, own: { trading: [], spending: null, savings: null } };
  if (secret === undefined || at.dollars === undefined)
    throw new Error('protocol.money_unset: with PROTOCOL_MONEY_URL set PROTOCOL_MONEY_SECRET and PROTOCOL_DOLLARS too');
  let json: unknown;
  try {
    json = JSON.parse(at.dollars);
  } catch {
    json = null;
  }
  const places = placesSchema.safeParse(json);
  if (!places.success)
    throw new Error(
      'protocol.dollars_invalid: PROTOCOL_DOLLARS is {"chainId", "token", "trading": [{"chainId", "token", "to"}], "spending": "TEST" or null, "savings": "TEST" or null}',
    );
  const { chainId, token, trading, spending, savings } = places.data;
  const pay = payOnceAddress(lowerHex(token));
  const inPractice = () => {
    const borrower = privateKeyToAddress(practiceKey('borrower', secret));
    return {
      at: savingsPlace(lowerHex(token)).address,
      runner: practiceRunner(secret).toLowerCase(),
      together: payTogetherAddress(payOnceAddress(lowerHex(token))),
      // As svc-savings has it: in practice everybody has a pool of their own.
      poolOf: (userId: string) => practicePoolPlace(lowerHex(token), borrower, userId).address.toLowerCase(),
    };
  };
  return {
    door: leavesDoor({ url, secret, s2s, timeoutMs: 2_000 }),
    dollars: { chainId, token },
    own: {
      trading,
      spending: spending === null ? null : testSpending,
      savings: savings === null ? null : inPractice(),
      cards: { at: moreCardsAddress(pay).toLowerCase(), pay: pay.toLowerCase() },
    },
  };
}
