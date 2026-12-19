import { createHash } from 'node:crypto';

export const BUST_ACTION_TYPE = 'trade.bust' as const;
export const TRADE_BUST_RECIPE_MISSING = 'trade_bust_recipe_missing' as const;

export function bustApprovalBody(input: { orderId: string; expectedVersion: string; reason: string }) {
  return { actionType: BUST_ACTION_TYPE, orderId: input.orderId, expectedVersion: input.expectedVersion, reason: input.reason };
}

export function bustAuditId(clientRequestId: string): string {
  const bytes = createHash('sha256').update(`orders.bust|${clientRequestId}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface SweepResult {
  readonly checked: number;
  readonly released: number;
  readonly releasedOrderIds: readonly string[];
  readonly firstSightedOrderIds: readonly string[];
  readonly waitingOrderIds: readonly string[];
  readonly failedClosedOrderIds: readonly string[];
  readonly terminalizedNoHoldOrderIds: readonly string[];
  readonly otherActionOrderIds: readonly string[];
  readonly unreadableOrderIds: readonly string[];
  readonly erroredAfterActingOrderIds: readonly string[];
  readonly limit: number;
  readonly minAgeSeconds: number;
  readonly ranAt: string;
}

export interface SweepLists {
  released: string[];
  firstSighted: string[];
  waiting: string[];
  keptUnprovenFills: string[];
  terminalizedNoHold: string[];
  otherActions: string[];
  unreadable: string[];
  erroredAfterActing: string[];
}

export function sweepLog(event: string, fields: Record<string, unknown> & { error?: unknown }): void {
  const { error, ...rest } = fields;
  const message = error instanceof Error ? error.message : error === undefined ? undefined : String(error);
  console.error(
    JSON.stringify({ service: 'svc-trade', event: `reconcile_sweep.${event}`, ...rest, ...(message ? { error: message } : {}) }),
  );
}

export function parseSweepLimit(raw: string | undefined): number | null {
  const text = raw?.trim() ?? '';
  if (!/^[1-9]\d{0,4}$/.test(text)) return null;
  const limit = Number(text);
  return limit <= 10_000 ? limit : null;
}

export function parseSweepMinAgeSeconds(raw: string | undefined): number | null {
  const text = raw?.trim() ?? '';
  if (!/^[1-9]\d{0,4}$/.test(text)) return null;
  const seconds = Number(text);
  return seconds <= 86_400 ? seconds : null;
}

export function parseSweepEnabled(raw: string | undefined): boolean {
  const text = raw?.trim().toLowerCase() ?? '';
  return text === '1' || text === 'true' || text === 'on' || text === 'yes';
}
