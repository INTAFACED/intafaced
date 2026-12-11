import type { OnboardingUser } from '@intafaced/auth';
import type { Sql } from 'postgres';
import { isEmailConfirmed } from './email-confirmation.js';

function emailVerifiedForOnboarding(row: { readonly email_verified_at?: Date | string | null }): boolean {
  return isEmailConfirmed(row);
}

function secondFactorEnrolled(row: { totp_secret: string | null; webauthn_creds: unknown }): boolean {
  if (row.totp_secret) return true;
  return Array.isArray(row.webauthn_creds) && row.webauthn_creds.length > 0;
}

export type OnboardingStoredRow = {
  status: string;
  email: string;
  email_verified_at: Date | string | null;
  totp_secret: string | null;
  webauthn_creds: unknown;
};

function onboardingUserFromRow(row: {
  status: string;
  email: string;
  email_verified_at?: Date | string | null;
  totp_secret: string | null;
  webauthn_creds: unknown;
}): OnboardingUser {
  return {
    accountStatus: row.status,
    emailVerified: emailVerifiedForOnboarding(row),
    secondFactorEnrolled: secondFactorEnrolled(row),
  };
}

export async function selectOnboardingUser(sql: Sql, userId: string): Promise<OnboardingUser | null> {
  const rows = await sql<OnboardingStoredRow[]>`
    SELECT status, email::text AS email, email_verified_at, totp_secret, webauthn_creds
    FROM users WHERE id = ${userId} LIMIT 1
  `;
  const row = rows[0];
  return row ? onboardingUserFromRow(row) : null;
}
