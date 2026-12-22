/**
 * External: RFC 4180 CSV (CRLF line ends, cells with a comma, quote, line break or edge space wrapped in double quotes, inner quotes doubled).
 * Excel, Sheets and Numbers run a cell starting with = + - @ tab or CR as a formula, so such a cell gets a leading apostrophe.
 */

export interface KillAuditLike {
  readonly at: string;
  readonly module: string;
  readonly actor: string;
  readonly confirmOperatorId?: string | null;
  readonly reason: string;
  readonly previous: boolean;
  readonly next: boolean;
}
