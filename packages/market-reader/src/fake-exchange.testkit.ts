import type { ReaderFetch, ReaderSocket } from './door.js';

interface Sent {
  readonly method: string;
  readonly subscription?: { readonly type: string; readonly c?: string; readonly coin?: string; readonly dex?: string };
}

export class FakeSocket implements ReaderSocket {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: Sent[] = [];
  closed = false;
  answersPings = true;
  private confirmed = 0;

  constructor(readonly url: string) {}

  send(data: string): void {
    const message: Sent = JSON.parse(data);
    this.sent.push(message);
    if (message.method === 'ping' && this.answersPings) this.say('pong', undefined);
  }
  close(): void {
    this.closed = true;
  }
  open(): void {
    this.onopen?.();
  }
  say(channel: string, data: unknown): void {
    this.raw(JSON.stringify({ channel, data }));
  }
  raw(data: string): void {
    this.onmessage?.({ data });
  }
  /**
   * External: the exchange confirms each message in turn, and what a subscription brings comes only after that (1,219 books left and asked for again
   * at once, 27 Dec 2026). `most` leaves the later ones unconfirmed.
   */
  confirms(most = Number.POSITIVE_INFINITY): void {
    const next = this.sent.filter(({ method }) => method !== 'ping').slice(this.confirmed, this.confirmed + most);
    this.confirmed += next.length;
    for (const { method, subscription } of next) {
      this.say('subscriptionResponse', { method, subscription });
      // External: trades begin with the last ones, which may be long ago.
      const { type, coin } = subscription ?? {};
      if (method === 'subscribe' && type === 'trades') this.say('trades', [{ coin, side: 'B', px: '1.0', sz: '1.0', time: 1, tid: 0 }]);
    }
  }
  subscribed(): string[] {
    return this.sent
      .filter(({ method }) => method !== 'ping')
      .map(({ method, subscription: s }) => `${method} ${s?.type}:${s?.c ?? s?.coin ?? s?.dex ?? ''}`);
  }
}

export const ctx = (mark: string, more: Record<string, unknown> = {}) => ({
  markPx: mark,
  oraclePx: mark,
  prevDayPx: '99.0',
  funding: '0.0000125',
  openInterest: '10.0',
  dayBaseVlm: '5.0',
  dayNtlVlm: '500.0',
  ...more,
});

const own = {
  universe: [
    { name: 'BTC', szDecimals: 5, maxLeverage: 40, marginTableId: 56 },
    { name: 'GONE', szDecimals: 1, maxLeverage: 20, marginTableId: 20, isDelisted: true },
    { name: 'ETH', szDecimals: 4, maxLeverage: 25, marginTableId: 25 },
    { name: 'IDLE', szDecimals: 0, maxLeverage: 3, marginTableId: 3 },
  ],
  marginTables: [
    [
      56,
      {
        description: '',
        marginTiers: [
          { lowerBound: '0.0', maxLeverage: 40 },
          { lowerBound: '150000000.0', maxLeverage: 20 },
        ],
      },
    ],
  ],
};
const xyz = { universe: [{ name: 'xyz:TSLA', szDecimals: 3, maxLeverage: 20, marginTableId: 20, onlyIsolated: true }], marginTables: [] };

export const OWN_CTXS = [ctx('100.0'), ctx('1.0'), ctx('10.0'), ctx('1.0', { openInterest: '0.0' })];

export type Answers = (body: { readonly [key: string]: unknown }) => unknown;

export const listings: Answers = (body) => {
  if (body.type === 'perpDexs') return [null, { name: 'xyz', fullName: 'XYZ', deployer: '0x1' }];
  if (body.type === 'metaAndAssetCtxs') return body.dex === 'xyz' ? [xyz, [ctx('400.0')]] : [own, OWN_CTXS];
  return undefined;
};

export function fakeFetch(answers: Answers = listings) {
  const calls: { readonly url: string; readonly body: { readonly [key: string]: unknown }; readonly redirect: string }[] = [];
  const fetch: ReaderFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, body, redirect: init.redirect });
    const answer = answers(body);
    return { ok: answer !== undefined, status: answer === undefined ? 500 : 200, text: async () => JSON.stringify(answer ?? null) };
  };
  return { fetch, calls };
}
