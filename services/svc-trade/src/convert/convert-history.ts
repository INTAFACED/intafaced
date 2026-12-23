const TRADE_CONVERT_LIST_WINDOW_UNSET = 'trade.convert_list_window_unset' as const;
const TRADE_CONVERT_LIST_WINDOW_TOO_WIDE = 'trade.convert_list_window_too_wide' as const;
const TRADE_CONVERT_LIST_LIMIT_UNSET = 'trade.convert_list_limit_unset' as const;
const TRADE_CONVERT_LIST_CURSOR_INVALID = 'trade.convert_list_cursor_invalid' as const;
const TRADE_CONVERT_STATUS_CLIENT_ID_UNSET = 'trade.convert_status_client_id_unset' as const;
const TRADE_CONVERT_STATUS_UNREADABLE = 'trade.convert_status_unreadable' as const;
const TRADE_CONVERT_CLIENT_ID_CONFLICT = 'trade.convert_client_id_conflict' as const;

export type ConvertHistoryCode =
  | typeof TRADE_CONVERT_LIST_WINDOW_UNSET
  | typeof TRADE_CONVERT_LIST_WINDOW_TOO_WIDE
  | typeof TRADE_CONVERT_LIST_LIMIT_UNSET
  | typeof TRADE_CONVERT_LIST_CURSOR_INVALID
  | typeof TRADE_CONVERT_STATUS_CLIENT_ID_UNSET
  | typeof TRADE_CONVERT_STATUS_UNREADABLE
  | typeof TRADE_CONVERT_CLIENT_ID_CONFLICT;

export type ConvertPublicLifecycle = 'quoted' | 'accepted' | 'settled' | 'refused' | 'expired' | 'unknown';

export interface ConvertHistoryRow {
  readonly quoteId: string;
  readonly inAsset: string;
  readonly outAsset: string;
  readonly inAmount: string;
  readonly outAmount: string;
  readonly lifecycle: ConvertPublicLifecycle;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly settledAt: string | null;
}

export interface ConvertListPage {
  rows: ConvertHistoryRow[];
  nextCursor: string | null;
}

export function csvCell(value: string): string {
  const dangerous = value.length > 0 && '=+-@'.includes(value[0]!);
  const body = dangerous ? `'${value}` : value;
  if (dangerous || /[",\n\r]/.test(body)) return `"${body.replace(/"/g, '""')}"`;
  return body;
}
