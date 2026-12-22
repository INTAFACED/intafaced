import type { UserVenueMarketNames } from '@intafaced/venue-contracts';
import type { Json } from './core.js';

const ROWS_READ_MOST = 2_000;
const WORDS_MOST = 4;
const SAID = /^[\p{L}\p{N}][\p{L}\p{N} .&^/+-]{0,31}$/u;

const said = (value: Json | undefined): string | null => {
  const text = typeof value === 'string' ? value.trim() : '';
  return SAID.test(text) ? text : null;
};

/** External: Hyperliquid's `perpConciseAnnotations` answers `[[coin, { category, displayName?, keywords? }]]` for the perp DEXs' own markets, in their deployers' words. */
export function namesPublished(answer: Json): ReadonlyMap<string, UserVenueMarketNames> {
  if (!Array.isArray(answer)) throw new Error('venue answer: perpConciseAnnotations is not a list');
  const names = new Map<string, UserVenueMarketNames>();
  for (const row of answer.slice(0, ROWS_READ_MOST)) {
    const [coin, about] = Array.isArray(row) ? row : [];
    if (typeof coin !== 'string' || about === undefined || about === null || typeof about !== 'object' || Array.isArray(about)) continue;
    const display = said(about.displayName);
    const keywords = Array.isArray(about.keywords) ? about.keywords.slice(0, WORDS_MOST) : [];
    const words = keywords.flatMap((word) => said(word) ?? []);
    if (display !== null || words.length > 0) names.set(coin, { display, words });
  }
  return names;
}
