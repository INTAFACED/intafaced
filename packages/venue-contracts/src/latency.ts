export type LatencyMeasurement = 'rest-round-trip' | 'ws-round-trip';

export type LatencyGrade = 'A' | 'B' | 'C' | 'D' | 'F';

export type ObservationOutcome = 'ok' | 'reject' | 'error';

export interface LatencyObservation {
  readonly roundTripMs: number;
  readonly outcome: ObservationOutcome;
  readonly at: Date;
}

export interface VenueLatencyGrade {
  readonly venueId: string;
  readonly measurement: LatencyMeasurement;
  readonly grade: LatencyGrade | null;
  readonly samples: number;
  readonly p50Ms: number | null;
  readonly p95Ms: number | null;
  readonly rejectRateBps: number | null;
  readonly errorRateBps: number | null;
  readonly staleMs: number | null;
  readonly provisional: boolean;
  readonly reasons: readonly string[];
}

export type GradedVenueLatency = VenueLatencyGrade & {
  readonly grade: LatencyGrade;
  readonly rejectRateBps: number;
  readonly errorRateBps: number;
};

export type RestLatencyGrade = VenueLatencyGrade & { readonly measurement: 'rest-round-trip' };

export type WsLatencyGrade = VenueLatencyGrade & { readonly measurement: 'ws-round-trip' };

export function isGraded(grade: VenueLatencyGrade): grade is GradedVenueLatency {
  return grade.grade !== null;
}

export function isRestGrade(grade: VenueLatencyGrade): grade is RestLatencyGrade {
  return grade.measurement === 'rest-round-trip';
}

export function isWsGrade(grade: VenueLatencyGrade): grade is WsLatencyGrade {
  return grade.measurement === 'ws-round-trip';
}
