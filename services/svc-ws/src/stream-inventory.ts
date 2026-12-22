import { DROP_COPY_STREAM_PATH } from './drop-copy/gateway.js';
import { DROP_COPY_CHANNEL } from './drop-copy/hub.js';
import { MUX_IDLE_UNSET } from './mux/idle.js';
import { FUTURES_MARK_PREFIX, MUX_CHANNELS } from './mux/protocol.js';
import { PRIVATE_CHANNELS, PRIVATE_STREAM_PATH } from './private/gateway.js';
import { STREAM_CHANNELS, STREAM_PATH } from './ws/gateway.js';

export type StreamDoor = 'market' | 'mux' | 'private' | 'drop-copy';

export type StreamProduct = 'spot' | 'derivatives' | 'accounts';

export const STREAM_PRODUCTS: Readonly<Record<string, StreamProduct>> = {
  'market depth': 'spot',
  'market trades': 'spot',
  'mux book': 'spot',
  'mux trades': 'spot',
  'mux ticker': 'spot',
  'mux candles': 'spot',
  'mux marks': 'derivatives',
  'mux futures.mark.': 'derivatives',
  'private orders': 'spot',
  'private fills': 'spot',
  'private positions': 'derivatives',
  'private balances': 'accounts',
  'drop-copy drop_copy': 'accounts',
};

export interface StreamEntry {
  readonly door: StreamDoor;
  readonly path: string;
  readonly channel: string;
  readonly product: StreamProduct;
  readonly access: 'public' | 'private';
  readonly mounted: boolean;
  readonly refusal?: string;
}

export function streamInventory(options: { readonly muxMounted: boolean }): readonly StreamEntry[] {
  const mux = options.muxMounted ? { mounted: true } : { mounted: false, refusal: MUX_IDLE_UNSET };
  const entries: readonly Omit<StreamEntry, 'product'>[] = [
    ...STREAM_CHANNELS.map((channel) => ({
      door: 'market' as const,
      path: STREAM_PATH,
      channel,
      access: 'public' as const,
      mounted: true,
    })),
    ...[...MUX_CHANNELS, FUTURES_MARK_PREFIX].map((channel) => ({
      door: 'mux' as const,
      path: STREAM_PATH,
      channel,
      access: 'public' as const,
      ...mux,
    })),
    ...PRIVATE_CHANNELS.map((channel) => ({
      door: 'private' as const,
      path: PRIVATE_STREAM_PATH,
      channel,
      access: 'private' as const,
      mounted: true,
    })),
    { door: 'drop-copy', path: DROP_COPY_STREAM_PATH, channel: DROP_COPY_CHANNEL, access: 'private', mounted: true },
  ];
  return entries.map(({ door, path, channel, ...rest }) => {
    const product = STREAM_PRODUCTS[`${door} ${channel}`];
    if (product === undefined) throw new Error(`stream ${door} ${channel} has no product in STREAM_PRODUCTS`);
    return { door, path, channel, product, ...rest };
  });
}
