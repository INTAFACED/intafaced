export type OutsideAction =
  | { readonly action: 'connections' }
  | { readonly action: 'audit' }
  | { readonly action: 'quarantine'; readonly keyId: string; readonly reason: string | null; readonly requestId: string };

const REQUEST_ID = /^[A-Za-z0-9:_-]{8,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseOutsideAction(body: unknown): OutsideAction | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (b.action === 'connections') return { action: 'connections' };
  if (b.action === 'audit') return { action: 'audit' };
  if (b.action !== 'quarantine') return null;
  const keyId = typeof b.keyId === 'string' && UUID.test(b.keyId) ? b.keyId.toLowerCase() : null;
  const requestId = typeof b.requestId === 'string' && REQUEST_ID.test(b.requestId) ? b.requestId : null;
  if (!keyId || !requestId) return null;
  const trimmed = typeof b.reason === 'string' ? b.reason.trim() : '';
  const reason = trimmed.length >= 3 && trimmed.length <= 500 ? trimmed : null;
  return { action: 'quarantine', keyId, reason, requestId };
}
