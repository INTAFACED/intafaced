import { createHash, timingSafeEqual } from 'node:crypto';

const stable = (value: unknown): string =>
  JSON.stringify(value, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as object).sort(([a], [b]) => a.localeCompare(b, 'en')))
      : v,
  );

export function founderChangeHash(target: unknown, expectedVersion: string): string {
  return `sha256:${createHash('sha256').update(stable({ target, expectedVersion })).digest('hex')}`;
}

export function changeHashesEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
