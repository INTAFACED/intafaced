const EMAIL_INVITE_PREFIX = 'email:';

export const INVITE_EMAIL_SEPARATOR = '\u001e';

const EMAIL_SHAPE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

export function normaliseTeamInviteEmail(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 3 || trimmed.length > 254) return null;
  if (/[^\u0000-\u007f]/.test(trimmed)) return null;
  if (/\s/.test(trimmed)) return null;
  const email = trimmed.toLowerCase();
  if (!EMAIL_SHAPE.test(email)) return null;
  return email;
}

export function plainTeamLabel(label: string | null | undefined): string | null {
  if (label == null) return null;
  const clean = label.split(INVITE_EMAIL_SEPARATOR).join('').trim();
  return clean.length > 0 ? clean : null;
}

export function stashInviteEmail(label: string | null, token: string): string {
  return `${label ?? ''}${INVITE_EMAIL_SEPARATOR}${token}`;
}

export function readStashedInviteEmail(label: string | null): { token: string; label: string | null } | null {
  if (!label) return null;
  const at = label.indexOf(INVITE_EMAIL_SEPARATOR);
  if (at < 0) return null;
  const token = label.slice(at + INVITE_EMAIL_SEPARATOR.length);
  if (!token.startsWith(EMAIL_INVITE_PREFIX) || token.includes(INVITE_EMAIL_SEPARATOR)) return null;
  const visible = label.slice(0, at);
  return { token, label: visible.length > 0 ? visible : null };
}

export function teamEventMemberUserId(userId: string, label: string | null, status: string): string {
  if (status === 'active') return userId;
  return readStashedInviteEmail(label)?.token ?? userId;
}

export function emailInviteToken(email: string): string {
  return `${EMAIL_INVITE_PREFIX}${email}`;
}

export function isReservedTeamUserId(userId: string): boolean {
  return userId.trim().toLowerCase().startsWith(EMAIL_INVITE_PREFIX);
}

export interface TeamEmailInviteLimit {
  readonly maxPerWindow: number;
  readonly windowMs: number;
  readonly ttlMs: number;
}

const POSITIVE_INT = /^[1-9][0-9]*$/;

export function loadTeamEmailInviteLimit(env: Record<string, string | undefined>): TeamEmailInviteLimit | undefined {
  const maxRaw = env.PAY_TEAM_EMAIL_INVITE_MAX?.trim() ?? '';
  const windowRaw = env.PAY_TEAM_EMAIL_INVITE_WINDOW_MS?.trim() ?? '';
  const ttlRaw = env.PAY_TEAM_EMAIL_INVITE_TTL_MS?.trim() ?? '';
  if (!POSITIVE_INT.test(maxRaw) || !POSITIVE_INT.test(windowRaw) || !POSITIVE_INT.test(ttlRaw)) return undefined;
  const maxPerWindow = Number(maxRaw);
  const windowMs = Number(windowRaw);
  const ttlMs = Number(ttlRaw);
  if (!Number.isSafeInteger(maxPerWindow) || !Number.isSafeInteger(windowMs) || !Number.isSafeInteger(ttlMs)) return undefined;
  return { maxPerWindow, windowMs, ttlMs };
}

export function publishedTeamEmailInviteTtlMs(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isSafeInteger(value) || value < 1) return undefined;
  return value;
}
