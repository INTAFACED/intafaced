import type { Sql } from 'postgres';
import { compare, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { venueSymbolBody, type UserVenueMarket } from '@intafaced/venue-contracts';
import { feeScheduleRowAt } from '../spot/fee-schedule-store.js';

export type BuilderFeeVersionCode =
  | 'trade.builder_fee_blank'
  | 'trade.builder_fee_above_venue_cap'
  | 'trade.builder_fee_cap_unknown'
  | 'trade.builder_fee_venue_unknown'
  | 'trade.builder_fee_market_unknown';

export class BuilderFeeVersionError extends Error {
  constructor(
    readonly code: BuilderFeeVersionCode,
    message: string,
  ) {
    super(message);
    this.name = 'BuilderFeeVersionError';
  }
}

export type BuilderFeeMarketKind = UserVenueMarket['kind'];
const isKind = (v: string): v is BuilderFeeMarketKind => v === 'spot' || v === 'perpetual';

export interface VenueBuilderFees {
  readonly defaultGroup: string;
  readonly kindGroups: ReadonlyMap<BuilderFeeMarketKind, string>;
  readonly marketGroups: ReadonlyMap<string, string>;
  readonly groups: ReadonlyMap<string, Amount>;
}

export type BuilderFeeBook = ReadonlyMap<string, VenueBuilderFees>;

const ID = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,63}$/;
const RATE = /^(?:0|[1-9]\d{0,3})(?:\.\d{1,4})?$/;

const rec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const blank = (message: string): never => {
  throw new BuilderFeeVersionError('trade.builder_fee_blank', message);
};

export function parseBuilderFees(raw: unknown): BuilderFeeBook | null {
  if (raw === undefined) return null;
  if (!rec(raw) || Object.keys(raw).length === 0) blank('builderFees must name at least one venue');
  const book = new Map<string, VenueBuilderFees>();
  for (const [venueId, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!ID.test(venueId)) blank(`builderFees names a venue id that is not an id: ${JSON.stringify(venueId)}`);
    if (!rec(entry)) blank(`builderFees.${venueId} must be an object`);
    const e = entry as Record<string, unknown>;
    for (const key of Object.keys(e))
      if (key !== 'defaultGroup' && key !== 'kindGroups' && key !== 'marketGroups' && key !== 'groups')
        blank(`builderFees.${venueId}.${key} is not a field`);
    if (!rec(e.groups) || Object.keys(e.groups).length === 0) blank(`builderFees.${venueId}.groups must name at least one group`);
    const groups = new Map<string, Amount>();
    for (const [group, rate] of Object.entries(e.groups as Record<string, unknown>)) {
      if (!ID.test(group)) blank(`builderFees.${venueId}.groups names a group that is not an id: ${JSON.stringify(group)}`);
      if (typeof rate !== 'string' || rate.trim() === '') blank(`the builder fee of ${venueId} / ${group} is blank`);
      if (!RATE.test(rate as string))
        blank(`the builder fee of ${venueId} / ${group} must be a decimal string of bps from 0 to 9999, at most four places`);
      groups.set(group, parseAmount(rate as string));
    }
    if (typeof e.defaultGroup !== 'string' || !groups.has(e.defaultGroup))
      blank(`builderFees.${venueId}.defaultGroup must be one of its groups`);
    const marketGroups = new Map<string, string>();
    if (e.marketGroups !== undefined) {
      if (!rec(e.marketGroups)) blank(`builderFees.${venueId}.marketGroups must be an object of symbol to group`);
      for (const [symbol, group] of Object.entries(e.marketGroups as Record<string, unknown>)) {
        if (!ID.test(venueSymbolBody(symbol)))
          blank(`builderFees.${venueId}.marketGroups names a symbol that is not an id: ${JSON.stringify(symbol)}`);
        if (typeof group !== 'string' || !groups.has(group)) blank(`builderFees.${venueId}.marketGroups.${symbol} names no group of it`);
        marketGroups.set(symbol, group as string);
      }
    }
    const kindGroups = new Map<BuilderFeeMarketKind, string>();
    const rawKinds = e.kindGroups;
    if (rawKinds !== undefined) {
      if (!rec(rawKinds)) return blank(`builderFees.${venueId}.kindGroups must be an object of market kind to group`);
      for (const [kind, group] of Object.entries(rawKinds)) {
        if (!isKind(kind))
          return blank(`builderFees.${venueId}.kindGroups names a kind that is not spot or perpetual: ${JSON.stringify(kind)}`);
        if (typeof group !== 'string' || !groups.has(group)) return blank(`builderFees.${venueId}.kindGroups.${kind} names no group of it`);
        kindGroups.set(kind, group);
      }
    }
    book.set(venueId, { defaultGroup: e.defaultGroup as string, kindGroups, marketGroups, groups });
  }
  return book;
}

export function builderFeeOf(
  book: BuilderFeeBook | null,
  { venueId, symbol, kind }: { readonly venueId: string; readonly symbol: string; readonly kind: BuilderFeeMarketKind },
): { group: string; feeBps: Amount } | null {
  const venue = book?.get(venueId);
  if (!venue) return null;
  const group = venue.marketGroups.get(symbol) ?? venue.kindGroups.get(kind) ?? venue.defaultGroup;
  const feeBps = venue.groups.get(group);
  if (feeBps === undefined)
    throw new BuilderFeeVersionError('trade.builder_fee_blank', `the builder fee of ${venueId} / ${group} is blank`);
  return { group, feeBps };
}

/** The most we charge at this exchange in any market. Nobody is ever asked to agree to more. Null: no fee is published. */
export function highestBuilderFee(book: BuilderFeeBook | null, venueId: string, otherwise: Amount | null): Amount | null {
  const groups = book?.get(venueId)?.groups;
  return [...(groups?.values() ?? [])].reduce((most, fee) => (most === null || compare(fee, most) > 0 ? fee : most), otherwise);
}

export function assertWithinVenueCaps(
  book: BuilderFeeBook,
  venue: { readonly venueId: string; readonly markets: readonly UserVenueMarket[] } | null,
): void {
  for (const [venueId, fees] of book) {
    if (!venue || venue.venueId !== venueId) {
      throw new BuilderFeeVersionError(
        'trade.builder_fee_venue_unknown',
        venue
          ? `builder fees name ${venueId}, but the user-venue door reaches ${venue.venueId}: a cap can only be read from the venue itself`
          : `builder fees name ${venueId}, but the user-venue door is off, so the venue's cap cannot be read`,
      );
    }
    const listed = new Map(venue.markets.map((m) => [m.symbol, m]));
    for (const symbol of fees.marketGroups.keys()) {
      if (!listed.has(symbol)) throw new BuilderFeeVersionError('trade.builder_fee_market_unknown', `${venueId} lists no market ${symbol}`);
    }
    for (const market of venue.markets) {
      const fee = builderFeeOf(book, { venueId, symbol: market.symbol, kind: market.kind })!;
      const cap = market.builderFeeCapBps ?? { known: false };
      if (!cap.known) {
        throw new BuilderFeeVersionError(
          'trade.builder_fee_cap_unknown',
          `${venueId} publishes no builder-fee cap on ${market.symbol}, so a builder fee there cannot be shown to be within it`,
        );
      }
      if (compare(fee.feeBps, cap.value) > 0) {
        throw new BuilderFeeVersionError(
          'trade.builder_fee_above_venue_cap',
          `the builder fee of ${venueId} / ${fee.group} is ${formatAmount(fee.feeBps)} bps, above ${venueId}'s cap of ${formatAmount(cap.value)} bps on ${market.symbol}`,
        );
      }
    }
  }
}

const parsedBuilderFeeCache = new WeakMap<object, { readonly version: string; readonly book: BuilderFeeBook | null }>();

export async function builderFeesAt(sql: Sql, at: Date): Promise<{ version: string | null; book: BuilderFeeBook | null }> {
  const row = await feeScheduleRowAt(sql, at);
  if (!row) return { version: null, book: null };
  const cached = parsedBuilderFeeCache.get(row);
  if (cached) return cached;
  const parsed = { version: row.version, book: parseBuilderFees(row.schedule.builderFees) };
  parsedBuilderFeeCache.set(row, parsed);
  return parsed;
}

export function sameBuilderFees(a: unknown, b: unknown): boolean {
  const canonical = (v: unknown): unknown =>
    v === null || typeof v !== 'object'
      ? v
      : Array.isArray(v)
        ? v.map(canonical)
        : Object.fromEntries(
            Object.keys(v)
              .sort()
              .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
          );
  return JSON.stringify(canonical(a) ?? null) === JSON.stringify(canonical(b) ?? null);
}
