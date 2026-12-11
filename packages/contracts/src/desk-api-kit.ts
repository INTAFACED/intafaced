/**
 * The desk contract's parts: what every generated route and frame is built from.
 *
 * The desk's screens were designed against a recorded set of REST routes and two WebSocket surfaces. Their contract,
 * in our names and our shape, is generated into `desk-api-routes.generated.ts` and `desk-api-streams.generated.ts`.
 * It holds only what our back end can answer: every field is `sourced(schema, ref)`, filled by our venue read or our
 * service (`ref` names which). A route with no source at all is listed with its reason and no response (`notOffered`);
 * fields with no source are not in the contract.
 */
import { z } from 'zod';
import { signedAmountSchema } from './wire-amount.js';

/** Why a route, frame or field has no source in our back end. */
export const DESK_ABSENT_REASONS = [
  /** Held by sign-in or identity verification, never served to the desk (a session token, a home address). */
  'auth',
  /** The design's market-data vendor plumbing; our feed is the venue's own. */
  'live-feed',
  /** Stocks and stock options only: sessions, extended hours, borrow, earnings, company facts. */
  'equities-only',
  /** Exchange-listed dated futures; our perpetuals have no expiry. */
  'listed-futures',
  /** A stock brokerage account's cash, margin and day-trade rules. */
  'brokerage-account',
  /** Third-party analytics and logging. */
  'telemetry',
  /** The design's own feature switches, experiments and deploy signals. */
  'vendor-internal',
  /** Social trading, which we do not offer. */
  'social',
  /** Something we could offer but our back end does not carry today. */
  'not-offered',
  /** The recording holds no body to type. */
  'unrecorded',
] as const;
export type DeskAbsentReason = (typeof DESK_ABSENT_REASONS)[number];

/** A decimal as a string, signed (the design sends every price and amount this way). */
export const decimal = signedAmountSchema;
export const isoDateTime = z.string().datetime({ offset: true });
export const isoDate = z.string().date();

/** A field our venue read or service fills; `ref` names which. */
export const sourced = <T extends z.ZodType>(schema: T, ref: string): T => schema.meta({ source: ref });

/** Reads a field's source back from its schema. */
export function sourceOf(schema: z.ZodType): string | undefined {
  const source = schema.meta()?.['source'];
  return typeof source === 'string' ? source : undefined;
}

/** Every refusal a desk route can give, one shape for all. */
export const DESK_ERROR_CODES = [
  'invalid',
  'unauthorized',
  'forbidden',
  'notFound',
  'conflict',
  'rateLimited',
  /** The route's data has no source in our back end (its `source.kind` is `none`). */
  'notOffered',
  /** The venue or the service behind the route did not answer. */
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

/**
 * How a route maps to our back end: the same screen question answered by a call of ours (named), answered only by
 * paper or simulator figures, or with no source and the reason. Each route has exactly one.
 */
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
  /** The answer's shape; null for a route not offered (no source) or served with no recorded body. */
  readonly response: z.ZodType | null;
  readonly write?: true;
}
