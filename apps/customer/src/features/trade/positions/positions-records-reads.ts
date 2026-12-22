import { useRef } from 'react';
import { usePolled } from '../../protocol';
import type { AsOf, VenueAccountSummary } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { useVenueApi } from '../venue/VenueKit';
import { fundingBySymbol, shareOf, sumOfText } from './risk-math';

const FUNDING_WINDOW_MS = 7 * 24 * 3_600_000;

export type AccountFigures = {
  readonly equity: string | null;
  readonly free: string | null;
  readonly used: string | null;
  readonly maintenance: string | null;
  readonly ratio: string | null;
  /** External: Each venue's own funding by market: the same contract on two venues is two positions. */
  readonly funding: ReadonlyMap<string, ReadonlyMap<string, string>> | null;
};

/** External: The venue accounts' own summaries and the last week's funding, for every venue that answers. A sum over venues stays unknown when one didn't answer or they keep their accounts in different coins. */
export function useAccountFigures(owner: string, venueIds: readonly string[]): AccountFigures {
  const venue = useVenueApi();
  const ids = venueIds.join(',');
  const since = useRef(new Date(Date.now() - FUNDING_WINDOW_MS).toISOString()).current;
  const summaries = usePolled<(AsOf<VenueAccountSummary> | null)[]>(
    async (signal) => ({
      ok: true,
      data: await Promise.all(
        venueIds.map(async (id) => {
          const r = await venue.accountSummary(owner, signal, id);
          return r.ok ? r.data : null;
        }),
      ),
    }),
    `records-summary:${owner}:${ids}`,
    VENUE_POLL_MS,
  );
  const funding = usePolled<Map<string, Map<string, string>> | null>(
    async (signal) => {
      const all = new Map<string, Map<string, string>>();
      for (const id of venueIds) {
        const r = await venue.fundingPayments(owner, since, signal, id);
        if (!r.ok) return { ok: true, data: null };
        all.set(id, fundingBySymbol(r.data.value));
      }
      return { ok: true, data: all };
    },
    `records-funding:${owner}:${ids}`,
    60_000,
  );
  const list = summaries.data;
  const known = list !== null && list.every((s) => s !== null) ? list.flatMap((s) => (s ? [s.value] : [])) : null;
  const oneAsset = known !== null && new Set(known.map((s) => s.asset)).size <= 1;
  const total = (pick: (s: VenueAccountSummary) => string) => (known === null || !oneAsset ? null : sumOfText(known.map(pick)));
  const single = known !== null && known.length === 1 && known[0]!.marginRatio.known ? known[0]!.marginRatio.value : null;
  return {
    equity: total((s) => s.equity),
    free: total((s) => s.free),
    used: total((s) => s.usedMargin),
    maintenance: total((s) => s.maintenanceMargin),
    ratio:
      single ??
      (known !== null && known.length > 1
        ? shareOf(
            total((s) => s.maintenanceMargin),
            total((s) => s.equity),
          )
        : null),
    funding: funding.data,
  };
}
