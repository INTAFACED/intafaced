import { z } from 'zod';
import type {
  NOTIFY_CHANNELS,
  NOTIFY_DELIVERIES,
  NOTIFY_MARK_READ,
  NOTIFY_REGISTER_TARGET,
  NOTIFY_TARGETS,
  NOTIFY_VERIFY_TARGET,
} from './notify-procedures.js';
import type { ProcedureOutput } from './procedure.js';

const date = z.string().datetime({ offset: true });
const dated = (value: string) => date.safeParse(value).success;
const datedOrNull = (value: string | null) => value === null || dated(value);
const unique = <T extends { channel: string }>(rows: readonly T[]) => new Set(rows.map((row) => row.channel)).size === rows.length;

export const accountNotifyOutOfAppSchema = z.enum(['email', 'push', 'sms']);

export const accountNotificationSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  titleKey: z.string(),
  bodyKey: z.string(),
  title: z.string(),
  body: z.string(),
  href: z.string().nullable(),
  severity: z.enum(['info', 'action', 'critical']),
  readAt: date.nullable(),
  createdAt: date,
});
export const accountInboxSchema = (limit: number) =>
  z.object({ items: z.array(accountNotificationSchema).max(limit), nextCursor: z.string().guid().nullable() });

export const accountNotifyPrefsSchema = z
  .array(z.object({ channel: accountNotifyOutOfAppSchema, muted: z.boolean() }))
  .max(3)
  .refine(unique, 'Duplicate notification preferences');
export const accountChannelsHold = (rows: ProcedureOutput<typeof NOTIFY_CHANNELS>): boolean => rows.length <= 4 && unique(rows);
export const accountTargetsHold = (rows: ProcedureOutput<typeof NOTIFY_TARGETS>): boolean =>
  rows.length <= 3 && unique(rows) && rows.every((row) => row.address.length > 0 && datedOrNull(row.verifiedAt));
export const accountDeliveriesHold = (rows: ProcedureOutput<typeof NOTIFY_DELIVERIES>): boolean =>
  rows.length <= 4 && unique(rows) && rows.every((row) => datedOrNull(row.attemptedAt) && datedOrNull(row.acceptedAt));
export const accountMarkedOneHolds = (reply: ProcedureOutput<typeof NOTIFY_MARK_READ>): boolean => reply.marked <= 1;

const refusalOrNull = (code: string | null) => code === null || !/^\d{6}$/.test(code);
export const accountRegisteredHolds = (reply: ProcedureOutput<typeof NOTIFY_REGISTER_TARGET>): boolean =>
  refusalOrNull(reply.code) && dated(reply.expiresAt);
export const accountVerifiedHolds = (reply: ProcedureOutput<typeof NOTIFY_VERIFY_TARGET>): boolean => refusalOrNull(reply.code);
