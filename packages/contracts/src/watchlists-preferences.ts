import { z } from 'zod';
import { marketSymbolSchema } from './market-symbol.js';

import { WATCHLISTS_NAMESPACE } from './desk-preference-namespaces.js';
export { WATCHLISTS_NAMESPACE };
export const SAVED_SCREENS_NAMESPACE = 'trade.screens' as const;

export const WATCHLIST_FLAGS = ['red', 'amber', 'green', 'blue'] as const;
export const SCREEN_COLUMNS = ['last', 'change', 'volume', 'high', 'low', 'funding', 'openInterest'] as const;
export const SCREEN_KINDS = ['spot', 'perpetual'] as const;
export const SCREEN_SORTS = ['change', 'volume', 'funding', 'last', 'high', 'low', 'openInterest', 'symbol'] as const;
export const SCREEN_TIMEFRAMES = ['24h', '4h', '1h', '1d'] as const;

export const WATCHLIST_HARD_SYMBOL_MAX = 1000;
export const WATCHLIST_MAX_LISTS = 20;
export const WATCHLIST_MAX_SECTIONS = 10;

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'id');
const symbol = marketSymbolSchema;
const decimalText = z.string().regex(/^-?\d{1,18}(\.\d{1,18})?$/, 'decimal');

export const watchlistSectionSchema = z
  .object({
    id,
    title: z.string().trim().min(1).max(40),
    collapsed: z.boolean(),
    symbols: z.array(symbol).max(WATCHLIST_HARD_SYMBOL_MAX),
  })
  .strict()
  .refine((section) => new Set(section.symbols).size === section.symbols.length, 'each symbol once in a section');

export const watchlistSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(40),
    flag: z.enum(WATCHLIST_FLAGS).nullable(),
    sections: z.array(watchlistSectionSchema).min(1).max(WATCHLIST_MAX_SECTIONS),
  })
  .strict()
  .refine((list) => {
    const all = list.sections.flatMap((section) => section.symbols);
    return new Set(all).size === all.length;
  }, 'each symbol once in a list');

export const watchlistsValueSchema = z
  .array(watchlistSchema)
  .max(WATCHLIST_MAX_LISTS)
  .refine((lists) => new Set(lists.map((list) => list.id)).size === lists.length, 'each list id once');
export type WatchlistsValue = z.infer<typeof watchlistsValueSchema>;
export type WatchlistValue = z.infer<typeof watchlistSchema>;

export const watchlistsPreferenceSchema = z
  .object({ namespace: z.literal(WATCHLISTS_NAMESPACE), version: z.number().int(), value: watchlistsValueSchema.nullable() })
  .strict();
export type WatchlistsPreference = z.infer<typeof watchlistsPreferenceSchema>;

export const savedScreenFiltersSchema = z
  .object({
    quote: z.string().trim().max(12).nullable(),
    changeMin: decimalText.nullable(),
    changeMax: decimalText.nullable(),
    volumeMin: decimalText.nullable(),
    lastMin: decimalText.nullable(),
    lastMax: decimalText.nullable(),
    fundingMin: decimalText.nullable().optional(),
    fundingMax: decimalText.nullable().optional(),
    openInterestMin: decimalText.nullable().optional(),
    universe: z.enum(['all', 'list']),
    listId: id.nullable(),
    kind: z.enum(SCREEN_KINDS).optional(),
  })
  .strict();
export const savedScreenSchema = z
  .object({
    id,
    name: z.string().trim().min(1).max(60),
    filters: savedScreenFiltersSchema,
    columns: z.array(z.enum(SCREEN_COLUMNS)).max(SCREEN_COLUMNS.length),
    changeTimeframe: z.enum(SCREEN_TIMEFRAMES),
    sort: z
      .object({ by: z.enum(SCREEN_SORTS), direction: z.enum(['asc', 'desc']) })
      .strict()
      .optional(),
  })
  .strict();
export const savedScreensValueSchema = z
  .array(savedScreenSchema)
  .max(50)
  .refine(
    (screens: Array<z.infer<typeof savedScreenSchema>>) => new Set(screens.map((screen) => screen.id)).size === screens.length,
    'each screen id once',
  );
export type SavedScreensValue = z.infer<typeof savedScreensValueSchema>;
export type SavedScreen = z.infer<typeof savedScreenSchema>;

export const savedScreensPreferenceSchema = z
  .object({ namespace: z.literal(SAVED_SCREENS_NAMESPACE), version: z.number().int(), value: savedScreensValueSchema.nullable() })
  .strict();
export type SavedScreensPreference = z.infer<typeof savedScreensPreferenceSchema>;

export function recordDigest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}

export function watchlistsRequestId(userId: string, ifVersion: number, value: WatchlistsValue): string {
  return `watchlists:${userId.toLowerCase()}:${ifVersion}:${recordDigest(JSON.stringify(value))}`;
}
export function savedScreensRequestId(userId: string, ifVersion: number, value: SavedScreensValue): string {
  return `saved-screens:${userId.toLowerCase()}:${ifVersion}:${recordDigest(JSON.stringify(value))}`;
}
