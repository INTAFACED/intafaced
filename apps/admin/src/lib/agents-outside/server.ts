import 'server-only';
import { type FounderCallContext, founderRecordRead } from '@/lib/desk';
import { refusalOf } from '@/lib/agents-log';
import { handlesFor, type FleetAnswer } from '@/lib/agents-fleet';
import type { OutsideAction } from './model';
import {
  TRADE_ADMIN_AGENT_DESK_CONNECTIONS,
  TRADE_ADMIN_AGENT_DESK_AUDIT,
  TRADE_ADMIN_AGENT_DESK_CONNECTION,
  TRADE_ADMIN_AGENT_DESK_QUARANTINE,
} from '@intafaced/contracts/trade-admin-procedures';
import { IDENTITY_API_KEY_OPS_REVOKE } from '@intafaced/contracts/identity-api-key-ops-procedures';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const nullableString = (v: unknown): boolean => v === null || isString(v);
const isKnown = (v: unknown): boolean => isObject(v) && typeof v.known === 'boolean';

const isQuarantine = (v: unknown): boolean =>
  v === null || (isObject(v) && isString(v.operatorId) && isString(v.reason) && isString(v.at) && isString(v.requestId));

const isRow = (v: unknown): v is Json =>
  isObject(v) &&
  isString(v.keyId) &&
  isString(v.userId) &&
  isString(v.accountId) &&
  isString(v.connectedAt) &&
  nullableString(v.endedAt) &&
  nullableString(v.asset) &&
  nullableString(v.cap) &&
  nullableString(v.accountStatus) &&
  isKnown(v.balance) &&
  (v.keyState === 'live' || v.keyState === 'revoked' || v.keyState === 'missing' || v.keyState === 'unknown') &&
  isKnown(v.lastAction) &&
  isQuarantine(v.quarantine);

const parseConnections = (raw: unknown): Json | null =>
  isObject(raw) && Array.isArray(raw.rows) && raw.rows.every(isRow) && typeof raw.more === 'boolean' && Number.isInteger(raw.limit)
    ? raw
    : null;
const isAuditRow = (v: unknown): v is Json =>
  isObject(v) && isString(v.id) && isString(v.action) && isString(v.keyId) && isString(v.userId) && isQuarantine(v);
const parseAudit = (raw: unknown): Json | null =>
  isObject(raw) && Array.isArray(raw.rows) && raw.rows.every(isAuditRow) && Number.isInteger(raw.limit) ? raw : null;
const parseAny = (raw: unknown): Json | null => (isObject(raw) ? raw : null);
const parseOwner = (raw: unknown): { keyId: string; userId: string } | null =>
  isObject(raw) && isString(raw.keyId) && isString(raw.userId) ? { keyId: raw.keyId, userId: raw.userId } : null;

export async function runOutside(ctx: FounderCallContext, action: OutsideAction): Promise<FleetAnswer> {
  switch (action.action) {
    case 'connections': {
      const result = await founderRecordRead(ctx, TRADE_ADMIN_AGENT_DESK_CONNECTIONS, undefined, parseConnections);
      if (result.kind !== 'ok') return refusalOf(result);
      const rows = result.data.rows as Json[];
      const { handles, unread } = await handlesFor(ctx, [
        ...rows.map((r) => r.userId),
        ...rows.map((r) => (isObject(r.quarantine) ? r.quarantine.operatorId : null)),
      ]);
      return { kind: 'ok', data: { ...result.data, handles, handlesUnread: unread } };
    }
    case 'audit': {
      const result = await founderRecordRead(ctx, TRADE_ADMIN_AGENT_DESK_AUDIT, undefined, parseAudit);
      if (result.kind !== 'ok') return refusalOf(result);
      const rows = result.data.rows as Json[];
      const { handles, unread } = await handlesFor(ctx, [...rows.map((r) => r.operatorId), ...rows.map((r) => r.userId)]);
      return { kind: 'ok', data: { ...result.data, handles, handlesUnread: unread } };
    }
    case 'quarantine': {
      if (action.reason === null) return { kind: 'refused', code: 'agents.desk_reason_required', status: 400 };
      const owner = await founderRecordRead(ctx, TRADE_ADMIN_AGENT_DESK_CONNECTION, { keyId: action.keyId }, parseOwner);
      if (owner.kind !== 'ok') return refusalOf(owner);
      const revoked = await founderRecordRead(
        ctx,
        IDENTITY_API_KEY_OPS_REVOKE,
        { userId: owner.data.userId, keyId: action.keyId, reason: action.reason, clientRequestId: action.requestId },
        parseAny,
      );
      if (revoked.kind !== 'ok') return refusalOf(revoked);
      const result = await founderRecordRead(
        ctx,
        TRADE_ADMIN_AGENT_DESK_QUARANTINE,
        { keyId: action.keyId, reason: action.reason, requestId: action.requestId },
        parseAny,
      );
      return result.kind === 'ok' ? { kind: 'ok', data: { ...result.data, keyRevoked: revoked.data } } : refusalOf(result);
    }
  }
}
