import type { VenueConnection } from './capture.js';

export const CAPTURE_KINDS = ['tick', 'book', 'fill', 'correction', 'bust'] as const;

export type CapturePolicySummary = ReturnType<typeof describeCapturePolicy>;

export function describeCapturePolicy() {
  return {
    captureKinds: CAPTURE_KINDS,
    unconnectedVenueIsAbsent: true as const,
    emptyBookIsMeasuredNotAbsent: true as const,
    holeNotSyntheticEmptyBook: true as const,
    tsdbWriteWhenOwnerWired: true as const,
    retentionOwnerEnvRequired: true as const,
    inventsQuietMarket: false as const,
    correctionIsNewCaptureRow: true as const,
    measuredFillNeverRewritten: true as const,
    unknownFillStaysAbsent: true as const,
    inventsFillOnUnknown: false as const,
  };
}

export function allowsMeasuredEmptyBook(connection: VenueConnection): boolean {
  return connection === 'connected';
}

export function wouldInventQuietMarket(connection: VenueConnection, snapshotPresent: boolean): boolean {
  return connection !== 'connected' && snapshotPresent;
}

export function wouldInventFill(connection: VenueConnection, fillPresent: boolean): boolean {
  return connection !== 'connected' && fillPresent;
}

export function allowsPersistenceClaim(claim: 'tsdb' | 'retention' | 'compose', env: NodeJS.ProcessEnv = process.env): boolean {
  if (claim === 'compose') return false;
  const tsdbUrl = env.CONNECT_DATA_LAKE_TSDB_URL?.trim() ?? '';
  const retentionDays = env.CONNECT_DATA_LAKE_RETENTION_DAYS?.trim() ?? '';
  if (claim === 'tsdb') return tsdbUrl.length > 0;
  return tsdbUrl.length > 0 && retentionDays.length > 0;
}
