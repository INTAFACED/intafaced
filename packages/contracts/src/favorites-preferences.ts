import { z } from 'zod';
import { marketSymbolSchema } from './market-symbol.js';

export const FAVORITES_NAMESPACE = 'trade.favorites' as const;

export const FAVORITES_MAX = 500;

export const favoritesValueSchema = z.array(marketSymbolSchema).max(FAVORITES_MAX);
export type FavoritesValue = z.infer<typeof favoritesValueSchema>;

export const favoritesPreferenceSchema = z
  .object({ namespace: z.literal(FAVORITES_NAMESPACE), version: z.number().int(), value: favoritesValueSchema.nullable() })
  .strict();
export type FavoritesPreference = z.infer<typeof favoritesPreferenceSchema>;

export function favoritesRequestId(userId: string, ifVersion: number, value: readonly string[]): string {
  return `favorites:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
