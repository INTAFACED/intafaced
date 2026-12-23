import { ask, LookFailed } from './door';

/** Every figure is the exchange's own decimal text. `null` means it gives none. */
export interface LookPosition {
  readonly coin: string;
  readonly side: 'long' | 'short';
  readonly size: string;
  readonly value: string;
  readonly entry: string | null;
  readonly result: string;
  readonly liquidation: string | null;
  readonly leverage: number;
  readonly margin: 'cross' | 'isolated';
}

export interface LookOrder {
  readonly id: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target' | 'trigger';
  /** The price it waits for: the limit, or the price that sets a stop off. */
  readonly price: string;
  /** `null` covers the whole position, whatever its size is by then. */
  readonly size: string | null;
  readonly closes: boolean;
  readonly placedAt: number;
}

export interface LookAccount {
  readonly positions: readonly LookPosition[];
  /** Newest first. */
  readonly orders: readonly LookOrder[];
  readonly readAt: number;
}

type Fields = Readonly<Record<string, unknown>>;
const unreadable = () => new LookFailed('unreadable');

function fields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unreadable();
  return value as Fields;
}
function list(value: unknown): readonly unknown[] {
  if (!Array.isArray(value)) throw unreadable();
  return value;
}
function text(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > 60) throw unreadable();
  return value;
}
function decimal(value: unknown): string {
  const said = text(value);
  if (!/^-?\d+(?:\.\d{1,18})?$/.test(said)) throw unreadable();
  return said;
}
function whole(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unreadable();
  return value;
}
const orNone = (value: unknown): string | null => (value === null || value === undefined ? null : decimal(value));
const isZero = (value: string) => /^-?0(?:\.0*)?$/.test(value);

function positionOf(row: unknown): LookPosition | null {
  const said = fields(fields(row)['position']);
  const held = decimal(said['szi']);
  if (isZero(held)) return null;
  const leverage = fields(said['leverage']);
  return {
    coin: text(said['coin']),
    side: held.startsWith('-') ? 'short' : 'long',
    size: held.replace(/^-/, ''),
    value: decimal(said['positionValue']),
    entry: orNone(said['entryPx']),
    result: decimal(said['unrealizedPnl']),
    liquidation: orNone(said['liquidationPx']),
    leverage: whole(leverage['value']),
    margin: leverage['type'] === 'cross' ? 'cross' : 'isolated',
  };
}

function kindOf(type: string, waits: boolean): LookOrder['kind'] {
  if (!waits) return 'limit';
  if (/^stop/i.test(type)) return 'stop';
  return /^take profit/i.test(type) ? 'target' : 'trigger';
}

function orderOf(row: unknown): LookOrder {
  const said = fields(row);
  const side = said['side'];
  if (side !== 'A' && side !== 'B') throw unreadable();
  const waits = said['isTrigger'] === true;
  const size = decimal(said['sz']);
  const covers = said['isPositionTpsl'] === true;
  return {
    id: String(whole(said['oid'])),
    coin: text(said['coin']),
    side: side === 'B' ? 'buy' : 'sell',
    kind: kindOf(text(said['orderType']), waits),
    price: decimal(said[waits ? 'triggerPx' : 'limitPx']),
    size: covers && isZero(size) ? null : size,
    closes: covers || said['reduceOnly'] === true,
    placedAt: whole(said['timestamp']),
  };
}

let pairs: ReadonlyMap<string, string> | null = null;

/** External: a spot order names its market by number (@107); only the exchange's own list says which coins those are. */
async function pairNames(leave: AbortSignal): Promise<ReadonlyMap<string, string>> {
  if (pairs) return pairs;
  const said = fields(await ask({ type: 'spotMeta' }, leave));
  const coins = new Map(
    list(said['tokens']).map((row) => {
      const token = fields(row);
      return [whole(token['index']), text(token['name'])] as const;
    }),
  );
  pairs = new Map(
    list(said['universe']).map((row) => {
      const market = fields(row);
      const names = list(market['tokens']).map((token) => coins.get(whole(token)));
      return [`@${whole(market['index'])}`, names.every(Boolean) ? names.join('/') : text(market['name'])] as const;
    }),
  );
  return pairs;
}

/** Reads every market list. One that fails fails the whole look, so a list we couldn't read never looks like "no positions". */
export async function readAccount(address: string, leave: AbortSignal): Promise<LookAccount> {
  const others = list(await ask({ type: 'perpDexs' }, leave)).flatMap((row) => (row === null ? [] : [text(fields(row)['name'])]));
  const [states, waiting] = await Promise.all([
    Promise.all(['', ...others].map((dex) => ask({ type: 'clearinghouseState', user: address, dex }, leave))),
    ask({ type: 'frontendOpenOrders', user: address }, leave),
  ]);
  const orders = list(waiting)
    .map(orderOf)
    .sort((a, b) => b.placedAt - a.placedAt);
  const names = orders.some((order) => order.coin.startsWith('@')) ? await pairNames(leave) : null;
  return {
    positions: states.flatMap((state) => list(fields(state)['assetPositions']).flatMap((row) => positionOf(row) ?? [])),
    orders: names ? orders.map((order) => ({ ...order, coin: names.get(order.coin) ?? order.coin })) : orders,
    readAt: Date.now(),
  };
}
