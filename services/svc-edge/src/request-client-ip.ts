import { isIP } from 'node:net';

export function normalizeIp(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return isIP(trimmed) === 0 ? null : trimmed;
}
