export const SCORES = ['1', '2', '3', '4', '5'] as const;
type ScoreKey = (typeof SCORES)[number];

export interface SupportRatingSummary {
  readonly from: string;
  readonly to: string;
  readonly solved: number;
  readonly responses: number;
  readonly perScore: Readonly<Record<ScoreKey, number>>;
  readonly ratedShareBasisPoints: number | null;
}

export const WINDOW_DAYS = [7, 30, 90] as const;
export type WindowDays = (typeof WINDOW_DAYS)[number];
const DAY_MS = 86_400_000;

export function ratingWindow(days: WindowDays, now: Date): { readonly from: string; readonly to: string } {
  return { from: new Date(now.getTime() - days * DAY_MS).toISOString(), to: now.toISOString() };
}

export function formatShare(basisPoints: number | null): string {
  if (basisPoints === null) return '—';
  return `${Math.floor(basisPoints / 10) / 10}%`;
}

export function averageScore(summary: SupportRatingSummary): string | null {
  if (summary.responses === 0) return null;
  let sum = 0;
  for (const key of SCORES) sum += Number(key) * summary.perScore[key];
  return (Math.floor((sum * 10) / summary.responses) / 10).toFixed(1);
}
