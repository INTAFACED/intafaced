import { z } from 'zod';
import { watchlistsValueSchema, type WatchlistsValue } from './watchlists-preferences.js';
import type { ServiceName } from './service-keys.js';

export const IDENTITY_WATCHLISTS_PROCEDURE = 'preferences.watchlistsFor' as const;

export const IDENTITY_WATCHLISTS_CALLERS: readonly ServiceName[] = ['svc-notify'];

export const identityWatchlistsInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
  })
  .strict();
export type IdentityWatchlistsInput = z.infer<typeof identityWatchlistsInputSchema>;

export const identityWatchlistSchema = z
  .object({
    id: z.string().min(1).max(40),
    name: z.string().min(1).max(40),
    symbols: z.array(z.string().min(1).max(65)),
  })
  .strict();
export type IdentityWatchlist = z.infer<typeof identityWatchlistSchema>;

export const identityWatchlistsSchema = z.object({ lists: z.array(identityWatchlistSchema) }).strict();
export type IdentityWatchlists = z.infer<typeof identityWatchlistsSchema>;

export function watchlistsAnswer(value: WatchlistsValue | null): IdentityWatchlists {
  return {
    lists: (value ?? []).map((list) => ({
      id: list.id,
      name: list.name,
      symbols: list.sections.flatMap((section) => section.symbols),
    })),
  };
}

export function parseStoredWatchlists(value: unknown): WatchlistsValue | null {
  if (value === null || value === undefined) return null;
  const parsed = watchlistsValueSchema.safeParse(value);
  if (!parsed.success) throw new Error('identity.watchlists_record_invalid');
  return parsed.data;
}

export type IdentityWatchlistsResult =
  | { readonly state: 'read'; readonly lists: readonly IdentityWatchlist[] }
  | { readonly state: 'unavailable'; readonly code: 'identity.watchlists_unavailable' };

export interface IdentityWatchlistsPort {
  read(input: IdentityWatchlistsInput): Promise<IdentityWatchlistsResult>;
}
