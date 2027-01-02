/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON */
/**
 * A stand-in for Hyperliquid's testnet, as its own process. NOT Hyperliquid: it answers in the shapes read from the real
 * testnet on 22 December 2026, and where the docs are silent it can be told to behave either way (`/_fake/set`).
 *
 * With `PRACTICE_KEEP`, a file, it is the exchange that the beta's guests practise on (tooling/beta/beta-rooms-list.mjs). Then everybody has
 * 5,000 that aren't real, prices move, what happened is written into that file before anybody is told, and nothing of `/_fake/` answers.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { deserialize, serialize } from 'node:v8';
import { compare, formatAmount, min, mul, parseAmount, sub, type Amount } from '@intafaced/money-math';
import {
  USER_SIGNED_TYPES,
  actionHash,
  l1TypedData,
  recoverTypedDataSigner,
  userSignedTypedData,
  type MsgpackValue,
} from '@intafaced/venue-hyperliquid';

type J = any; // raw JSON from the wire

const KEEP = process.env.PRACTICE_KEEP ?? '';

const settings = {
  /** The venue's clock against ours. */
  clockOffsetMs: 0,
  /** Somebody whom nobody gave anything has this much. Empty: they have no account. */
  everybodyHas: KEEP ? '5000' : '',
  /** What happens to the answer of the next orders. All but `lost_before_handling` handle the order all the same. */
  answer: 'normal' as 'normal' | 'dropped' | 'dropped_late' | 'html502' | 'lost_before_handling',
  /** How many orders the setting above still applies to. */
  answerFor: 0,
  /** Orders with these ids never arrive, however often they are sent. Everybody else's do. */
  loseOrders: [] as string[],
  /** P2: how each recipient's share is rounded. */
  rounding: 'floor8' as 'floor8' | 'floor6' | 'exact' | 'from_nominal_fee',
  /** P3: whether a recipient must already be a user. */
  recipientMustExist: true,
  /** P4: whether a second order with the same cloid is refused. */
  refuseSameCloid: false,
  /** Orders fill in this many pieces, */
  pieces: 1,
  /** this many milliseconds apart. The real one puts them all in the same millisecond (16 seen at once on the testnet). */
  piecesApartMs: 0,
  /** Fills carry a time this much before the order arrived: the matching engine has its own clock. */
  fillsStampedEarlyMs: 0,
  /** New fills show up in the fill lists only after this long. */
  fillsShownAfterMs: 0,
  /** Reads that answer as if the account had nothing: orderStatus, frontendOpenOrders, historicalOrders, userFillsByTime, userFills. */
  blind: [] as string[],
  /** Reads that fail with HTTP 500, by type, or by type and address ("referral 0x..."). */
  failing: [] as string[],
  /** So many old orders stand in the history of everybody, made elsewhere: accounts that are years old. */
  oldRows: 0,
  /** These accounts trade elsewhere too: so many trades, one in each millisecond from this moment of the venue's time on. */
  busyElsewhere: null as null | { users: string[]; trades: number; from: number },
  /** Reads that are answered with `null`, by type. */
  nulls: [] as string[],
  /** The next this many requests of any kind are answered with HTTP 429 and this Retry-After, in seconds. */
  tooManyFor: 0,
  retryAfter: 1,
  /** How long every question and every order is on its way, as over a real line. */
  answersAfterMs: 0,
  /** Fee approvals are answered with a gateway page and dropped. */
  loseApprovals: false,
  /** Pieces get trade ids that count from here, on every coin, so ids repeat across coins. 0 turns it off. */
  repeatTradeIdsFrom: 0,
  /** How long a new order stays unknown to `orderStatus`. */
  orderShownAfterMs: 0,
  fillsPage: 2000,
  /**
   * What the real one does with an order above the approved maximum, or while the builder's account is too small, is not documented. Here
   * it refuses. With this it takes the order without the fee.
   */
  withoutFee: false,
  /** Whether `orderStatus` leaves the size of a partly filled open order as it was at the start. */
  staleOpenSize: false,
  /** A venue fault: it does not pay this much of what it owes, in percent. */
  underpayPercent: 0,
  /**
   * The venue has several servers, and each request goes to one of them at random. A number is how many milliseconds that one
   * lags behind; `{ standsAt }` is one that stands still at that moment of the venue's time. Empty: one server, always up to date.
   */
  servers: [] as (number | { standsAt: number })[],
  /** These questions always go to a server that stands still at this moment. */
  old: null as { types: string[]; standsAt: number } | null,
  /** The next this many fills are never shown in any list. */
  hideFills: 0,
  /** And now they are shown after all. */
  showHidden: false,
  /** So many orders, placed elsewhere, wait in the book of everybody. They come first in every list of waiting orders. */
  waitingElsewhere: 0,
  /** Such a list, by type, ends after so many entries and does not say so. `openOrders` is the one that the real one never ended early. */
  endsAfter: {} as Record<string, number>,
  /** The next this many questions about a maximum go to a server from before the last approval. */
  oldMaximums: 0,
};

const now = (): number => Date.now() + settings.clockOffsetMs;
const COINS = [
  { name: 'SOL', szDecimals: 2, price: parseAmount('200') },
  { name: 'BTC', szDecimals: 5, price: parseAmount('50000') },
  { name: 'OLD', szDecimals: 1, price: parseAmount('1'), isDelisted: true },
  { name: 'ETH', szDecimals: 4, price: parseAmount('4000') },
  { name: 'HYPE', szDecimals: 2, price: parseAmount('35') },
  { name: 'LINK', szDecimals: 1, price: parseAmount('18') },
  { name: 'DOGE', szDecimals: 0, price: parseAmount('0.25') },
];
/** Two slow waves, the same for everybody and after every start. At most 1.4% away from where it began. */
const wave = (t: number): number => 1 + Math.sin(t / 6_300_000) / 90 + Math.sin(t / 2_070_000) / 400;
/** The price now. A test needs one that stands still. Written as the real one writes it, with five digits. */
const priceNow = (coin: { price: Amount }): Amount =>
  KEEP ? parseAmount(String(Number((Number(formatAmount(coin.price)) * wave(now())).toPrecision(5)))) : coin.price;
const VENUE_FEE = parseAmount('0.00045');

interface User {
  value: Amount;
  mode: string;
  /** For each builder every maximum there ever was, with its moment. */
  approvals: Map<string, { at: number; max: number }[]>;
  rewards: Amount;
}
interface Order {
  oid: number;
  user: string;
  asset: number;
  buy: boolean;
  price: Amount;
  size: Amount;
  left: Amount;
  cloid: string | null;
  status: string;
  at: number;
  reduceOnly: boolean;
  endedAt: number;
  builder: { b: string; f: number; s?: { b: string; s: number }[] } | null;
}
const users = new Map<string, User>();
const agents = new Map<string, string>();
/** Transfers as `userNonFundingLedgerUpdates` lists them, the same row for both sides. */
const transfers: { time: number; hash: string; delta: J }[] = [];
/** What the first transfer to an address without an account costs. */
const NEW_ACCOUNT = parseAmount('1');
/** Its lists of money always name one decimal: "101.0". */
const withPoint = (v: Amount): string => (formatAmount(v).includes('.') ? formatAmount(v) : `${formatAmount(v)}.0`);
const nonces = new Map<string, Set<number>>();
const orders: Order[] = [];
const fills: { user: string; shownAt: number; happened: number; row: J }[] = [];
let nextOid = 1_000;
let nextTid = 0;
/** Every order message that reached the venue, handled or not. */
let orderMessages = 0;
/** Every request, by type and by the user it asks about. */
const requests: { type: string; user: string; at: number; points: number; fromTest: boolean; fromCopy: boolean }[] = [];
/**
 * What each request costs of the 1,200 points that one IP address has in a minute. External: Hyperliquid, "Rate limits and user limits". It is
 * worked out here once more and not taken from the service, so that a mistake there is seen.
 */
const LIGHT = ['l2Book', 'allMids', 'clearinghouseState', 'orderStatus', 'spotClearinghouseState', 'exchangeStatus'];
const LONG = ['historicalOrders', 'userFills', 'userFillsByTime', 'userNonFundingLedgerUpdates'];
const pointsOf = (type: string, rows = 0): number =>
  type.startsWith('exchange ')
    ? 1
    : type === 'userRole'
      ? 60
      : LIGHT.includes(type)
        ? 2
        : 20 + (LONG.includes(type) ? Math.floor(rows / 20) : 0);
const positions = new Map<string, Amount>();
/** The venue's own books: what each fill owed each address, and what it really paid. Only tests can read them. */
const books: { address: string; cloid: string | null; tid: number; stamped: number; at: number; owed: Amount; paid: Amount }[] = [];
/** Every credit with its moment, so an older view of a total can be given. */
const credits: { address: string; at: number; amount: Amount }[] = [];
const outside: { address: string; at: number; amount: Amount }[] = [];
/** Every account state that was given out: when, and the moment it was about. Whoever has one from after a reading can date what follows. */
const views: { user: string; at: number; about: number }[] = [];

const approve = (address: string, builder: string, max: number): void => {
  const { approvals } = user(address);
  approvals.set(builder, [...(approvals.get(builder) ?? []), { at: now(), max }]);
};
const maximumAt = (address: string, builder: string, t = Number.POSITIVE_INFINITY): number =>
  users
    .get(address)
    ?.approvals.get(builder)
    ?.findLast((a) => a.at <= t)?.max ?? 0;

/** Since when every list hides this account's trades: then the servers stand still, and their own clock with them. */
let blindSince = Number.POSITIVE_INFINITY;

const user = (address: string): User => {
  let u = users.get(address);
  if (!u) users.set(address, (u = { value: 0n, mode: 'default', approvals: new Map(), rewards: 0n }));
  return u;
};
/** Somebody it has never heard of, when everybody has money. */
const meet = (address: string): void => {
  if (settings.everybodyHas && !users.has(address) && !agents.has(address)) user(address).value = parseAmount(settings.everybodyHas);
};
const trimTo = (v: Amount, decimals: number): Amount => v - (v % 10n ** BigInt(18 - decimals));

function end(order: Order, status: string): void {
  order.status = status;
  order.endedAt = Math.min(order.endedAt, now());
}

function pay(order: Order, notional: Amount, tid: number, stamped: number): Amount {
  const { b, f, s = [] } = order.builder!;
  const nominal = (notional * BigInt(f)) / 100_000n;
  const fee = trimTo(nominal, 6);
  let left = fee;
  for (const part of s) {
    const base = settings.rounding === 'from_nominal_fee' ? nominal : fee;
    let amount = (base * BigInt(part.s)) / 100_000n;
    if (settings.rounding === 'floor8' || settings.rounding === 'from_nominal_fee') amount = trimTo(amount, 8);
    if (settings.rounding === 'floor6') amount = trimTo(amount, 6);
    left -= amount;
    const paid = amount - (amount * BigInt(settings.underpayPercent)) / 100n;
    user(part.b).rewards += paid;
    credits.push({ address: part.b, at: now(), amount: paid });
    books.push({ address: part.b, cloid: order.cloid, tid, stamped, at: now(), owed: amount, paid });
  }
  user(b).rewards += left;
  credits.push({ address: b, at: now(), amount: left });
  return fee;
}

let lastStamp = 0;
function fill(order: Order, size: Amount, pieces: number): void {
  const coin = COINS[order.asset]!;
  const step = 10n ** BigInt(18 - coin.szDecimals);
  const piece = (size / step / BigInt(pieces)) * step;
  // The engine's clock is behind, but it never goes back: 17,916 trades on the test network, and none out of sequence.
  const at = (lastStamp = Math.max(lastStamp, now() - settings.fillsStampedEarlyMs));
  const price = priceNow(coin);
  const place = `${order.user} ${coin.name}`;
  for (let i = 0; i < pieces; i++) {
    const sz = i === pieces - 1 ? size - piece * BigInt(pieces - 1) : piece;
    if (sz === 0n) continue;
    const notional = mul(price, sz);
    const tid = settings.repeatTradeIdsFrom > 0 ? settings.repeatTradeIdsFrom + i : 100_000_000_000 + (nextTid += randomInt(1, 9));
    const appFee = order.builder ? pay(order, notional, tid, at + i * settings.piecesApartMs) : 0n;
    const hidden = settings.hideFills > 0;
    if (hidden) settings.hideFills -= 1;
    const before = positions.get(place) ?? 0n;
    positions.set(place, order.buy ? before + sz : before - sz);
    fills.push({
      user: order.user,
      happened: now(),
      shownAt: hidden ? Number.POSITIVE_INFINITY : now() + settings.fillsShownAfterMs,
      row: {
        coin: coin.name,
        px: formatAmount(price),
        sz: formatAmount(sz),
        side: order.buy ? 'B' : 'A',
        time: at + i * settings.piecesApartMs,
        startPosition: formatAmount(before),
        dir: 'Open Long',
        closedPnl: '0.0',
        hash: '0x',
        oid: order.oid,
        crossed: true,
        fee: formatAmount(trimTo(mul(notional, VENUE_FEE), 6) + appFee),
        ...(appFee > 0n ? { builderFee: formatAmount(appFee) } : {}),
        tid,
        ...(order.cloid ? { cloid: order.cloid } : {}),
        feeToken: 'USDC',
        twapId: null,
      },
    });
    order.left -= sz;
  }
  if (order.left === 0n) end(order, 'filled');
}

class Unreadable extends Error {}
/** Like the real one: known keys, put in the venue's own order before hashing. Anything else is refused as unreadable. */
function shaped(value: J, keys: readonly string[], optional: readonly string[] = []): J {
  if (value === null || typeof value !== 'object') throw new Unreadable();
  for (const k of Object.keys(value)) if (!keys.includes(k)) throw new Unreadable();
  for (const k of keys) if (value[k] === undefined && !optional.includes(k)) throw new Unreadable();
  return Object.fromEntries(keys.filter((k) => value[k] !== undefined).map((k) => [k, value[k]]));
}
function canonicalOrder(action: J): J {
  const a = shaped(action, ['type', 'orders', 'grouping', 'builder'], ['builder']);
  a.orders = a.orders.map((o: J) => shaped(o, ['a', 'b', 'p', 's', 'r', 't', 'c'], ['c']));
  if (a.builder) {
    a.builder = shaped(a.builder, ['b', 'f', 's'], ['s']);
    if (a.builder.s) a.builder.s = a.builder.s.map((s: J) => shaped(s, ['b', 's']));
  }
  return a;
}
const signatureOf = (s: J): string =>
  `0x${s.r.slice(2).padStart(64, '0')}${s.s.slice(2).padStart(64, '0')}${Number(s.v).toString(16).padStart(2, '0')}`;
const err = (response: string): J => ({ status: 'err', response });
const line = (status: J): J => ({ status: 'ok', response: { type: 'order', data: { statuses: [status] } } });

function useNonce(signer: string, nonce: number): string | null {
  if (nonce < now() - 2 * 86_400_000 || nonce > now() + 86_400_000) return `Invalid nonce: ${nonce} is out of range`;
  const used = nonces.get(signer) ?? new Set();
  nonces.set(signer, used);
  if (used.has(nonce)) return `Invalid nonce: duplicate nonce ${nonce}`;
  used.add(nonce);
  return null;
}

function placeOrder(account: string, action: J): J {
  const o = action.orders[0];
  const coin = COINS[o.a];
  if (!coin || coin.isDelisted) return line({ error: `Order has invalid asset. asset=${o.a}` });
  const price = parseAmount(o.p);
  const size = parseAmount(o.s);
  if (compare(mul(price, size), parseAmount('10')) < 0) return line({ error: `Order must have minimum value of $10. asset=${o.a}` });
  const mayCharge =
    !action.builder ||
    (maximumAt(account, action.builder.b) >= action.builder.f &&
      compare(users.get(action.builder.b)?.value ?? 0n, parseAmount('100')) >= 0);
  const b = settings.withoutFee && !mayCharge ? undefined : action.builder;
  if (b) {
    if (b.f > 100) return line({ error: 'Builder fee is too high.' });
    if (maximumAt(account, b.b) < b.f) return line({ error: `Builder fee has not been approved. asset=${o.a}` });
    if (compare(users.get(b.b)?.value ?? 0n, parseAmount('100')) < 0)
      return line({ error: 'Builder has insufficient balance to be approved.' });
    if (settings.recipientMustExist && (b.s ?? []).some((s: J) => !users.has(s.b)))
      return line({ error: 'Builder fee recipient does not exist.' });
  }
  if (settings.refuseSameCloid && o.c && orders.some((x) => x.user === account && x.cloid === o.c))
    return line({ error: 'Duplicate cloid.' });
  if (compare(mul(price, size), mul(user(account).value, parseAmount('20'))) > 0)
    return line({ error: `Insufficient margin to place order. asset=${o.a}` });
  const order: Order = {
    oid: nextOid++,
    user: account,
    asset: o.a,
    buy: o.b,
    price,
    size,
    left: size,
    cloid: o.c ?? null,
    status: 'open',
    at: now(),
    reduceOnly: o.r === true,
    endedAt: Number.POSITIVE_INFINITY,
    builder: b ?? null,
  };
  orders.push(order);
  const market = priceNow(coin);
  const crosses = o.b ? compare(price, market) >= 0 : compare(price, market) <= 0;
  if (crosses) {
    if (o.r) {
      // Cut to the position it closes, and still reported with nothing left: as seen on the testnet.
      const held = positions.get(`${account} ${coin.name}`) ?? 0n;
      const closable = min(size, o.b ? (held < 0n ? -held : 0n) : held > 0n ? held : 0n);
      if (closable === 0n) {
        orders.pop();
        return line({ error: `Reduce only order would increase position. asset=${o.a}` });
      }
      fill(order, closable, settings.pieces);
      order.left = 0n;
      end(order, 'filled');
      return line({ filled: { totalSz: formatAmount(closable), avgPx: formatAmount(market), oid: order.oid } });
    }
    fill(order, size, settings.pieces);
    return line({ filled: { totalSz: o.s, avgPx: formatAmount(market), oid: order.oid } });
  }
  if (o.t.limit.tif === 'Ioc') {
    end(order, 'iocCancelRejected');
    return line({ error: `Order could not immediately match against any resting orders. asset=${o.a}` });
  }
  return line({ resting: { oid: order.oid } });
}

async function exchange(body: J): Promise<J> {
  const { action, nonce, signature } = body;
  if (action.type === 'usdSend') {
    const name = 'HyperliquidTransaction:UsdSend';
    const typed = userSignedTypedData(name, USER_SIGNED_TYPES[name], { ...action, time: BigInt(action.time) }, action.signatureChainId);
    const signer = await recoverTypedDataSigner(typed, signatureOf(signature));
    const amount = parseAmount(action.amount);
    if (!signer || !users.has(signer)) return err(`Must deposit before performing actions. User: ${signer}`);
    if (compare(user(signer).value, amount) < 0) return err('Insufficient balance for withdrawal.');
    const bad = useNonce(signer, nonce);
    if (bad) return err(bad);
    // The fee for a new account comes out of the amount: 101 leave, 100 arrive. Seen on the test network, 24 December 2026.
    const to = action.destination.toLowerCase();
    const fee = users.has(to) ? 0n : NEW_ACCOUNT;
    if (compare(amount, fee) < 0) return err('Insufficient balance for withdrawal.');
    user(signer).value -= amount;
    user(to).value += amount - fee;
    transfers.push({
      time: now(),
      hash: `0x${(transfers.length + 1).toString(16).padStart(64, '0')}`,
      delta: { type: 'internalTransfer', usdc: withPoint(amount), user: signer, destination: to, fee: withPoint(fee) },
    });
    return { status: 'ok', response: { type: 'default' } };
  }
  if (action.type === 'approveBuilderFee' || action.type === 'approveAgent') {
    const name = action.type === 'approveAgent' ? 'HyperliquidTransaction:ApproveAgent' : 'HyperliquidTransaction:ApproveBuilderFee';
    const typed = userSignedTypedData(name, USER_SIGNED_TYPES[name], { ...action, nonce: BigInt(action.nonce) }, action.signatureChainId);
    const signer = await recoverTypedDataSigner(typed, signatureOf(signature));
    if (signer) meet(signer);
    if (!signer || !users.has(signer)) return err(`Must deposit before performing actions. User: ${signer}`);
    const bad = useNonce(signer, nonce);
    if (bad) return err(bad);
    if (action.type === 'approveAgent') agents.set(action.agentAddress.toLowerCase(), signer);
    else approve(signer, action.builder.toLowerCase(), Math.round(Number(action.maxFeeRate.replace('%', '')) * 1000));
    return { status: 'ok', response: { type: 'default' } };
  }
  if (action.type !== 'order') throw new Unreadable();
  const canonical = canonicalOrder(action);
  const expiresAfter = body.expiresAfter ?? null;
  const hash = actionHash(canonical as MsgpackValue, null, BigInt(nonce), expiresAfter === null ? null : BigInt(expiresAfter));
  const signer = await recoverTypedDataSigner(l1TypedData(hash), signatureOf(signature));
  const account = signer === null ? undefined : users.has(signer) ? signer : agents.get(signer);
  if (!account) return err(`User or API Wallet ${signer} does not exist.`);
  if (expiresAfter !== null && now() > expiresAfter) return err(`Order expired at ${expiresAfter}`);
  const bad = useNonce(signer!, nonce);
  if (bad) return err(bad);
  return placeOrder(account, canonical);
}

const signed = (f: { row: J }): Amount => (f.row.side === 'B' ? parseAmount(f.row.sz) : -parseAmount(f.row.sz));
/** What was left of an order at a moment of the venue's time. */
const leftAt = (o: Order, t: number): Amount =>
  o.endedAt <= t
    ? o.left
    : o.size - fills.filter((f) => f.row.oid === o.oid && f.happened <= t).reduce((sum, f) => sum + parseAmount(f.row.sz), 0n);
const statusAt = (o: Order, t: number): string => (o.endedAt <= t ? o.status : 'open');
const orderRow = (o: Order, t = Number.POSITIVE_INFINITY): J => ({
  coin: COINS[o.asset]!.name,
  side: o.buy ? 'B' : 'A',
  limitPx: formatAmount(o.price),
  sz: formatAmount(leftAt(o, t)),
  oid: o.oid,
  timestamp: o.at,
  origSz: formatAmount(o.size),
  cloid: o.cloid,
});
const positionsAt = (u: string, t: number): J[] =>
  COINS.map((c) => ({
    coin: c.name,
    held: fills.filter((f) => f.user === u && f.row.coin === c.name && f.happened <= t).reduce((sum, f) => sum + signed(f), 0n),
  }))
    .filter((p) => p.held !== 0n)
    .map((p) => ({ type: 'oneWay', position: { coin: p.coin, szi: formatAmount(p.held) } }));

const shownFills = (u: string, t: number): J[] => [
  ...fills
    .filter((f) => f.user === u && (f.shownAt <= t || (settings.showHidden && f.shownAt === Number.POSITIVE_INFINITY)) && f.happened <= t)
    .map((f) => f.row),
  ...elsewhere(u, t),
];
function elsewhere(u: string, t: number): J[] {
  const busy = settings.busyElsewhere;
  if (!busy?.users.includes(u)) return [];
  const row = { coin: 'ETH', px: '4000', sz: '0.01', side: 'B', fee: '0.01', feeToken: 'USDC', cloid: null, dir: 'Open Long' };
  return Array.from({ length: Math.max(0, Math.min(busy.trades, t - busy.from + 1)) }, (_, n) => ({
    ...row,
    time: busy.from + n,
    tid: 9_000_000 + n,
    oid: 9_000_000 + n,
    startPosition: formatAmount(parseAmount('0.01') * BigInt(n)),
  }));
}

function waitingFor(there: Order[], type: string, t: number): J[] {
  const row = { coin: 'ETH', side: 'B', limitPx: '1000', sz: '1', origSz: '1', timestamp: 1 };
  return [
    ...Array.from({ length: settings.waitingElsewhere }, (_, n) => ({ ...row, oid: 8_000_000 + n })),
    ...there.filter((o) => statusAt(o, t) === 'open').map((o) => orderRow(o, t)),
  ].slice(0, settings.endsAfter[type]);
}

/** The moment of the venue's time that the server answering this request is at. */
function serverTime(type: string): number {
  if (settings.old?.types.includes(type)) return Math.min(now(), settings.old.standsAt);
  if (settings.servers.length === 0) return now();
  const server = settings.servers[randomInt(settings.servers.length)]!;
  return typeof server === 'number' ? now() - server : Math.min(now(), server.standsAt);
}

function info(q: J): J {
  const u = typeof q.user === 'string' ? q.user.toLowerCase() : '';
  if (u) meet(u);
  const t = serverTime(q.type);
  const still = Math.min(t, blindSince);
  const there = orders.filter((o) => o.user === u && o.at <= t);
  if (settings.nulls.includes(q.type)) return null;
  if (settings.blind.includes(q.type)) return q.type === 'orderStatus' ? { status: 'unknownOid' } : [];
  switch (q.type) {
    case 'exchangeStatus':
      return { specialStatuses: null, time: t };
    case 'meta':
      return {
        universe: COINS.map(({ name, szDecimals, isDelisted }) => ({
          name,
          szDecimals,
          maxLeverage: 20,
          ...(isDelisted ? { isDelisted } : {}),
        })),
      };
    case 'allMids':
      return Object.fromEntries(COINS.map((c) => [c.name, formatAmount(priceNow(c))]));
    case 'candleSnapshot': {
      const { coin, startTime, endTime } = q.req;
      const known = COINS.find((c) => c.name === coin);
      const count = Math.min(100, Math.floor((endTime - startTime) / 900_000));
      const price = known ? Number(formatAmount(priceNow(known))) : 0;
      const base = known ? Number(formatAmount(known.price)) : 0;
      const of = (i: number) => base * wave(KEEP ? endTime + i * 900_000 : i * 900_000);
      return Array.from({ length: price ? count : 0 }, (_, i) => {
        const [o, c] = [of(i - count), i === count - 1 ? price : of(i + 1 - count)];
        return {
          t: startTime + i * 900_000,
          o: String(o),
          c: String(c),
          h: String(Math.max(o, c) * 1.001),
          l: String(Math.min(o, c) * 0.999),
          v: String(3 + (i % 5)),
        };
      });
    }
    case 'userRole':
      return users.has(u) ? { role: 'user' } : agents.has(u) ? { role: 'agent', data: { user: agents.get(u) } } : { role: 'missing' };
    case 'extraAgents':
      return [...agents].filter(([, of]) => of === u).map(([address]) => ({ name: 'TEST', address, validUntil: now() + 86_400_000 }));
    case 'maxBuilderFee':
      if (settings.oldMaximums > 0) {
        settings.oldMaximums -= 1;
        return users.get(u)?.approvals.get(q.builder.toLowerCase())?.at(-2)?.max ?? 0;
      }
      return maximumAt(u, q.builder.toLowerCase(), t);
    case 'userAbstraction':
      return users.get(u)?.mode ?? 'default';
    case 'clearinghouseState':
      if (!KEEP) views.push({ user: u, at: now(), about: still });
      return {
        marginSummary: { accountValue: formatAmount(users.get(u)?.value ?? 0n) },
        assetPositions: positionsAt(u, still),
        time: still,
      };
    case 'webData2':
      return {
        clearinghouseState: {
          marginSummary: { accountValue: formatAmount(users.get(u)?.value ?? 0n) },
          assetPositions: positionsAt(u, still),
          time: still,
        },
        openOrders: settings.blind.includes('frontendOpenOrders') ? [] : waitingFor(there, q.type, t),
        serverTime: still,
        user: u,
      };
    case 'referral': {
      const rewards = formatAmount(credits.filter((c) => c.address === u && c.at <= t).reduce((sum, c) => sum + c.amount, 0n));
      return { builderRewards: rewards, claimedRewards: '0.0', unclaimedRewards: rewards, tokenToState: [] };
    }
    case 'userNonFundingLedgerUpdates':
      return transfers.filter((x) => (x.delta.user === u || x.delta.destination === u) && x.time <= t && x.time >= (q.startTime ?? 0));
    case 'orderStatus': {
      const o = there.findLast((x) => (typeof q.oid === 'string' ? x.cloid === q.oid.toLowerCase() : x.oid === q.oid));
      if (!o || t - o.at < settings.orderShownAfterMs) return { status: 'unknownOid' };
      const row = orderRow(o, t);
      if (settings.staleOpenSize && statusAt(o, t) === 'open') row.sz = row.origSz;
      return { status: 'order', order: { order: row, status: statusAt(o, t), statusTimestamp: o.endedAt <= t ? o.endedAt : o.at } };
    }
    case 'openOrders':
    case 'frontendOpenOrders':
      return waitingFor(there, q.type, t);
    case 'historicalOrders':
      return [
        ...there.map((o) => ({ order: orderRow(o, t), status: statusAt(o, t), statusTimestamp: o.endedAt <= t ? o.endedAt : o.at })),
        ...Array.from({ length: settings.oldRows }, (_, n) => ({
          order: { coin: 'ETH', side: 'B', limitPx: '4000', sz: '0.0', oid: n + 1, timestamp: n + 1, origSz: '1', cloid: null },
          status: 'filled',
          statusTimestamp: n + 1,
        })),
      ].slice(0, 2_000);
    case 'userFillsByTime':
      return shownFills(u, t)
        .filter((f) => f.time >= q.startTime && f.time <= (q.endTime ?? Number.MAX_SAFE_INTEGER))
        .sort((a, b) => a.time - b.time)
        .slice(0, settings.fillsPage);
    case 'userFills':
      return shownFills(u, t)
        .reverse()
        .sort((a, b) => b.time - a.time)
        .slice(0, settings.fillsPage);
    default:
      throw new Unreadable();
  }
}

function control(path: string, b: J): J {
  if (KEEP) throw new Unreadable();
  switch (path) {
    case '/_fake/set':
      // Somebody changed an approval at the venue itself.
      if (b.approve) approve(b.approve.user, b.approve.builder, b.approve.max);
      if (b.blind) blindSince = b.blind.includes('userFillsByTime') ? Math.min(blindSince, now()) : Number.POSITIVE_INFINITY;
      return Object.assign(settings, b);
    case '/_fake/user': {
      const u = user(b.address.toLowerCase());
      if (b.value !== undefined) u.value = parseAmount(b.value);
      if (b.mode !== undefined) u.mode = b.mode;
      if (b.addRewards !== undefined) {
        u.rewards += parseAmount(b.addRewards);
        credits.push({ address: b.address.toLowerCase(), at: now(), amount: parseAmount(b.addRewards) });
        outside.push({ address: b.address.toLowerCase(), at: now(), amount: parseAmount(b.addRewards) });
      }
      return {};
    }
    case '/_fake/fill': {
      const o = orders.find((x) => x.oid === b.oid)!;
      if (o.status !== 'open') return {};
      const place = `${o.user} ${COINS[o.asset]!.name}`;
      const held = positions.get(place) ?? 0n;
      const closable = o.buy ? (held < 0n ? -held : 0n) : held > 0n ? held : 0n;
      const size = min(o.left, parseAmount(b.size));
      fill(o, o.reduceOnly ? min(size, closable) : size, 1);
      // Once the position is gone, a reduce-only order ends, and still names all of its size: as seen on the testnet.
      if (o.reduceOnly && (positions.get(place) ?? 0n) === 0n) {
        o.left = 0n;
        end(o, 'filled');
      }
      return {};
    }
    case '/_fake/cancel':
      end(
        orders.find((x) => x.oid === b.oid)!,
        'canceled',
      );
      return {};
    case '/_fake/state':
      return {
        orderMessages,
        requests,
        views,
        orders: orders.map((o) => ({
          ...orderRow(o),
          user: o.user,
          status: o.status,
          builder: o.builder,
          filled: formatAmount(sub(o.size, o.left)),
        })),
        fills: fills.map((f) => ({ user: f.user, ...f.row })),
        rewards: Object.fromEntries([...users].map(([a, u]) => [a, formatAmount(u.rewards)])),
        books: books.map((b) => ({ ...b, owed: formatAmount(b.owed), paid: formatAmount(b.paid) })),
        outside: outside.map((o) => ({ ...o, amount: formatAmount(o.amount) })),
      };
    default:
      throw new Unreadable();
  }
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  if (req.method === 'OPTIONS') return void res.writeHead(204).end();
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const send = (status: number, body: J) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  try {
    const body = raw === '' ? {} : JSON.parse(raw);
    if (req.url !== '/info' && req.url !== '/exchange') return send(200, control(req.url ?? '', body));
    const type = req.url === '/info' ? String(body.type) : `exchange ${body.action?.type}`;
    const about = typeof body.user === 'string' ? body.user.toLowerCase() : '';
    // A test asks and signs too, and that is not the service's business.
    const row = {
      type,
      user: about,
      at: Date.now(),
      points: pointsOf(type),
      fromTest: req.headers['x-from-test'] !== undefined,
      fromCopy: req.headers['x-from-copy'] !== undefined,
    };
    if (!KEEP) requests.push(row);
    if (settings.tooManyFor > 0) {
      settings.tooManyFor -= 1;
      return void res.writeHead(429, { 'retry-after': String(settings.retryAfter) }).end();
    }
    if (settings.failing.includes(type) || settings.failing.includes(`${type} ${about}`)) return void res.writeHead(500).end();
    if (settings.answersAfterMs > 0) await sleep(settings.answersAfterMs);
    if (req.url === '/info') {
      const said = info(body);
      if (Array.isArray(said)) row.points = pointsOf(type, said.length);
      if (KEEP && users.size !== keptUsers) keep();
      return send(200, said);
    }
    if (settings.loseApprovals && body.action?.type === 'approveBuilderFee') return void res.writeHead(502).end('<html>Bad gateway</html>');
    const isOrder = body.action?.type === 'order';
    if (isOrder) orderMessages += 1;
    if (isOrder && settings.loseOrders.includes(body.action.orders?.[0]?.c)) return void req.socket.destroy();
    const trouble = isOrder && settings.answerFor > 0 ? settings.answer : 'normal';
    if (trouble !== 'normal') settings.answerFor -= 1;
    if (trouble === 'lost_before_handling') return void req.socket.destroy();
    const answer = await exchange(body);
    if (KEEP) keep();
    if (trouble === 'dropped') return void req.socket.destroy();
    if (trouble === 'dropped_late') return void setTimeout(() => req.socket.destroy(), 3_000);
    if (trouble === 'html502') return void res.writeHead(502, { 'content-type': 'text/html' }).end('<html>Bad gateway</html>');
    send(200, answer);
  } catch (error) {
    if (!(error instanceof Unreadable)) console.error(error);
    res.writeHead(422).end('Failed to deserialize the JSON body into the target type');
  }
}

/** Names what is kept: whoever wrote something down about it knows whether it is still the same. A new one begins with nothing. */
let epoch = new Date().toISOString().replace(/\D/g, '');
let keptUsers = 0;
/** Whole or not at all, and before anybody has the answer: nobody is told of something that a restart forgets. */
function keep(): void {
  const all = { epoch, users, agents, transfers, nonces, orders, fills, positions, credits, nextOid, nextTid, lastStamp };
  writeFileSync(`${KEEP}.next`, serialize(all), { mode: 0o600 });
  renameSync(`${KEEP}.next`, KEEP);
  keptUsers = users.size;
}
function goOn(): void {
  const all = deserialize(readFileSync(KEEP));
  for (const [mine, was] of [
    [users, all.users],
    [agents, all.agents],
    [nonces, all.nonces],
    [positions, all.positions],
  ] as [Map<string, unknown>, Map<string, unknown>][])
    for (const [name, value] of was) mine.set(name, value);
  transfers.push(...all.transfers);
  orders.push(...all.orders);
  for (const f of all.fills) fills.push(f);
  for (const c of all.credits) credits.push(c);
  ({ epoch, nextOid, nextTid, lastStamp } = all);
  keptUsers = users.size;
}
if (KEEP) {
  if (existsSync(KEEP))
    try {
      goOn();
    } catch (error) {
      // It is set aside and never written over. Half of it may be in here, so this one ends, and the next one begins anew.
      renameSync(KEEP, `${KEEP}.refused-${epoch}`);
      throw error;
    }
  else keep();
}

const server = createServer((req, res) => void handle(req, res));
server.listen(Number(process.env.FAKE_VENUE_PORT ?? 0), '127.0.0.1', () => {
  const at = server.address();
  if (!at || typeof at !== 'object') return;
  process.stdout.write(`FAKE_VENUE http://127.0.0.1:${at.port}\n`);
  if (KEEP) process.stdout.write(`READY ${JSON.stringify({ epoch })}\n`);
});
