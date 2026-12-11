/**
 * The account's favourite markets (`trade.favorites`): the symbols a person starred, in the order starred, kept on the
 * account so every device shows the same stars (J-charts-desk-11, intafaced#12318). Until this record a star lived only in
 * the browser that set it.
 *
 * Stored through the identity preferences door (`preferences.get` / `preferences.set`, compare-and-set on `version`). A view
 * record only: it never places an order or changes a price or a balance. Symbols are checked for shape here
 * (`market-symbol.ts`); a symbol no longer listed simply shows no row.
 */
import { z } from 'zod';
import { marketSymbolSchema } from './market-symbol.js';

export const FAVORITES_NAMESPACE = 'trade.favorites' as const;

/** A fixed guard against a runaway write: more stars than any listing has markets. */
export const FAVORITES_MAX = 500;

/** The shape. Each symbol once is checked by the door (svc-identity `parseFavorites`), so the published schema stays exact. */
export const favoritesValueSchema = z.array(marketSymbolSchema).max(FAVORITES_MAX);
export type FavoritesValue = z.infer<typeof favoritesValueSchema>;

export const favoritesPreferenceSchema = z
  .object({ namespace: z.literal(FAVORITES_NAMESPACE), version: z.number().int(), value: favoritesValueSchema.nullable() })
  .strict();
export type FavoritesPreference = z.infer<typeof favoritesPreferenceSchema>;

/** The client request id of a write: a business key per (person, version read, value written), never random. */
export function favoritesRequestId(userId: string, ifVersion: number, value: readonly string[]): string {
  return `favorites:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

/** A short, stable digest (FNV-1a, 64 bits), as the desk settings' request id. */
function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
