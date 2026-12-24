import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** What the front behind the outer login says about one visitor, for this long. */
export const OUTER_LOGIN_TICKET_SECONDS = 60;

const claimsSchema = z.object({ email: z.string().trim().toLowerCase().email().max(320), exp: z.number().int() }).strict();

const sealOf = (key: string, body: string) => createHmac('sha256', key).update(`outer-login:${body}`).digest();

/**
 * The address that passed the outer login, or null. Only the front holds the key: it checks the login's own signature,
 * audience and end first, and a ticket is never shown to the browser. So nothing a visitor sends can name another person.
 */
export function outerLoginAddress(key: string, ticket: string | undefined, now: Date): string | null {
  const [body, seal, more] = (ticket ?? '').split('.');
  if (!body || !seal || more !== undefined) return null;
  const given = Buffer.from(seal, 'base64url');
  const made = sealOf(key, body);
  if (given.length !== made.length || !timingSafeEqual(given, made)) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const read = claimsSchema.safeParse(claims);
  if (!read.success) return null;
  const left = read.data.exp * 1000 - now.getTime();
  return left > 0 && left <= OUTER_LOGIN_TICKET_SECONDS * 1000 ? read.data.email : null;
}
