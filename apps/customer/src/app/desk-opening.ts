import { z } from 'zod';

const KEY = 'intafaced.trade.desk.opening.v1';
const MOST_CHARTS = 16;
const symbolSchema = z.string().min(1).max(40);
const openingSchema = z.object({
  symbol: symbolSchema,
  charts: z
    .array(z.object({ symbol: symbolSchema, interval: z.string().min(1).max(4), limit: z.number().int().min(1).max(1_000) }))
    .max(MOST_CHARTS),
});
export type DeskOpening = z.infer<typeof openingSchema>;
export type OpeningChart = DeskOpening['charts'][number];

const keyOf = (userId: string | null) => `${KEY}:${userId ?? 'guest'}`;

export function openingText({ symbol, charts }: DeskOpening): string {
  const asked = new Map(charts.map((chart) => [`${chart.symbol} ${chart.interval} ${chart.limit}`, chart]));
  return JSON.stringify({ symbol, charts: [...asked.values()].slice(0, MOST_CHARTS) } satisfies DeskOpening);
}

export function keepOpening(userId: string | null, text: string): void {
  try {
    localStorage.setItem(keyOf(userId), text);
  } catch {
    return;
  }
}

export function keptOpening(userId: string | null): DeskOpening | null {
  try {
    const read = openingSchema.safeParse(JSON.parse(localStorage.getItem(keyOf(userId)) ?? 'null'));
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}
