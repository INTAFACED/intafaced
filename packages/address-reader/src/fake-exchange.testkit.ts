import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import type { AddressFetch, AddressSocket } from './door.js';

export const ADDRESS = `0x${'ab'.repeat(20)}`;

type Fields = { readonly [key: string]: Json };

/** A long of 0.1 BTC, bought at 90,000 and worth 100,000 each now. */
export const position = (more: Fields = {}): Json => ({
  type: 'oneWay',
  position: {
    coin: 'BTC',
    szi: '0.1',
    leverage: { type: 'cross', value: 10 },
    positionValue: '10000.0',
    unrealizedPnl: '1000.0',
    marginUsed: '1000.0',
    ...more,
  },
});
export const order = (more: Fields = {}): Json => ({
  coin: 'BTC',
  side: 'B',
  limitPx: '95000.0',
  sz: '0.1',
  oid: 7,
  timestamp: 1_000,
  isTrigger: false,
  triggerPx: '0.0',
  isPositionTpsl: false,
  reduceOnly: false,
  orderType: 'Limit',
  children: [],
  ...more,
});
const place = (list: string, open: readonly Json[], time: number): Json => [
  list,
  { time, marginSummary: { accountValue: open.length > 0 ? '6000.0' : '0.0' }, assetPositions: [...open] },
];
export const usdc = (total: string): Json => ({ coin: 'USDC', token: 0, total, hold: '0.0' });

/** What one reading of the account holds. */
export interface Moment {
  readonly open?: readonly Json[];
  /** Open on the list `xyz`. */
  readonly elsewhere?: readonly Json[];
  readonly coins?: readonly Json[];
  readonly orders?: readonly Json[];
  readonly sliced?: readonly Json[];
}

/** Speaks as the exchange does. Every subscription to the account gets the next moment, and the last one again and again. */
export class FakeExchange {
  readonly said: { method: string; subscription: { type: string; user: string; coin?: string; dex?: string } }[] = [];
  readonly asked: { url: string; body: { type: string; user?: string; dex?: string; startTime?: number; endTime?: number } }[] = [];
  readonly urls: string[] = [];
  open = 0;
  /** The newest trades of the account, the oldest first, and those worked off in slices. Null: the live line doesn't tell them. */
  trades: { readonly fills: readonly Json[]; readonly slices: readonly Json[] } | null = null;
  /** The newest hours in which its positions paid or got funding, the oldest first. Null: the live line doesn't tell them. */
  paid: readonly Json[] | null = null;
  /** This is traded while that round is told. It comes by itself, and from then on it stands in the list. */
  traded: { readonly round: number; readonly fill: Json } | null = null;
  /** How the account keeps its money, as the live line says it. Null: it doesn't. */
  money: string | null = 'unifiedAccount';
  answers: { [type: string]: Json } = {
    userAbstraction: 'disabled',
    allPerpMetas: [
      { universe: [{ name: 'BTC' }], collateralToken: 0 },
      { universe: [{ name: 'xyz:TSLA' }], collateralToken: 0 },
    ],
  };
  /** The status it answers the next questions with, one each. */
  readonly refusals: number[] = [];

  constructor(private readonly moments: readonly Moment[]) {}

  readonly fetch: AddressFetch = async (url, { body }) => {
    const question = JSON.parse(body);
    this.asked.push({ url, body: question });
    const status = this.refusals.shift() ?? 200;
    const reply = this.answers[question.type] ?? null;
    return { ok: status === 200, status, text: async () => JSON.stringify(reply) };
  };

  readonly connect = (url: string): AddressSocket => {
    this.urls.push(url);
    this.open += 1;
    let round = -1;
    const socket: AddressSocket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      close: () => void (this.open -= 1),
      send: (text) => {
        const message = JSON.parse(text);
        this.said.push(message);
        const { type, user } = message.subscription;
        if (message.method !== 'subscribe') return;
        if (type === 'webData3') round += 1;
        const moment = this.moments[Math.min(Math.max(round, 0), this.moments.length - 1)];
        const data: { [type: string]: Fields } = moment
          ? {
              webData3: { userState: { user, ...(this.money === null ? {} : { abstraction: this.money }) } },
              allDexsClearinghouseState: {
                clearinghouseStates: [place('', moment.open ?? [], 5_000 + round), place('xyz', moment.elsewhere ?? [], 9_000)],
              },
              spotState: { spotState: { balances: [...(moment.coins ?? [])] } },
              openOrders: { orders: [...(moment.orders ?? [])] },
              twapStates: { states: [...(moment.sliced ?? [])] },
              ...(this.trades && {
                userFills: { isSnapshot: true, fills: [...this.trades.fills] },
                userTwapSliceFills: { isSnapshot: true, twapSliceFills: [...this.trades.slices] },
              }),
              ...(this.paid && { userFundings: { isSnapshot: true, fundings: [...this.paid] } }),
              activeAssetData: { coin: message.subscription.coin ?? '', leverage: { type: 'isolated', value: 3 } },
            }
          : {};
        const news = data[type];
        if (type === 'twapStates' && this.trades && this.traded?.round === round) {
          const { fill } = this.traded;
          this.trades = { ...this.trades, fills: [...this.trades.fills, fill] };
          setImmediate(() => socket.onmessage?.({ data: JSON.stringify({ channel: 'userFills', data: { user, fills: [fill] } }) }));
        }
        if (news)
          setImmediate(() =>
            socket.onmessage?.({ data: JSON.stringify({ channel: type, data: type === 'webData3' ? news : { user, ...news } }) }),
          );
      },
    };
    setImmediate(() => socket.onopen?.());
    return socket;
  };
}
