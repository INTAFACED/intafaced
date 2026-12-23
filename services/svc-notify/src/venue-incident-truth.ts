import { z } from 'zod';
import { venueIncidentOutput } from '@intafaced/contracts/notify-call-schemas';

export type VenueIncidentTruth = z.infer<typeof venueIncidentOutput>;

export const UNWIRED_VENUE_INCIDENT: VenueIncidentTruth = {
  allFine: false,
  code: null,
  incidentSilence: false,
  allClear: false,
};

/** This service reads no halt state of its own, so it never says that all is fine. */
export function presentVenueIncident(flags: { readonly incidentSilence: boolean; readonly allClear: boolean }): VenueIncidentTruth {
  const code = flags.allClear ? 'notify.incident_all_clear_refused' : flags.incidentSilence ? 'notify.incident_silence' : null;
  return { allFine: false, code, incidentSilence: flags.incidentSilence, allClear: flags.allClear };
}

export type VenueIncidentLoader = () => Promise<VenueIncidentTruth> | VenueIncidentTruth;

export async function resolveVenueIncident(loader: VenueIncidentLoader | undefined): Promise<VenueIncidentTruth> {
  if (!loader) return UNWIRED_VENUE_INCIDENT;
  return loader();
}
