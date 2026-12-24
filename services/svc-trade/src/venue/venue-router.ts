import type { Amount } from '@intafaced/ledger-client/money';
import type { Principal } from '@intafaced/auth';
import {
  VenueRefusalError,
  isTestVenue,
  positionModesOf,
  subAccountTransferAssetOf,
  withdrawalChainOf,
  type VenuePositionMode,
  type AsOf,
  type PlaceUserOrderIntent,
  type UserVenueAccount,
  type UserVenueMarket,
  type VenueBook,
  type VenueOrderPreview,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import type { PreparedActionStore } from './prepared-action-store.js';
import { rankRoute, type CandidateCost, type RouteReasonCode } from './route-ranking.js';
import { UserVenueDoor, UserVenueDoorError, type DoorCaller, type SubmitAnswer } from './user-venue-door.js';

const STRIP_DEPTH = 5;

export interface VenueHealth {
  readonly state: 'up' | 'down';
  readonly since: Date;
  readonly reason: string | null;
  readonly checkedAt: Date;
}

export type BuilderFeeShown =
  | { readonly published: false }
  | { readonly published: true; readonly carries: false }
  | {
      readonly published: true;
      readonly carries: true;
      readonly feeBps: Amount;
    };

export interface MarketVenueRow {
  readonly venueId: string | null;
  readonly displayName: string | null;
  readonly test: boolean;
  readonly health: VenueHealth;
  readonly listed: boolean | null;
  readonly market: Pick<
    UserVenueMarket,
    'kind' | 'baseAsset' | 'quoteAsset' | 'makerFeeBps' | 'takerFeeBps' | 'lotSize' | 'tickSize'
  > | null;
  readonly book: AsOf<VenueBook> | null;
  readonly builderFee: BuilderFeeShown | null;
  readonly account: 'signable' | 'connect' | 'unknown';
}

export type ExcludedCode = 'venue_down' | 'not_listed' | 'no_account' | 'builder_fee_not_published' | `refused:${string}`;

export interface ExcludedVenue {
  readonly venueId: string | null;
  readonly displayName: string | null;
  readonly code: ExcludedCode;
  readonly detail: string;
}

export type ShownBest = { readonly price: Amount; readonly amount: Amount } | null;

export interface RouteChoice {
  readonly shownBest: ShownBest;
  readonly venueId: string;
  readonly displayName: string;
  readonly test: boolean;
  readonly preview: AsOf<VenueOrderPreview>;
  readonly cost: CandidateCost;
}

export interface RoutePreview {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: Amount;
  readonly quoteAsset: string | null;
  readonly chosen: RouteChoice | null;
  readonly others: readonly (CandidateCost & { readonly displayName: string; readonly shownBest: ShownBest })[];
  readonly excluded: readonly ExcludedVenue[];
  readonly reason: RouteReasonCode | 'no_signable_venue_up';
  readonly at: Date;
}

const ADDRESS_RE = /^0x[0-9a-f]{40}$/;

export function parseUserVenueUrls(raw: string | undefined): string[] {
  const out: string[] = [];
  for (const part of (raw ?? '').split(',')) {
    const url = part.trim();
    if (url === '') continue;
    if (!/^https?:\/\/\S+$/.test(url)) throw new Error(`TRADE_USER_VENUE_URLS entries must be http(s) URLs, got ${JSON.stringify(url)}`);
    out.push(url);
  }
  return out;
}

export interface UserVenueRouterDeps {
  readonly doors: readonly UserVenueDoor[];
  readonly store: PreparedActionStore;
  readonly now: () => Date;
}

export class UserVenueRouter {
  private readonly health = new Map<string, VenueHealth>();

  constructor(private readonly deps: UserVenueRouterDeps) {
    if (deps.doors.length === 0) throw new Error('the venue router needs at least one door');
  }

  get primary(): UserVenueDoor {
    return this.deps.doors[0]!;
  }

  get routes(): boolean {
    return this.deps.doors.length > 1;
  }

  private observe(venueId: string, up: boolean, reason: string | null): void {
    const now = this.deps.now();
    const was = this.health.get(venueId);
    const state = up ? 'up' : 'down';
    this.health.set(venueId, {
      state,
      since: was && was.state === state ? was.since : now,
      reason: up ? null : reason,
      checkedAt: now,
    });
  }

  private async watched<T>(venueId: string, read: () => Promise<T>): Promise<T> {
    try {
      const value = await read();
      this.observe(venueId, true, null);
      return value;
    } catch (err) {
      if (err instanceof VenueRefusalError && err.refusal.code === 'venue_down') this.observe(venueId, false, err.refusal.detail);
      throw err;
    }
  }

  async door(venueId?: string | null): Promise<UserVenueDoor> {
    const id = (venueId ?? '').trim();
    if (id === '') return this.primary;
    for (const d of this.deps.doors) {
      if (d.connectedVenueId === id) return d;
    }
    for (const d of this.deps.doors) {
      if (d.connectedVenueId !== null) continue;
      try {
        if ((await d.venue()).venue.id === id) return d;
      } catch {}
    }
    throw new UserVenueDoorError(`no venue ${JSON.stringify(id)} is configured here`, 'trade.venue_unknown', 404);
  }

  async demo() {
    for (const d of this.deps.doors) {
      let venue;
      try {
        venue = (await d.venue()).venue;
      } catch {
        continue;
      }
      if (!isTestVenue(venue)) continue;
      return {
        environment: 'demo' as const,
        venueId: venue.id,
        displayName: venue.displayName,
        proofLevel: venue.proofLevel,
        label: 'TEST' as const,
        ledger: 'none' as const,
      };
    }
    throw new UserVenueDoorError('no TEST venue is configured here, so there is no demo environment', 'trade.demo_unavailable', 503);
  }

  async venues(): Promise<
    {
      venueId: string | null;
      displayName: string | null;
      test: boolean;
      health: VenueHealth;
      positionModes?: readonly VenuePositionMode[];
      positionMoves?: boolean;
      marginAsset?: string;
      subAccountAssets?: readonly string[] | null;
      withdrawalChainId?: number | null;
    }[]
  > {
    const out = [];
    for (const d of this.deps.doors) {
      try {
        const v = await d.venue();
        const id = v.venue.id;
        if (!this.health.has(id)) this.observe(id, true, null);
        out.push({
          venueId: id,
          displayName: v.venue.displayName,
          test: isTestVenue(v.venue),
          health: this.health.get(id)!,
          positionModes: positionModesOf(v.venue),
          positionMoves: v.venue.positionMoves === true,
          marginAsset: subAccountTransferAssetOf(v.venue, 'USDC'),
          subAccountAssets: v.venue.subAccountTransferAssets ? Object.values(v.venue.subAccountTransferAssets) : null,
          withdrawalChainId: withdrawalChainOf(v.venue),
        });
      } catch (err) {
        const reason = err instanceof VenueRefusalError ? err.refusal.detail : (err as Error).message;
        const id = d.connectedVenueId;
        if (id) this.observe(id, false, reason);
        const now = this.deps.now();
        out.push({
          venueId: id,
          displayName: null,
          test: true,
          health: id ? this.health.get(id)! : { state: 'down' as const, since: now, reason, checkedAt: now },
        });
      }
    }
    return out;
  }

  private async rowOf(d: UserVenueDoor, owner: string | null, symbol: string, side: 'buy' | 'sell'): Promise<MarketVenueRow> {
    let venue;
    try {
      venue = await d.venue();
    } catch (err) {
      const reason = err instanceof VenueRefusalError ? err.refusal.detail : (err as Error).message;
      const now = this.deps.now();
      const id = d.connectedVenueId;
      if (id) this.observe(id, false, reason);
      return {
        venueId: id,
        displayName: null,
        test: true,
        health: id ? this.health.get(id)! : { state: 'down', since: now, reason, checkedAt: now },
        listed: null,
        market: null,
        book: null,
        builderFee: null,
        account: 'unknown',
      };
    }
    const id = venue.venue.id;
    const base = { venueId: id, displayName: venue.venue.displayName, test: isTestVenue(venue.venue) };
    try {
      const shown = await this.watched(id, () => d.markets());
      const market = shown.value.find((m) => m.symbol === symbol) ?? null;
      if (!market) {
        return { ...base, health: this.health.get(id)!, listed: false, market: null, book: null, builderFee: null, account: 'unknown' };
      }
      const acct: UserVenueAccount | null = owner ? { venueId: id, owner, subAccount: null } : null;
      const [book, fee, balances, agents] = await Promise.all([
        this.watched(id, () => venue.book(symbol, STRIP_DEPTH)),
        d.builderFeeFor(symbol, side),
        acct ? this.watched(id, () => venue.balances(acct)) : Promise.resolve(null),
        acct ? this.watched(id, () => venue.agents(acct)) : Promise.resolve(null),
      ]);
      const builderFee: BuilderFeeShown =
        fee === null
          ? { published: false }
          : fee.carries
            ? { published: true, carries: true, feeBps: fee.feeBps }
            : { published: true, carries: false };
      const account: MarketVenueRow['account'] =
        balances && agents ? (balances.value.some((b) => b.total > 0n) || agents.value.length > 0 ? 'signable' : 'connect') : 'unknown';
      return {
        ...base,
        health: this.health.get(id)!,
        listed: true,
        market: {
          kind: market.kind,
          baseAsset: market.baseAsset,
          quoteAsset: market.quoteAsset,
          makerFeeBps: market.makerFeeBps,
          takerFeeBps: market.takerFeeBps,
          lotSize: market.lotSize,
          tickSize: market.tickSize,
        },
        book,
        builderFee,
        account,
      };
    } catch (err) {
      if (!(err instanceof VenueRefusalError && err.refusal.code === 'venue_down')) throw err;
      return { ...base, health: this.health.get(id)!, listed: null, market: null, book: null, builderFee: null, account: 'unknown' };
    }
  }

  async marketVenues(
    ownerRaw: string | null,
    symbol: string,
    side: 'buy' | 'sell' = 'buy',
  ): Promise<{ symbol: string; venues: MarketVenueRow[]; at: Date }> {
    const s = (symbol ?? '').trim();
    if (!/^\S{1,64}$/.test(s)) throw new UserVenueDoorError('symbol must be a venue market symbol', 'trade.venue_request_invalid', 400);
    const owner = ownerRaw ? ownerRaw.trim().toLowerCase() : null;
    if (owner !== null && !ADDRESS_RE.test(owner)) {
      throw new UserVenueDoorError('owner must be the wallet address (0x and 40 hex)', 'trade.venue_request_invalid', 400);
    }
    const venues = await Promise.all(this.deps.doors.map((d) => this.rowOf(d, owner, s, side)));
    return { symbol: s, venues, at: this.deps.now() };
  }

  async routePreview(principal: Principal, ownerRaw: string, intent: PlaceUserOrderIntent): Promise<RoutePreview> {
    if (intent?.kind !== 'place_order') {
      throw new UserVenueDoorError('a route preview takes an order intent (kind place_order)', 'trade.venue_request_invalid', 400);
    }
    const owner = (ownerRaw ?? '').trim().toLowerCase();
    if (!ADDRESS_RE.test(owner))
      throw new UserVenueDoorError('owner must be the wallet address (0x and 40 hex)', 'trade.venue_request_invalid', 400);
    const rows = await Promise.all(this.deps.doors.map(async (d) => ({ d, row: await this.rowOf(d, owner, intent.symbol, intent.side) })));
    const excluded: ExcludedVenue[] = [];
    const previews: {
      venueId: string;
      displayName: string;
      test: boolean;
      quote: string;
      base: string;
      shownBest: ShownBest;
      preview: AsOf<VenueOrderPreview>;
    }[] = [];
    type VenuePreviewItem = (typeof previews)[number];
    const outcomes = await Promise.all(
      rows.map(async ({ d, row }): Promise<{ excluded: ExcludedVenue } | { preview: VenuePreviewItem }> => {
        const who = { venueId: row.venueId, displayName: row.displayName };
        if (row.health.state === 'down') {
          return { excluded: { ...who, code: 'venue_down', detail: row.health.reason ?? 'the venue is down' } };
        }
        if (row.listed !== true || !row.market || !row.venueId || !row.displayName) {
          return { excluded: { ...who, code: 'not_listed', detail: `${intent.symbol} is not listed on this venue` } };
        }
        if (row.account !== 'signable') {
          return { excluded: { ...who, code: 'no_account', detail: 'no account here your wallet can sign for: connect to use' } };
        }
        if (row.builderFee && !row.builderFee.published) {
          return {
            excluded: { ...who, code: 'builder_fee_not_published', detail: 'our builder fee is not published (owner value blank)' },
          };
        }
        const venueId = row.venueId;
        try {
          const preview = await this.watched(venueId, () => d.preview(principal, owner, intent));
          const refusal = preview.value.refusal ?? null;
          if (refusal) {
            return {
              excluded: { ...who, code: refusal.code === 'venue_down' ? 'venue_down' : `refused:${refusal.code}`, detail: refusal.detail },
            };
          }
          const level = (intent.side === 'buy' ? row.book?.value.asks : row.book?.value.bids)?.[0] ?? null;
          const shownBest = level ? { price: level.price, amount: level.amount } : null;
          return {
            preview: {
              venueId,
              displayName: row.displayName,
              test: row.test,
              quote: row.market.quoteAsset,
              base: row.market.baseAsset,
              shownBest,
              preview,
            },
          };
        } catch (err) {
          if (err instanceof VenueRefusalError) {
            return {
              excluded: {
                ...who,
                code: err.refusal.code === 'venue_down' ? 'venue_down' : `refused:${err.refusal.code}`,
                detail: err.refusal.detail,
              },
            };
          }
          if (err instanceof UserVenueDoorError) {
            return { excluded: { ...who, code: `refused:${err.code}`, detail: err.message } };
          }
          throw err;
        }
      }),
    );
    for (const outcome of outcomes) {
      if ('excluded' in outcome) excluded.push(outcome.excluded);
      else previews.push(outcome.preview);
    }
    const at = this.deps.now();
    const quoteAsset = previews[0]?.quote ?? null;
    const ranked = quoteAsset
      ? rankRoute(
          previews.map((p) => ({ venueId: p.venueId, preview: p.preview.value })),
          { side: intent.side, amount: intent.amount },
          { base: previews[0]!.base, quote: quoteAsset },
        )
      : null;
    if (!ranked) {
      return {
        symbol: intent.symbol,
        side: intent.side,
        amount: intent.amount,
        quoteAsset,
        chosen: null,
        others: [],
        excluded,
        reason: 'no_signable_venue_up',
        at,
      };
    }
    const byId = new Map(previews.map((p) => [p.venueId, p] as const));
    const chosen = byId.get(ranked.chosen.venueId)!;
    return {
      symbol: intent.symbol,
      side: intent.side,
      amount: intent.amount,
      quoteAsset,
      chosen: {
        venueId: chosen.venueId,
        displayName: chosen.displayName,
        test: chosen.test,
        shownBest: chosen.shownBest,
        preview: chosen.preview,
        cost: ranked.chosen,
      },
      others: ranked.others.map((o) => ({
        ...o,
        displayName: byId.get(o.venueId)!.displayName,
        shownBest: byId.get(o.venueId)!.shownBest,
      })),
      excluded,
      reason: ranked.reason,
      at,
    };
  }

  async doorOfAction(principal: Principal, actionKey: string): Promise<UserVenueDoor> {
    const row = await this.deps.store.find(principal.userId, (actionKey ?? '').trim());
    return row ? this.door(row.prepared.venueId) : this.primary;
  }

  async submit(principal: Principal, actionKey: string, signature: VenueSignature): Promise<SubmitAnswer> {
    return this.submitRequest(principal, { actionKey, signature });
  }

  async submitRequest(
    principal: Principal,
    req: { readonly actionKey: string; readonly signature: VenueSignature } & Pick<DoorCaller, 'requestDeadline' | 'beforeFirstSend'>,
  ): Promise<SubmitAnswer> {
    return (await this.submitWithDoor(principal, req)).answer;
  }

  async submitWithDoor(
    principal: Principal,
    req: { readonly actionKey: string; readonly signature: VenueSignature } & Pick<DoorCaller, 'requestDeadline' | 'beforeFirstSend'>,
  ): Promise<{ door: UserVenueDoor; answer: SubmitAnswer }> {
    const row = await this.deps.store.find(principal.userId, (req.actionKey ?? '').trim());
    const d = row ? await this.door(row.prepared.venueId) : this.primary;
    const venueId = row?.prepared.venueId ?? null;
    try {
      const { actionKey, signature, ...caller } = req;
      const answer = await d.submit(principal, actionKey, signature, { ...caller, preloadedRow: row });
      if (venueId) this.observe(venueId, true, null);
      return { door: d, answer };
    } catch (err) {
      if (venueId && err instanceof VenueRefusalError && err.refusal.code === 'venue_down')
        this.observe(venueId, false, err.refusal.detail);
      throw err;
    }
  }
}
