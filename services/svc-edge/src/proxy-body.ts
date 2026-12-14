/**
 * External: Pay rail webhooks verify HMAC over the raw body; `JSON.stringify` of a parsed body changes key order and whitespace.
 */
export function upstreamBody(method: string, raw: unknown): Buffer | string | undefined {
  if (method === 'GET' || method === 'HEAD') return undefined;
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string') return raw;
  if (typeof Buffer !== 'undefined' && Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  return JSON.stringify(raw);
}
