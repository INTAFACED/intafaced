import type { Amount } from '@intafaced/ledger-client/money';
import {
  VenueUnavailableError,
  midFromSnapshot,
  type MarketDataAdapter,
  type VenueBookSnapshot,
  type VenueUnavailableReason,
} from '@intafaced/venue-contracts';

export type CaptureHoleReason = 'not_connected' | VenueUnavailableReason | 'capture_failed';

export interface CaptureBookRecord {
  readonly kind: 'book';
  readonly venueId: string;
  readonly symbol: string;
  readonly capturedAt: Date;
  readonly snapshot: VenueBookSnapshot;
}

export interface CaptureHoleRecord {
  readonly kind: 'hole';
  readonly venueId: string;
  readonly symbol: string;
  readonly capturedAt: Date;
  readonly reason: CaptureHoleReason;
  readonly detail: string;
}

export type CaptureRecord = CaptureBookRecord | CaptureHoleRecord;

export function isCaptureHole(record: CaptureRecord): record is CaptureHoleRecord {
  return record.kind === 'hole';
}

export function isCaptureBook(record: CaptureRecord): record is CaptureBookRecord {
  return record.kind === 'book';
}

export function isQuietMarketBook(record: CaptureRecord): boolean {
  return record.kind === 'book' && record.snapshot.bids.length === 0 && record.snapshot.asks.length === 0;
}

export function bookFromCapture(record: CaptureRecord): VenueBookSnapshot | null {
  return record.kind === 'book' ? record.snapshot : null;
}

export function midFromCapture(record: CaptureRecord): Amount | null {
  return midFromSnapshot(bookFromCapture(record));
}

function holeReasonFromUnavailable(reason: VenueUnavailableReason): CaptureHoleReason {
  return reason;
}

export interface CaptureLakeClock {
  now(): Date;
}

const SYSTEM_CLOCK: CaptureLakeClock = {
  now: () => new Date(),
};

export class CaptureLake {
  private readonly log: CaptureRecord[] = [];

  constructor(private readonly clock: CaptureLakeClock = SYSTEM_CLOCK) {}

  records(): readonly CaptureRecord[] {
    return this.log;
  }

  holes(): readonly CaptureHoleRecord[] {
    return this.log.filter(isCaptureHole);
  }

  recordBook(snapshot: VenueBookSnapshot): CaptureBookRecord {
    const record: CaptureBookRecord = {
      kind: 'book',
      venueId: snapshot.venueId,
      symbol: snapshot.symbol,
      capturedAt: this.clock.now(),
      snapshot,
    };
    this.log.push(record);
    return record;
  }

  recordHole(venueId: string, symbol: string, reason: CaptureHoleReason, detail: string): CaptureHoleRecord {
    const record: CaptureHoleRecord = {
      kind: 'hole',
      venueId,
      symbol,
      capturedAt: this.clock.now(),
      reason,
      detail,
    };
    this.log.push(record);
    return record;
  }

  async captureBook(
    adapter: Pick<MarketDataAdapter, 'venue' | 'snapshotBook'> | null,
    venueId: string,
    symbol: string,
    limit?: number,
  ): Promise<CaptureRecord> {
    const id = venueId.trim();
    const sym = symbol.trim();
    if (!adapter) {
      return this.recordHole(id, sym, 'not_connected', `${id}: no MarketDataAdapter — absent in capture, not an empty book`);
    }
    if (adapter.venue.id !== id) {
      return this.recordHole(
        id,
        sym,
        'not_connected',
        `${id}: adapter venue is ${adapter.venue.id} — refusing to stamp the wrong id onto a book`,
      );
    }
    try {
      const snapshot = await adapter.snapshotBook(sym, limit);
      return this.recordBook(snapshot);
    } catch (error) {
      if (error instanceof VenueUnavailableError) {
        return this.recordHole(id, sym, holeReasonFromUnavailable(error.reason), error.message);
      }
      const detail = error instanceof Error ? error.message : 'unknown capture failure';
      return this.recordHole(id, sym, 'capture_failed', detail);
    }
  }
}
