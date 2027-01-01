/**
 * These same books, answered in Hyperliquid's words. svc-partner-desk follows there what an order paid a leader, and it reads that exchange and no
 * other; so what it finds out about money stays the one code that runs on the real one. This only reads: orders come in through our own door.
 *
 * External: the shapes are those of Hyperliquid's info endpoint, as its test network answered on 22 December 2026.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { add, div, formatAmount, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount, UserVenueFill } from '@intafaced/venue-contracts';
import type { PlacedOrder } from './account.js';
import { coinOf } from './coins.js';
import { isLive } from './store.js';
import type { PracticeVenue } from './venue.js';

/** External: the most trades one answer holds, and the most orders the exchange remembers. */
const FILLS_PAGE = 2_000;
const ORDERS_KEPT = 2_000;
const LONGEST_QUESTION = 4_096;
const TENTH_BPS = parseAmount('0.1');
const PERP = '-PERP';

type Json = Record<string, unknown>;

/** The future of a coin goes by the coin's name there. The coin itself is another market and must never pass for it. */
const nameOf = (symbol: string): string => (coinOf(symbol) === null && symbol.endsWith(PERP) ? symbol.slice(0, -PERP.length) : symbol);

const COUNT_BITS = 22;
const ACCOUNT_BITS = 18;
/**
 * That exchange numbers orders and trades. Ours have a name of three parts ("file, account, count"), and all of it goes into the number, so no two in
 * one file ever share one. Of the file only 12 bits fit: a file begun anew takes other numbers all the same, but for one time in 4,096.
 */
export function numberOf(name: string): number {
  const [file = '', account = '', count = ''] = name.split(/[-:]/);
  const [no, n] = [Number(account), Number(count)];
  if (!/^[0-9a-f]{3,}$/.test(file) || !Number.isInteger(no) || !Number.isInteger(n)) throw new Error(`no number for ${name}`);
  if (no >= 2 ** ACCOUNT_BITS || n >= 2 ** COUNT_BITS) throw new Error(`the numbers for ${name} have run out`);
  return parseInt(file.slice(-3), 16) * 2 ** (ACCOUNT_BITS + COUNT_BITS) + no * 2 ** COUNT_BITS + n;
}

const orderNumber = ({ order }: PlacedOrder): number => numberOf(order.venueOrderId ?? '');

function orderRow({ order, placedAt }: PlacedOrder, number: number): Json {
  const sent = order.sentAmount ?? order.amount;
  return {
    oid: number,
    cloid: order.venueClientOrderId,
    coin: nameOf(order.symbol),
    side: order.side === 'buy' ? 'B' : 'A',
    limitPx: formatAmount(order.price),
    origSz: formatAmount(sent),
    // What was sent less what is left has to be what traded, also where an order was made smaller without a trade.
    sz: formatAmount(sub(sent, order.filled)),
    reduceOnly: order.reduceOnly,
    timestamp: placedAt.getTime(),
  };
}

const withStatus = (o: PlacedOrder): Json => ({
  order: orderRow(o, orderNumber(o)),
  // There an order that filled in part is still open: only `sz` says how much is left.
  status: isLive(o) ? 'open' : o.order.status === 'canceled' && o.order.cancelReason === 'margin' ? 'marginCanceled' : o.order.status,
  statusTimestamp: (o.endedAt ?? o.placedAt).getTime(),
});

const fillRow = (f: UserVenueFill, oid: number): Json => ({
  tid: numberOf(f.fillId),
  oid,
  cloid: f.venueClientOrderId,
  coin: nameOf(f.symbol),
  side: f.side === 'buy' ? 'B' : 'A',
  px: formatAmount(f.price),
  sz: formatAmount(f.amount),
  time: f.filledAt.getTime(),
  startPosition: formatAmount(f.positionBefore ?? ZERO),
  crossed: f.role === 'taker',
  // There the fee is all of it, and the builder's is named once more beside it.
  fee: formatAmount(add(f.venueFee, f.builderFee)),
  builderFee: formatAmount(f.builderFee),
  feeToken: f.feeAsset,
});

const NOT_ASKED_HERE = Symbol('not asked here');

export function hyperliquidFace(venue: PracticeVenue): (question: unknown) => Promise<unknown> {
  const accountOf = (address: unknown): UserVenueAccount => ({
    venueId: venue.venue.id,
    owner: String(address),
    subAccount: null,
  });
  const rowsOf = async (account: UserVenueAccount, since: number): Promise<Json[]> => {
    const numbers = new Map<string, number>();
    const books = venue.placed(account);
    return (await venue.fills(account, new Date(since))).value.map((f) => {
      const id = f.venueClientOrderId;
      // The exchange itself closed it: no order of theirs, so it has no id of ours and goes by its own number, as there.
      if (id === null) return fillRow(f, numberOf(f.fillId));
      let number = numbers.get(id);
      if (number === undefined) {
        const order = books.byClientId(id);
        if (!order) throw new Error(`the trade ${f.fillId} belongs to no order`);
        numbers.set(id, (number = orderNumber(order)));
      }
      return fillRow(f, number);
    });
  };
  const state = async (account: UserVenueAccount): Promise<Json> => {
    const { value: summary, asOf } = await venue.accountSummary(account);
    const { value: positions } = await venue.positions(account);
    return {
      marginSummary: { accountValue: formatAmount(summary.equity) },
      assetPositions: positions.map((p) => ({
        type: 'oneWay',
        position: { coin: nameOf(p.symbol), szi: formatAmount(p.side === 'long' ? p.size : -p.size) },
      })),
      time: asOf.getTime(),
    };
  };
  const open = (account: UserVenueAccount): Json[] =>
    venue
      .placed(account)
      .newest(ORDERS_KEPT)
      .filter(isLive)
      .map((o) => orderRow(o, orderNumber(o)));

  return async (question) => {
    const q: Json = typeof question === 'object' && question !== null ? { ...question } : {};
    const account = accountOf(q.user);
    switch (q.type) {
      // The one question of ours: which books these are. Books begun anew have another name, and whoever keeps figures beside them begins anew too.
      case 'practiceBooks':
        return { epoch: venue.epoch };
      case 'exchangeStatus':
        return { time: venue.now().getTime(), specialStatuses: null };
      case 'meta':
        return {
          universe: (await venue.markets(null)).value.flatMap((m) =>
            m.symbol.endsWith(PERP) ? [{ name: nameOf(m.symbol), szDecimals: decimalsOf(m.lotSize) }] : [],
          ),
        };
      // Everybody has an account here from the moment somebody asks about it, and nobody's trading key is anybody else's.
      case 'userRole':
        return { role: 'user' };
      case 'extraAgents':
        return (await venue.agents(account)).value.map((a) => ({
          name: a.name ?? '',
          address: a.address.toLowerCase(),
          validUntil: a.validUntil?.getTime() ?? null,
        }));
      case 'userAbstraction':
        return 'default';
      case 'maxBuilderFee':
        return Number(div((await venue.builderFeeApproval(account, String(q.builder))).value, TENTH_BPS, 'floor') / parseAmount('1'));
      case 'referral': {
        const { value } = await venue.builderTotals(String(q.user));
        if (!value.known) throw new Error('what this address earned is not known');
        return { builderRewards: formatAmount(value.value.assets.reduce((sum: Amount, one) => add(sum, one.earned), ZERO)) };
      }
      case 'clearinghouseState':
        return state(account);
      case 'webData2':
        return { clearinghouseState: await state(account), openOrders: open(account) };
      case 'frontendOpenOrders':
      // The plain list, asked for where the other one may have been cut off. Here neither is.
      case 'openOrders':
        return open(account);
      case 'orderStatus': {
        const books = venue.placed(account);
        const order =
          typeof q.oid === 'number' ? books.newest(ORDERS_KEPT).find((o) => orderNumber(o) === q.oid) : books.byClientId(String(q.oid));
        return order ? { status: 'order', order: withStatus(order) } : { status: 'unknownOid' };
      }
      case 'historicalOrders':
        return venue.placed(account).newest(ORDERS_KEPT).map(withStatus);
      case 'userFillsByTime': {
        const until = typeof q.endTime === 'number' ? q.endTime : Number.POSITIVE_INFINITY;
        const rows = await rowsOf(account, Number(q.startTime));
        return rows.filter((f) => Number(f.time) <= until).slice(0, FILLS_PAGE);
      }
      case 'userFills':
        return (await rowsOf(account, 0)).slice(-FILLS_PAGE).reverse();
      default:
        return NOT_ASKED_HERE;
    }
  };
}

const decimalsOf = (step: Amount): number => formatAmount(step).split('.')[1]?.length ?? 0;

/** `POST /info`, on this machine only, like all of this exchange. */
export function hyperliquidInfo(venue: PracticeVenue, warn: (message: string) => void) {
  const answer = hyperliquidFace(venue);
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const send = (status: number, body: unknown) =>
      void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += String(chunk);
        if (raw.length > LONGEST_QUESTION) return send(413, null);
      }
      let question: unknown;
      try {
        question = JSON.parse(raw);
      } catch {
        return send(422, null);
      }
      const said = await answer(question);
      if (said === NOT_ASKED_HERE) return send(422, null);
      send(200, said);
    } catch (error) {
      // An answer that can't be given is none: whoever asked asks again, and never takes it for "nothing there".
      warn(`a question about an account had no answer: ${error instanceof Error ? error.message : String(error)}`);
      if (!res.headersSent) send(500, null);
    }
  };
}
