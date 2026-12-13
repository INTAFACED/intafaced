import { z } from 'zod';
import { signedAmountSchema } from './wire-amount.js';

export const DESK_ABSENT_REASONS = [
  'auth',
  'live-feed',
  'equities-only',
  'listed-futures',
  'brokerage-account',
  'telemetry',
  'vendor-internal',
  'social',
  'not-offered',
  'unrecorded',
] as const;
export type DeskAbsentReason = (typeof DESK_ABSENT_REASONS)[number];

export const decimal = signedAmountSchema;
export const isoDateTime = z.string().datetime({ offset: true });
export const isoDate = z.string().date();

export const sourced = <T extends z.ZodType>(schema: T, ref: string): T => schema.meta({ source: ref });

export function sourceOf(schema: z.ZodType): string | undefined {
  const source = schema.meta()?.['source'];
  return typeof source === 'string' ? source : undefined;
}

export const DESK_ERROR_CODES = [
  'invalid',
  'unauthorized',
  'forbidden',
  'notFound',
  'conflict',
  'rateLimited',
  'notOffered',
  'venueUnavailable',
] as const;
export type DeskErrorCode = (typeof DESK_ERROR_CODES)[number];
export const DESK_ERROR_STATUS: Readonly<Record<DeskErrorCode, number>> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  notFound: 404,
  conflict: 409,
  rateLimited: 429,
  notOffered: 501,
  venueUnavailable: 502,
};
export const deskErrorSchema = z
  .object({
    error: z.object({ code: z.enum(DESK_ERROR_CODES), message: z.string(), reason: z.enum(DESK_ABSENT_REASONS).optional() }).strict(),
  })
  .strict();
export type DeskError = z.infer<typeof deskErrorSchema>;

export type DeskRouteSource =
  | { readonly kind: 'none'; readonly reason: DeskAbsentReason; readonly note: string }
  | { readonly kind: 'venue' | 'service'; readonly ref: string; readonly note?: string };

export type DeskMapping =
  | { readonly label: 'ours'; readonly call: string }
  | { readonly label: 'paper'; readonly call: string }
  | { readonly label: 'none'; readonly reason: DeskAbsentReason };

export interface DeskRoute {
  readonly id: string;
  readonly method: 'GET' | 'PATCH' | 'POST';
  readonly path: string;
  readonly params: readonly string[];
  readonly query: readonly string[];
  readonly statuses: readonly number[];
  readonly errors: readonly DeskErrorCode[];
  readonly source: DeskRouteSource;
  readonly mapping: DeskMapping;
  readonly response: z.ZodType | null;
  readonly write?: true;
}
