import { z } from 'zod';

export const MARKET_MAINTENANCE_PROCEDURE = 'notify.marketMaintenance' as const;

export const MARKET_COMPONENT_PATTERN = /^market-[a-z0-9]{1,15}-[a-z0-9]{1,15}$/;

export function marketComponentId(symbol: string): string | null {
  const parts = symbol.includes('/') ? symbol.split('/') : symbol.split('-');
  if (parts.length !== 2) return null;
  const [base, quote] = parts;
  if (!base || !quote) return null;
  const id = `market-${base.toLowerCase()}-${quote.toLowerCase()}`;
  return MARKET_COMPONENT_PATTERN.test(id) ? id : null;
}

export const marketMaintenanceWindowSchema = z.object({
  id: z.string().guid(),
  title: z.string(),
  markets: z.array(z.string().regex(MARKET_COMPONENT_PATTERN)).min(1),
  startsAt: z.string().datetime({ offset: true }).nullable(),
  endsAt: z.string().datetime({ offset: true }).nullable(),
});
export type MarketMaintenanceWindow = z.infer<typeof marketMaintenanceWindowSchema>;

export const marketMaintenanceReadSchema = z.object({ windows: z.array(marketMaintenanceWindowSchema) });
export type MarketMaintenanceRead = z.infer<typeof marketMaintenanceReadSchema>;

export type UpcomingMaintenance =
  | { readonly status: 'none' }
  | { readonly status: 'unavailable' }
  | {
      readonly status: 'scheduled' | 'in_progress';
      readonly noticeId: string;
      readonly title: string;
      readonly startsAt: string | null;
      readonly endsAt: string | null;
    };

export function upcomingMaintenanceFor(symbol: string, read: MarketMaintenanceRead | null, now: Date): UpcomingMaintenance {
  if (read === null) return { status: 'unavailable' };
  const component = marketComponentId(symbol);
  if (component === null) return { status: 'none' };
  const at = now.getTime();
  const windows = read.windows
    .filter((w) => w.markets.includes(component))
    .filter((w) => w.endsAt === null || Date.parse(w.endsAt) > at)
    .sort((a, b) => (a.startsAt === null ? 0 : Date.parse(a.startsAt)) - (b.startsAt === null ? 0 : Date.parse(b.startsAt)));
  const next = windows[0];
  if (!next) return { status: 'none' };
  const started = next.startsAt === null || Date.parse(next.startsAt) <= at;
  return {
    status: started ? 'in_progress' : 'scheduled',
    noticeId: next.id,
    title: next.title,
    startsAt: next.startsAt,
    endsAt: next.endsAt,
  };
}
