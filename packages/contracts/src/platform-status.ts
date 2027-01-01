import { z } from 'zod';

/** Whether INTAFACED works right now, as svc-edge measured it. Anybody may ask, and nobody sets any of it by hand. */
export const PLATFORM_STATUS_PATH = '/api/edge/status';

export const PLATFORM_PARTS = ['account', 'trading', 'moves', 'alerts'] as const;
export type PlatformPart = (typeof PLATFORM_PARTS)[number];

/** `unknown`: it wasn't measured, or not lately. It is never told as working. */
export const PLATFORM_STATES = ['works', 'partly', 'down', 'unknown'] as const;
export type PlatformState = (typeof PLATFORM_STATES)[number];

export const PLATFORM_REASONS = [
  /** The service behind this part gives no answer, or can't read what it keeps. */
  'away',
  /** The exchange doesn't answer us. */
  'exchange_away',
  /** The exchange answers with a book that is old or empty. */
  'exchange_old',
  /** We stopped new orders ourselves. Closing and taking back go on. */
  'new_orders_stopped',
  /** The network on which money travels doesn't answer us. */
  'network_away',
  /** Alerts are looked at again and again. The last look was too long ago. */
  'late',
  /** There is no exchange here, or nothing can be sent: it was never switched on. */
  'not_connected',
] as const;
export type PlatformReason = (typeof PLATFORM_REASONS)[number];

const instant = z.iso.datetime();
export const platformPartSchema = z
  .object({
    part: z.enum(PLATFORM_PARTS),
    state: z.enum(PLATFORM_STATES),
    why: z.enum(PLATFORM_REASONS).nullable(),
    /** When this was last measured. Null: never yet. */
    checkedAt: instant.nullable(),
    /** When we saw it turn into this. Null: it was so when we began to look, and nobody knows since when. */
    since: instant.nullable(),
  })
  .strict()
  .refine(
    (one) => (one.state === 'works' || one.state === 'unknown') === (one.why === null),
    'a fault has its reason, and nothing else has one',
  );
export type PlatformPartStatus = z.infer<typeof platformPartSchema>;

export const platformStatusSchema = z
  .object({
    /** The clock of the server, so that a wrong one on a phone makes nothing look old or new. */
    asOf: instant,
    everyMs: z.number().int().positive(),
    parts: z.array(platformPartSchema).length(PLATFORM_PARTS.length),
  })
  .strict();
export type PlatformStatus = z.infer<typeof platformStatusSchema>;
