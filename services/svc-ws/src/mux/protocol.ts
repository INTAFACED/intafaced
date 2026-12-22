import { isRecord } from '@intafaced/contracts/guards';

export const MUX_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d', '1w'] as const;
export type MuxInterval = (typeof MUX_INTERVALS)[number];

export const MUX_INTERVAL_MS: Readonly<Record<MuxInterval, number>> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
};

export function isMuxInterval(value: unknown): value is MuxInterval {
  return typeof value === 'string' && (MUX_INTERVALS as readonly string[]).includes(value);
}

export const MUX_MAX_PAYLOAD_BYTES = 8 * 1024;
export const MUX_MAX_CHANNELS_PER_OP = 64;
export const MUX_MAX_PENDING_OPS = 16;
const MUX_MAX_ID_LENGTH = 64;

const MUX_MARKET = /^[A-Za-z0-9._:/-]{1,64}$/;

export type MuxChannelName = 'book' | 'trades' | 'ticker' | 'candles' | 'prices';
export const MUX_CHANNELS: readonly MuxChannelName[] = ['book', 'trades', 'ticker', 'candles', 'prices'];

export const FUTURES_MARK_PREFIX = 'futures.mark.';

export type MuxVerb = 'subscribe' | 'unsubscribe' | 'resync';

export type MuxErrorCode =
  | 'bad_json'
  | 'bad_request'
  | 'unknown_channel'
  | 'unknown_market'
  | 'bad_interval'
  | 'subscription_limit'
  | 'not_subscribed'
  | 'unsupported'
  | 'at_capacity'
  | 'unavailable'
  | 'ws.mark_unavailable'
  | 'ws.freshness_limit_unset';

export type ChannelSpec =
  | { readonly ch: 'book'; readonly market: string }
  | { readonly ch: 'trades'; readonly market: string }
  | { readonly ch: 'candles'; readonly market: string; readonly interval: MuxInterval }
  | { readonly ch: 'ticker'; readonly market?: string }
  | { readonly ch: 'prices'; readonly market?: undefined }
  | { readonly ch: 'futures.mark'; readonly symbol: string };

export type ParsedOp =
  | { readonly ok: true; readonly verb: MuxVerb; readonly id: string | undefined; readonly channels: readonly unknown[] }
  | { readonly ok: false; readonly code: 'bad_json' | 'bad_request'; readonly message: string; readonly id: string | undefined }
  | { readonly ok: 'ignored' };

const VERBS: readonly MuxVerb[] = ['subscribe', 'unsubscribe', 'resync'];

export function parseOp(text: string): ParsedOp {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { ok: false, code: 'bad_json', message: 'frame is not JSON', id: undefined };
  }
  if (!isRecord(body)) return { ok: false, code: 'bad_request', message: 'frame must be a JSON object', id: undefined };

  let id: string | undefined;
  if (body.id !== undefined) {
    if (typeof body.id !== 'string' || body.id.length === 0 || body.id.length > MUX_MAX_ID_LENGTH) {
      return { ok: false, code: 'bad_request', message: `id must be a string of 1..${MUX_MAX_ID_LENGTH} characters`, id: undefined };
    }
    id = body.id;
  }

  const verb = body.op;
  if (typeof verb === 'string' && verb.length > 0 && !(VERBS as readonly string[]).includes(verb)) return { ok: 'ignored' };
  if (typeof verb !== 'string' || !(VERBS as readonly string[]).includes(verb)) {
    return { ok: false, code: 'bad_request', message: `op must be one of: ${VERBS.join(', ')}`, id };
  }
  const channels = body.channels;
  if (!Array.isArray(channels) || channels.length === 0 || channels.length > MUX_MAX_CHANNELS_PER_OP) {
    return { ok: false, code: 'bad_request', message: `channels must be an array of 1..${MUX_MAX_CHANNELS_PER_OP} entries`, id };
  }
  return { ok: true, verb: verb as MuxVerb, id, channels };
}

export type ParsedChannel =
  | { readonly ok: true; readonly spec: ChannelSpec }
  | { readonly ok: false; readonly code: 'bad_request' | 'unknown_channel' | 'bad_interval'; readonly message: string };

function futuresMarkSymbol(channel: string): string | null {
  if (!channel.startsWith(FUTURES_MARK_PREFIX)) return null;
  const symbol = channel.slice(FUTURES_MARK_PREFIX.length);
  if (!MUX_MARKET.test(symbol)) return null;
  return symbol;
}

export function parseChannel(raw: unknown): ParsedChannel {
  if (typeof raw === 'string') {
    const symbol = futuresMarkSymbol(raw);
    if (symbol === null) return { ok: false, code: 'bad_request', message: 'channel entry must be an object' };
    return { ok: true, spec: { ch: 'futures.mark', symbol } };
  }
  if (!isRecord(raw)) return { ok: false, code: 'bad_request', message: 'channel entry must be an object' };
  const ch = raw.ch;
  if (ch === 'futures.mark') {
    const symbol = raw.symbol;
    if (typeof symbol !== 'string' || !MUX_MARKET.test(symbol)) {
      return { ok: false, code: 'bad_request', message: 'futures.mark needs a symbol' };
    }
    return { ok: true, spec: { ch: 'futures.mark', symbol } };
  }
  if (typeof ch !== 'string' || !(MUX_CHANNELS as readonly string[]).includes(ch)) {
    return { ok: false, code: 'unknown_channel', message: `ch must be one of: ${MUX_CHANNELS.join(', ')}` };
  }
  const market = raw.market;
  if (market !== undefined && (typeof market !== 'string' || !MUX_MARKET.test(market))) {
    return { ok: false, code: 'bad_request', message: 'market must be a market id or symbol (1..64 characters)' };
  }

  switch (ch as MuxChannelName) {
    case 'prices':
      return { ok: true, spec: { ch: 'prices' } };
    case 'ticker':
      return { ok: true, spec: market === undefined ? { ch: 'ticker' } : { ch: 'ticker', market } };
    case 'book':
    case 'trades':
      if (market === undefined) return { ok: false, code: 'bad_request', message: `${ch} needs a market` };
      return { ok: true, spec: { ch: ch as 'book' | 'trades', market } };
    case 'candles': {
      if (market === undefined) return { ok: false, code: 'bad_request', message: 'candles needs a market' };
      if (!isMuxInterval(raw.interval)) {
        return { ok: false, code: 'bad_interval', message: `interval must be one of: ${MUX_INTERVALS.join(', ')}` };
      }
      return { ok: true, spec: { ch: 'candles', market, interval: raw.interval } };
    }
  }
}

export function isPublishedMuxLimit(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

const SLOW_CONSUMER_PREFIX = 'slow consumer';

export function isSlowConsumerReason(reason: string): boolean {
  return reason.startsWith(SLOW_CONSUMER_PREFIX);
}

export function subscriptionKey(spec: ChannelSpec, marketId: string | null): string {
  switch (spec.ch) {
    case 'book':
    case 'trades':
      return `${spec.ch}|${marketId}`;
    case 'candles':
      return `candles|${marketId}|${spec.interval}`;
    case 'ticker':
      return `ticker|${marketId ?? '*'}`;
    case 'prices':
      return 'prices';
    case 'futures.mark':
      return `futures.mark|${spec.symbol}`;
  }
}
