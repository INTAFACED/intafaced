export const STATEMENT_REPORTS = ['statement', 'ledger', 'trades', 'balances'] as const;
export type StatementReport = (typeof STATEMENT_REPORTS)[number];

export function utcDay(at: Date): string {
  return at.toISOString().slice(0, 10);
}

export function last30Days(now: Date): { from: string; to: string } {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  return { from: utcDay(start), to: utcDay(now) };
}

export function dayRange(from: string, to: string): { from: string; to: string } | null {
  const start = dayStart(from);
  const end = dayStart(to);
  if (start === null || end === null || end < start) return null;
  return { from: new Date(start).toISOString(), to: new Date(end + 86_400_000 - 1).toISOString() };
}

function dayStart(day: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return null;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return utcDay(new Date(at)) === day ? at : null;
}

export function dayIsOver(day: string, now: Date): boolean {
  const range = dayRange(day, day);
  return range !== null && Date.parse(range.to) < now.getTime();
}

export function endedBy(to: string, now: Date): string {
  return Date.parse(to) > now.getTime() ? now.toISOString() : to;
}
