import { z } from 'zod';

export const TOKEN_WATCHLIST_NAMESPACE = 'protocol.token-watchlist' as const;
export const ADDRESS_WATCHES_NAMESPACE = 'protocol.address-watches' as const;

export const PROTOCOL_WATCH_MAX = 500;
export const WATCH_TAG_MAX = 40;
export const WATCH_NOTE_MAX = 280;

const address = z.string().regex(/^0x[0-9a-f]{40}$/, 'lower-case 20-byte hex address');

export const tokenWatchlistValueSchema = z
  .array(address)
  .max(PROTOCOL_WATCH_MAX)
  .refine((list) => new Set(list).size === list.length, 'each token once');
export type TokenWatchlistValue = z.infer<typeof tokenWatchlistValueSchema>;

export const addressWatchSchema = z
  .object({
    address,
    tag: z.string().trim().min(1).max(WATCH_TAG_MAX),
    note: z.string().max(WATCH_NOTE_MAX),
  })
  .strict();
export type AddressWatch = z.infer<typeof addressWatchSchema>;

export const addressWatchesValueSchema = z
  .array(addressWatchSchema)
  .max(PROTOCOL_WATCH_MAX)
  .refine((list) => new Set(list.map((watch) => watch.address)).size === list.length, 'each address once');
export type AddressWatchesValue = z.infer<typeof addressWatchesValueSchema>;

export const tokenWatchlistPreferenceSchema = z
  .object({ namespace: z.literal(TOKEN_WATCHLIST_NAMESPACE), version: z.number().int(), value: tokenWatchlistValueSchema.nullable() })
  .strict();
export const addressWatchesPreferenceSchema = z
  .object({ namespace: z.literal(ADDRESS_WATCHES_NAMESPACE), version: z.number().int(), value: addressWatchesValueSchema.nullable() })
  .strict();
export type TokenWatchlistPreference = z.infer<typeof tokenWatchlistPreferenceSchema>;
export type AddressWatchesPreference = z.infer<typeof addressWatchesPreferenceSchema>;

export function mergeTokenWatchlists(account: readonly string[], browser: readonly string[]): TokenWatchlistValue {
  const merged = [...account];
  for (const entry of browser) {
    const key = entry.toLowerCase();
    if (/^0x[0-9a-f]{40}$/.test(key) && !merged.includes(key)) merged.push(key);
  }
  return merged;
}

export function upsertAddressWatch(list: readonly AddressWatch[], watch: AddressWatch): AddressWatchesValue {
  const key = watch.address.toLowerCase();
  const next = { ...watch, address: key, tag: watch.tag.trim() };
  const index = list.findIndex((entry) => entry.address === key);
  if (index === -1) return [...list, next];
  return list.map((entry, at) => (at === index ? next : entry));
}

export function protocolWatchRequestId(
  userId: string,
  namespace: typeof TOKEN_WATCHLIST_NAMESPACE | typeof ADDRESS_WATCHES_NAMESPACE,
  ifVersion: number,
  value: unknown,
): string {
  return `${namespace}:${userId.toLowerCase()}:${ifVersion}:${digest(JSON.stringify(value))}`;
}

function digest(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
