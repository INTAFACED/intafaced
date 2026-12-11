export type CaptureRoutingRecord =
  | {
      readonly kind: 'book';
      readonly venueId: string;
      readonly symbol: string;
    }
  | {
      readonly kind: 'hole';
      readonly venueId: string;
      readonly symbol: string;
      readonly reason: string;
      readonly detail?: string;
    };

export function isCaptureRoutingHole(record: CaptureRoutingRecord): record is Extract<CaptureRoutingRecord, { kind: 'hole' }> {
  return record.kind === 'hole';
}

export function routingWeightFromCapture(record: CaptureRoutingRecord): 0 | 1 {
  return record.kind === 'book' ? 1 : 0;
}
