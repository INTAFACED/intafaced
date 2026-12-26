const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_BYTES = 72;

export type PasswordIssue = 'tooShort' | 'tooLong' | 'repeated' | 'mismatch';

export function passwordIssue(password: string, confirm: string): PasswordIssue | null {
  if (password.length < MIN_PASSWORD_LENGTH) return 'tooShort';
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) return 'tooLong';
  if (/^(.)\1+$/.test(password)) return 'repeated';
  if (password !== confirm) return 'mismatch';
  return null;
}
