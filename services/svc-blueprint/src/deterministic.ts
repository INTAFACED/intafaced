import { createHash } from 'node:crypto';

export function digest(...parts: readonly string[]): Buffer {
  const hash = createHash('sha256');
  for (const part of parts) {
    hash.update(String(part.length));
    hash.update('\0');
    hash.update(part);
    hash.update('\0');
  }
  return hash.digest();
}

export function windowAt(seed: Buffer, slot: number): number {
  const windows = Math.floor(seed.length / 4);
  const offset = (((slot % windows) + windows) % windows) * 4;
  return seed.readUInt32BE(offset);
}

export function pick<T>(items: readonly T[], seed: Buffer, slot: number): T {
  if (items.length === 0) throw new Error('pick() needs a non-empty list');
  const chosen = items[windowAt(seed, slot) % items.length];
  return chosen as T;
}

export function deterministicUuid(namespace: string, name: string): string {
  const bytes = Buffer.from(digest(namespace, name).subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
