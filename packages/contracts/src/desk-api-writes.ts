import { z } from 'zod';
import { DESK_WRITE_IDS, deskSettingsResponse, deskUpdateWidgetSettingsResponse } from './desk-api-routes.generated.js';
import { isoDateTime, type DeskAbsentReason, type DeskErrorCode } from './desk-api-kit.js';

export interface DeskWriteDesign {
  readonly id: (typeof DESK_WRITE_IDS)[number];
  readonly method: 'PATCH' | 'POST';
  readonly path: string;
  readonly request: z.ZodType;
  readonly response: z.ZodType | null;
  readonly status: 200 | 204;
  readonly errors: readonly DeskErrorCode[];
  readonly idempotency: string;
  readonly backend:
    | { readonly kind: 'service'; readonly ref: string; readonly does: string }
    | { readonly kind: 'none'; readonly reason: DeskAbsentReason; readonly does: string };
}

const batch = <T extends z.ZodType>(event: T) => z.object({ batchId: z.string().uuid(), events: z.array(event).max(100) }).strict();

export const deskLogEventsRequest = batch(
  z.object({ level: z.enum(['debug', 'info', 'warn', 'error']), message: z.string().max(500), at: isoDateTime }).strict(),
);
export const deskUiEventsRequest = batch(
  z.object({ name: z.string().max(100), at: isoDateTime, screen: z.string().max(100).optional() }).strict(),
);
export const deskTracesRequest = batch(
  z.object({ name: z.string().max(100), startedAt: isoDateTime, durationMs: z.number().nonnegative() }).strict(),
);

export const deskUpdateSettingsRequest = deskSettingsResponse.partial();
export const deskUpdateWidgetSettingsRequest = deskUpdateWidgetSettingsResponse;

const telemetryNone = (what: string) =>
  ({
    kind: 'none',
    reason: 'telemetry',
    does: `Accepted and kept nowhere: our back end takes no ${what} from the desk, so the call succeeds without sending anything to a third party.`,
  }) as const;

export const DESK_WRITES = [
  {
    id: 'telemetry.logEvents',
    method: 'POST',
    path: '/desk/v1/telemetry/log-events',
    request: deskLogEventsRequest,
    response: null,
    status: 204,
    errors: ['invalid', 'rateLimited'],
    idempotency: 'batchId: a repeat is answered 204 and dropped.',
    backend: telemetryNone('client logs'),
  },
  {
    id: 'telemetry.uiEvents',
    method: 'POST',
    path: '/desk/v1/telemetry/ui-events',
    request: deskUiEventsRequest,
    response: null,
    status: 204,
    errors: ['invalid', 'rateLimited'],
    idempotency: 'batchId: a repeat is answered 204 and dropped.',
    backend: telemetryNone('interaction events'),
  },
  {
    id: 'desk.updateSettings',
    method: 'PATCH',
    path: '/desk/v1/desk/settings',
    request: deskUpdateSettingsRequest,
    response: deskSettingsResponse,
    status: 200,
    errors: ['invalid', 'unauthorized', 'rateLimited', 'venueUnavailable'],
    idempotency: 'By value: the same body twice leaves the same document; the last write wins.',
    backend: {
      kind: 'service',
      ref: 'svc-identity:preferences trade.desk.settings',
      does: "Merges the fields into the account's desk settings and answers the whole document as GET desk.settings reads it.",
    },
  },
  {
    id: 'desk.updateWidgetSettings',
    method: 'PATCH',
    path: '/desk/v1/desk/widget-settings',
    request: deskUpdateWidgetSettingsRequest,
    response: deskUpdateWidgetSettingsResponse,
    status: 200,
    errors: ['invalid', 'unauthorized', 'notFound', 'rateLimited', 'venueUnavailable'],
    idempotency: 'By value, per widget id: the same body twice leaves the same settings; the last write wins.',
    backend: {
      kind: 'service',
      ref: 'svc-identity:preferences trade.desk.settings',
      does: "Stores one chart widget's look and interval under its widget id (notFound when the layout has no such widget).",
    },
  },
  {
    id: 'telemetry.traces',
    method: 'POST',
    path: '/desk/v1/telemetry/traces',
    request: deskTracesRequest,
    response: null,
    status: 204,
    errors: ['invalid', 'rateLimited'],
    idempotency: 'batchId: a repeat is answered 204 and dropped.',
    backend: telemetryNone('browser traces (our services trace themselves)'),
  },
] as const satisfies readonly DeskWriteDesign[];
