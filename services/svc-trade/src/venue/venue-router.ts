import type { Principal } from '@intafaced/auth';
import type { VenueActionSettled } from '@intafaced/contracts/trade-venue-action-procedures';
import {
  VenueRefusalError,
  isTestVenue,
  positionModesOf,
  subAccountTransferAssetOf,
  withdrawalChainOf,
  type VenuePositionMode,
  type VenueSignature,
} from '@intafaced/venue-contracts';
import type { PreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor, UserVenueDoorError, type DoorCaller, type SubmitAnswer } from './user-venue-door.js';

export interface VenueHealth {
  readonly state: 'up' | 'down';
  readonly since: Date;
  readonly reason: string | null;
  readonly checkedAt: Date;
}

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

  async doorOfAction(principal: Principal, actionKey: string): Promise<UserVenueDoor> {
    const row = await this.deps.store.find(principal.userId, (actionKey ?? '').trim());
    return row ? this.door(row.prepared.venueId) : this.primary;
  }

  /** What became of an action without an answer, also of one for a venue that isn't connected here any more. */
  async settle(principal: Principal, actionKey: string): Promise<VenueActionSettled> {
    try {
      return await (await this.doorOfAction(principal, actionKey)).settleUnanswered(principal, actionKey);
    } catch (err) {
      if (!(err instanceof UserVenueDoorError) || err.code !== 'trade.venue_unknown') throw err;
      // A venue that couldn't be reached since we started hasn't told its name: it may be the one.
      if (this.deps.doors.some((d) => d.connectedVenueId === null)) return { state: 'waiting', detail: null };
      return this.primary.settleUnanswered(principal, actionKey, true);
    }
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
      const answer = await d.submit(principal, actionKey, signature, { ...caller, pressed: true, preloadedRow: row });
      if (venueId) this.observe(venueId, true, null);
      return { door: d, answer };
    } catch (err) {
      if (venueId && err instanceof VenueRefusalError && err.refusal.code === 'venue_down')
        this.observe(venueId, false, err.refusal.detail);
      throw err;
    }
  }
}
