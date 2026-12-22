import type { Queryable } from '@intafaced/db';
import { DeskError } from '../desk/errors.js';

const ORDER_EVENT_KINDS = ['ack', 'reject', 'rest', 'amend', 'cancel', 'partial', 'fill', 'expire'] as const;
export type OrderEventKind = (typeof ORDER_EVENT_KINDS)[number];

const TRADE_ALGO_REPORTS_CURSOR_INVALID = 'trade.algo_reports_cursor_invalid' as const;

export interface OrderEventInput {
  readonly orderId: string;
  readonly parentId: string | null;
  readonly kind: OrderEventKind;
  readonly quantity: string | null;
  readonly price: string | null;
  readonly code: string;
}

export function parentIdFromClientOrder(clientOrderId: string | null | undefined): string | null {
  if (!clientOrderId || !clientOrderId.startsWith('algo:')) return null;
  const body = clientOrderId.slice('algo:'.length);
  const split = body.lastIndexOf(':');
  if (split <= 0) return null;
  const parentId = body.slice(0, split);
  const index = body.slice(split + 1);
  if (parentId.trim() === '' || !/^\d+$/.test(index)) return null;
  return parentId;
}

export async function truncateTradeExceptOrderEvents(sql: Sql): Promise<void> {
  const tables = await sql<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'trade' AND tablename <> 'order_events'
  `;
  if (tables.length === 0) return;
  const list = tables.map((table) => `"trade"."${table.tablename}"`).join(', ');
  await sql.unsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
}

export async function appendOrderEvent(sql: Queryable, event: OrderEventInput): Promise<void> {
  if (!ORDER_EVENT_KINDS.includes(event.kind)) return;
  if (event.code.trim() === '') return;
  await sql`
    INSERT INTO order_events (order_id, parent_id, kind, quantity, price, code)
    VALUES (
      ${event.orderId},
      ${event.parentId},
      ${event.kind},
      ${event.quantity},
      ${event.price},
      ${event.code}
    )
    ON CONFLICT (order_id, kind, code) DO NOTHING
  `;
}

function encodeCursor(at: string, id: string): string {
  return Buffer.from(`${at}\n${id}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { at: string; id: string } {
  let raw: string;
  try {
    raw = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch (cause) {
    throw new DeskError('algo reports cursor is invalid', TRADE_ALGO_REPORTS_CURSOR_INVALID, { cause });
  }
  const split = raw.indexOf('\n');
  if (split <= 0 || split === raw.length - 1) {
    throw new DeskError('algo reports cursor is invalid', TRADE_ALGO_REPORTS_CURSOR_INVALID);
  }
  const at = raw.slice(0, split);
  const id = raw.slice(split + 1);
  if (!Number.isFinite(Date.parse(at)) || !/^\d+$/.test(id)) {
    throw new DeskError('algo reports cursor is invalid', TRADE_ALGO_REPORTS_CURSOR_INVALID);
  }
  return { at, id };
}
