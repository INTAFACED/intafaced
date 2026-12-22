import { z } from 'zod';

declare const REF: unique symbol;
export type Ref = string & { readonly [REF]: true };

export const accountRefSchema = z
  .string()
  .regex(/^acc-[0-9a-f]{32}$/u, 'an account is named by its own id, never by a wallet address or a label')
  .brand<'AccountRef'>();
export type AccountRef = z.infer<typeof accountRefSchema>;

export const viewIdSchema = z
  .string()
  .max(120)
  .regex(
    /^(?!act(?:\/|$))(?:[a-z0-9][a-z0-9-]*(?:\/(?!\.+(?:\/|$))[A-Za-z0-9._~-]+)*|layout:[^/:]{1,64})$/u,
    'a view is a room or a saved layout, never an action',
  );

export type Thing =
  | { readonly kind: 'market'; readonly venue: string; readonly symbol: string }
  | {
      readonly kind: 'position';
      readonly account: AccountRef;
      readonly venue: string;
      readonly symbol: string;
      readonly side: 'long' | 'short';
      readonly opened: string;
    }
  | { readonly kind: 'order'; readonly account: AccountRef; readonly venue: string; readonly cloid: string }
  | { readonly kind: 'order'; readonly account: AccountRef; readonly venue: string; readonly venueOrderId: string }
  | { readonly kind: 'balance'; readonly account: AccountRef; readonly asset: string }
  | { readonly kind: 'account'; readonly account: AccountRef }
  | { readonly kind: 'view'; readonly id: string };
export type ThingKind = Thing['kind'];

const CLOID = /^0x[0-9a-f]{32}$/u;
const instant = z.iso.datetime({ precision: 3 });

function segmentsOf(thing: Thing): readonly string[] {
  switch (thing.kind) {
    case 'market':
      return ['mkt', thing.venue, thing.symbol];
    case 'position':
      return ['pos', thing.account, thing.venue, thing.symbol, thing.side, thing.opened];
    case 'order':
      return 'cloid' in thing
        ? ['ord', thing.account, thing.venue, thing.cloid]
        : ['ord', thing.account, thing.venue, 'v', thing.venueOrderId];
    case 'balance':
      return ['bal', thing.account, thing.asset];
    case 'account':
      return ['acc', thing.account];
    case 'view':
      return ['view', thing.id];
  }
}

const written = (thing: Thing) => segmentsOf(thing).map(encodeURIComponent).join(':');

function read([tag, ...parts]: readonly string[]): Thing | null {
  const [first = '', second = '', third = '', fourth = '', fifth = ''] = parts;
  if (parts.length === 0 || parts.includes('')) return null;
  if (tag === 'mkt') return parts.length === 2 ? { kind: 'market', venue: first, symbol: second } : null;
  if (tag === 'view') return parts.length === 1 && viewIdSchema.safeParse(first).success ? { kind: 'view', id: first } : null;
  const account = accountRefSchema.safeParse(first);
  if (!account.success) return null;
  if (tag === 'acc') return parts.length === 1 ? { kind: 'account', account: account.data } : null;
  if (tag === 'bal') return parts.length === 2 ? { kind: 'balance', account: account.data, asset: second } : null;
  if (tag === 'ord' && parts.length === 3 && CLOID.test(third))
    return { kind: 'order', account: account.data, venue: second, cloid: third };
  if (tag === 'ord' && parts.length === 4 && third === 'v')
    return { kind: 'order', account: account.data, venue: second, venueOrderId: fourth };
  if (tag === 'pos' && parts.length === 5 && (fourth === 'long' || fourth === 'short') && instant.safeParse(fifth).success)
    return { kind: 'position', account: account.data, venue: second, symbol: third, side: fourth, opened: fifth };
  return null;
}

export function parseRef(text: string): Thing | null {
  let parts: string[];
  try {
    parts = text.split(':').map(decodeURIComponent);
  } catch {
    return null;
  }
  const thing = read(parts);
  return thing && written(thing) === text ? thing : null;
}

const isRef = (text: unknown): text is Ref => typeof text === 'string' && parseRef(text) !== null;

export const refSchema = z.custom<Ref>(isRef, 'not an address');

export function makeRef(thing: Thing): Ref {
  const text = written(thing);
  if (!isRef(text)) throw new RangeError(`a ${thing.kind} can't be addressed as ${JSON.stringify(text)}`);
  return text;
}
