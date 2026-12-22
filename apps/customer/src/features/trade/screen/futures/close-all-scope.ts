import { marketCoin, marketName } from '../../../../data';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import type { FlattenScope } from './flatten-logic';

export type CloseAllAsk = Pick<Extract<DeskAsk, { kind: 'close-all' }>, 'keep' | 'only'>;

export type ScopeFound =
  | { readonly scope: FlattenScope }
  | { readonly bad: 'missing' | 'unknown' | 'not held' | 'several'; readonly name: string }
  | { readonly none: NonNullable<CloseAllAsk['only']> };

const said = (name: string) => name.trim().toLowerCase();
const goesBy = (name: string, symbol: string, base: string | null) =>
  [symbol, marketName(symbol), marketCoin(symbol), base ?? ''].some((one) => one !== '' && said(one) === said(name));

const wanted: Readonly<Record<NonNullable<CloseAllAsk['only']>, (position: VenuePosition) => boolean>> = {
  longs: ({ side }) => side === 'long',
  shorts: ({ side }) => side === 'short',
  winners: ({ unrealisedPnl }) => parseAmount(unrealisedPnl) > 0n,
  losers: ({ unrealisedPnl }) => parseAmount(unrealisedPnl) < 0n,
};

export function scopeOf({ keep, only }: CloseAllAsk, held: readonly VenuePosition[], markets: readonly VenueMarket[]): ScopeFound {
  const baseOf = (symbol: string) => markets.find((market) => market.symbol === symbol)?.baseAsset ?? null;
  const open = held.filter((position) => parseAmount(position.size) > 0n);
  const kept: string[] = [];
  for (const name of keep) {
    if (said(name) === '') return { bad: 'missing', name };
    const exact = open.filter(({ symbol }) => said(symbol) === said(name));
    const named = exact.length > 0 ? exact : open.filter(({ symbol }) => goesBy(name, symbol, baseOf(symbol)));
    const symbols = [...new Set(named.map(({ symbol }) => symbol))];
    if (symbols.length > 1) return { bad: 'several', name };
    if (symbols.length === 0)
      return { bad: markets.some(({ symbol, baseAsset }) => goesBy(name, symbol, baseAsset)) ? 'not held' : 'unknown', name };
    kept.push(symbols[0]!);
  }
  if (!only) return { scope: { keep: kept, markets: null } };
  const closing = open.filter((position) => wanted[only](position) && !kept.includes(position.symbol)).map(({ symbol }) => symbol);
  return closing.length > 0 ? { scope: { keep: kept, markets: [...new Set(closing)] } } : { none: only };
}
