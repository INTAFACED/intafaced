import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import type { LineSocket } from './door.js';

export const ADDRESS = `0x${'ab'.repeat(20)}`;

interface Asked {
  readonly type: string;
  readonly coin?: string;
}
interface Sent {
  readonly method: string;
  readonly id?: number;
  readonly request?: { readonly type: string; readonly payload: Asked };
  readonly subscription?: { readonly type: string; readonly user?: string; readonly coin?: string };
}
type Fields = { readonly [key: string]: Json };

export const position = (coin: string, size: string, more: Fields = {}): Json => ({
  type: 'oneWay',
  position: {
    coin,
    szi: size,
    leverage: { type: 'cross', value: 10 },
    entryPx: '100',
    positionValue: '1000',
    unrealizedPnl: '50',
    liquidationPx: '80.5',
    marginUsed: '100',
    ...more,
  },
});
export const place = (list: string, open: Json[], time = Date.now()): Json => [
  list,
  { time, crossMarginSummary: { accountValue: '1050' }, marginSummary: { accountValue: '1050' }, assetPositions: open },
];
/** A stop for the whole of a long. */
export const order = (more: Fields = {}): Json => ({
  coin: 'BTC',
  side: 'A',
  limitPx: '85',
  sz: '0.0',
  oid: 7,
  timestamp: 1_000,
  isTrigger: true,
  triggerPx: '90',
  isPositionTpsl: true,
  reduceOnly: true,
  orderType: 'Stop Market',
  ...more,
});

/** Speaks as the exchange does, over sockets that a test can cut. */
export class FakeExchange {
  readonly sockets: FakeSocket[] = [];
  readonly asked: Asked[] = [];
  /** What it answers to a question. A thrown error is its refusal, undefined is silence. */
  answers: (question: Asked) => Json | undefined = ({ type }) => this.account[type];
  account: { [type: string]: Json } = {
    userRole: { role: 'user' },
    userAbstraction: 'default',
    extraAgents: [],
    spotClearinghouseState: { balances: [{ coin: 'USDC', total: '2000.0' }] },
    borrowLendUserState: { tokenToState: [] },
    subAccounts: null,
    perpsAtOpenInterestCap: [],
  };

  readonly connect = (url: string): LineSocket => {
    const socket = new FakeSocket(url, this);
    this.sockets.push(socket);
    return socket;
  };

  get last(): FakeSocket {
    const socket = this.sockets.at(-1);
    if (socket === undefined) throw new Error('nothing has connected');
    return socket;
  }
}

export class FakeSocket implements LineSocket {
  onopen: LineSocket['onopen'] = null;
  onmessage: LineSocket['onmessage'] = null;
  onclose: LineSocket['onclose'] = null;
  readonly sent: Sent[] = [];
  closed = false;

  constructor(
    readonly url: string,
    private readonly exchange: FakeExchange,
  ) {}

  send(text: string): void {
    const message: Sent = JSON.parse(text);
    this.sent.push(message);
    if (message.method === 'subscribe') queueMicrotask(() => this.say('subscriptionResponse', { ...JSON.parse(text) }));
    if (message.request === undefined) return;
    const { payload: question } = message.request;
    this.exchange.asked.push(question);
    let response: Json;
    try {
      const data = this.exchange.answers(question);
      if (data === undefined) return;
      response = { type: 'info', payload: { type: question.type, data } };
    } catch (error) {
      response = { type: 'error', payload: String(error) };
    }
    queueMicrotask(() => this.say('post', { id: message.id ?? null, response }));
  }

  say(channel: string, data: Json): void {
    this.onmessage?.({ data: JSON.stringify({ channel, data }) });
  }

  /** The three streams of an account, as they arrive after a subscription. */
  show(places: Json[], { orders = [], sliced = [], user = ADDRESS }: { orders?: Json[]; sliced?: Json[]; user?: string } = {}): void {
    this.say('allDexsClearinghouseState', { user, clearinghouseStates: places });
    this.say('openOrders', { dex: 'ALL_DEXS', user, orders });
    this.say('twapStates', { dex: 'ALL_DEXS', user, states: sliced });
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }
}
