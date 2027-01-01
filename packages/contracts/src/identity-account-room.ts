import { z } from 'zod';
export const totpReplacedSchema = z.object({
  replaced: z.literal(true),
  recoveryCodeSpent: z.boolean(),
  recoveryCodes: z.array(z.string()).min(1),
  sessionsEnded: z.number().int().min(0),
});
export const totpConfirmedSchema = z.object({ ok: z.literal(true) });

export const securityInstantSchema = z
  .string()
  .datetime({ offset: true })
  .refine((value) => {
    const date = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(value);
    if (!date || !Number.isFinite(Date.parse(value))) return false;
    const calendar = new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3])));
    return (
      calendar.getUTCFullYear() === Number(date[1]) &&
      calendar.getUTCMonth() === Number(date[2]) - 1 &&
      calendar.getUTCDate() === Number(date[3])
    );
  });
export function credentialBytes(value: string): ArrayBuffer {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)).buffer;
}
export function credentialReference(value: ArrayBuffer): string {
  const bytes = new Uint8Array(value);
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}
export const credentialIdSchema = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) return false;
    try {
      return credentialReference(credentialBytes(value)) === value;
    } catch {
      return false;
    }
  });
export const passkeyRegisteredSchema = z.object({ credentialId: credentialIdSchema });
export const loggedOutEverywhereSchema = z.object({ revoked: z.number().int().safe().nonnegative() });

export const deviceListSchema = z.object({
  userId: z.string().guid(),
  sessions: z.array(
    z.object({
      id: z.string().guid(),
      familyId: z.string().guid(),
      createdAt: z.string(),
      lastUsedAt: z.string(),
      device: z.string().nullable(),
      userAgent: z.string().nullable(),
      country: z.string().nullable(),
      isCurrent: z.boolean(),
    }),
  ),
  nextCursor: z.string().nullable(),
});
