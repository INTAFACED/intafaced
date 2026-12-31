import { createHash, randomBytes } from 'node:crypto';
import { recoverMessageAddress } from 'viem';
import type { Context } from '../context.js';
import { Refusal } from '../errors.js';
import { sure, hexOf } from '@intafaced/feature-kit';

const CHALLENGE_MS = 5 * 60_000;
const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

export async function openChallenge(ctx: Context, address: string) {
  const account = address.toLowerCase();
  const origin = new URL(ctx.env.PUBLIC_ORIGIN);
  const nonce = randomBytes(16).toString('hex');
  const now = Date.now();
  const expiresAt = new Date(now + CHALLENGE_MS);
  const message = [
    `${origin.host} wants you to sign in with your Ethereum account:`,
    account,
    '',
    'Sign in to INTAFACED partner desks (TEST network). This moves no money and approves no fee.',
    '',
    `URI: ${origin.origin}`,
    'Version: 1',
    'Chain ID: 421614',
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(now).toISOString()}`,
    `Expiration Time: ${expiresAt.toISOString()}`,
  ].join('\n');
  await ctx.sql`DELETE FROM partner_desk.auth_challenges WHERE expires_at < now()`;
  await ctx.sql`INSERT INTO partner_desk.auth_challenges (nonce, address, message, expires_at) VALUES (${nonce}, ${account}, ${message}, ${expiresAt})`;
  return { nonce, message, expiresAt: expiresAt.toISOString() };
}

export async function openSession(ctx: Context, nonce: string, signature: string) {
  // The challenge is used up before the signature is looked at, so it can be tried once.
  const [challenge] = await ctx.sql<{ address: string; message: string }[]>`
    UPDATE partner_desk.auth_challenges SET used_at = now()
    WHERE nonce = ${nonce} AND used_at IS NULL AND expires_at > now() RETURNING address, message`;
  if (!challenge) throw new Refusal('session.challenge_unknown', 'This sign-in request is used, expired or unknown. Ask for a new one.');
  const signer = await recoverMessageAddress({ message: challenge.message, signature: hexOf(signature) }).catch(() => null);
  if (signer?.toLowerCase() !== challenge.address) throw new Refusal('session.signature_wrong', 'The signature is not from that wallet.');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ctx.env.SESSION_HOURS * 3_600_000);
  await ctx.sql`DELETE FROM partner_desk.sessions WHERE expires_at < now()`;
  await ctx.sql`INSERT INTO partner_desk.sessions (token_hash, address, expires_at) VALUES (${hashOf(token)}, ${challenge.address}, ${expiresAt})`;
  return { token, address: challenge.address, expiresAt: expiresAt.toISOString() };
}

/** Signing out ends the session here, not only in the browser. */
export async function endSession(ctx: Context, token: string | undefined): Promise<void> {
  await accountOf(ctx, token);
  await ctx.sql`DELETE FROM partner_desk.sessions WHERE token_hash = ${hashOf(sure(token))}`;
}

export async function accountOf(ctx: Context, token: string | undefined): Promise<string> {
  if (/^[A-Za-z0-9_-]{43}$/.test(token ?? '')) {
    const [row] = await ctx.sql<{ address: string }[]>`
      SELECT address FROM partner_desk.sessions WHERE token_hash = ${hashOf(sure(token))} AND expires_at > now()`;
    if (row) return row.address;
  }
  throw new Refusal('session.required', 'Sign in with your wallet first.');
}
