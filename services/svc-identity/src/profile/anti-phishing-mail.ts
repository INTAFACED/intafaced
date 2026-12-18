import type { Sql } from 'postgres';
import type { MailPurpose, PasswordResetMail } from '../auth/password-reset.js';
import { openStoredCode } from './anti-phishing.js';

const ANTI_PHISHING_MAIL_PURPOSES: ReadonlySet<MailPurpose> = new Set<MailPurpose>([
  'password-reset',
  'email-change-notice',
  'handle-recovery',
  'signup-existing',
  'login-code',
  'new-device-code',
  'withdraw-address-approval',
  'support-chat-email',
  'password-changed',
  'mfa-reset-code',
  'mfa-reset-started',
  'mfa-reset-cancelled',
  'mfa-reset-completed',
  'factor-changed',
  'support-recovery',
  'support-recovery-used',
  'self-freeze-lift-asked',
  'appeal-decided',
]);

async function antiPhishingCodeFor(
  sql: Sql,
  key: Buffer | null,
  account: { readonly userId?: string; readonly email: string },
): Promise<string | null> {
  if (!key) return null;
  const rows = account.userId
    ? await sql<Array<{ ciphertext: Buffer; nonce: Buffer }>>`
        SELECT ciphertext, nonce FROM anti_phishing_codes WHERE user_id = ${account.userId}
      `
    : await sql<Array<{ ciphertext: Buffer; nonce: Buffer }>>`
        SELECT c.ciphertext, c.nonce FROM anti_phishing_codes c JOIN users u ON u.id = c.user_id
         WHERE u.email = ${account.email} AND u.email_verified_at IS NOT NULL
      `;
  const row = rows[0];
  return row ? openStoredCode(key, row) : null;
}

export function withAntiPhishingCode(mail: PasswordResetMail, sql: Sql, key: Buffer | null): PasswordResetMail {
  return {
    async send(message) {
      const purpose = message.purpose ?? 'password-reset';
      if (!ANTI_PHISHING_MAIL_PURPOSES.has(purpose)) return mail.send(message);
      const antiPhishingCode = await antiPhishingCodeFor(sql, key, message).catch(() => null);
      return mail.send(antiPhishingCode ? { ...message, antiPhishingCode } : message);
    },
  };
}
