import { useMemo, useState } from 'react';
import { ChipGroup, Fail, Key, Skel } from '@intafaced/ui/app';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import { useSession } from '../../session';
import { usePolled } from '../../protocol';
import { createVenueAccountApi } from '../../protocol';
import { useVenueApi } from '../../trade';
import { moneyCopy } from './copy';
import { num } from './deps';
import { CHANGE_RANGES, type ChangeRangeKey } from './holdings-change-source';
import { ChangeTable } from './HoldingsChange';
import { READ_EVERY_MS } from './standing-data';
import { venueHoldingsChange, type VenueHoldingsChange } from './where-holdings-change';
import { whereCopy } from './where-it-sits-copy';

type WhereT = ReturnType<typeof whereCopy.useCopy>['t'];

export function WhereHoldingsChange({ owner, prices, t }: { owner: string; prices: ValuationPrices | null; t: WhereT }) {
  const copy = moneyCopy.useCopy();
  const { t: mt } = copy;
  const { api } = useSession();
  const venue = useVenueApi();
  const venueAccount = useMemo(() => createVenueAccountApi(api), [api]);
  const [key, setKey] = useState<ChangeRangeKey>('7d');
  const hours = CHANGE_RANGES.find((range) => range.key === key)!.hours;

  const read = usePolled<VenueHoldingsChange>(
    async (signal) => {
      const toMs = Date.now();
      const fromIso = new Date(toMs - hours * 3_600_000).toISOString();
      const toIso = new Date(toMs).toISOString();
      const [balances, markets, fills, arrivalsRes, vaultsRes] = await Promise.all([
        venue.balances(owner, signal),
        venue.markets(signal),
        venue.fills(owner, fromIso, signal),
        venue.arrivals(owner, signal),
        venue.vaultHoldings(owner, signal),
      ]);
      if (!balances.ok) return balances;
      if (!markets.ok) return markets;
      if (!fills.ok) return fills;
      if (!vaultsRes.ok && !/not_offered/.test(vaultsRes.code ?? '')) return vaultsRes;

      let arrivals;
      if (arrivalsRes.ok) {
        arrivals = arrivalsRes.data.value;
      } else if (/not_offered/.test(`${arrivalsRes.code ?? ''} ${arrivalsRes.message}`)) {
        const depositsRes = await venueAccount.deposits(owner, signal);
        if (!depositsRes.ok) {
          if (/not_offered/.test(`${depositsRes.code ?? ''} ${depositsRes.message}`)) {
            return { ok: false as const, reason: 'not_supported' as const, code: 'venue.arrivals_not_offered', message: '' };
          }
          return depositsRes;
        }
        arrivals = depositsRes.data.value
          .filter((d) => d.status === 'credited')
          .map((d) => ({
            arrivalId: d.depositRef,
            kind: 'deposit' as const,
            asset: d.asset,
            amount: d.amount,
            arrivedAt: d.seenAt,
          }));
      } else {
        return arrivalsRes;
      }

      return {
        ok: true as const,
        data: venueHoldingsChange({
          fromIso,
          toIso,
          balances: balances.data.value,
          vaults: vaultsRes.ok ? vaultsRes.data.value.positions : [],
          markets: markets.data.value,
          fills: fills.data.value,
          arrivals,
          prices,
        }),
      };
    },
    `where:holdings-change:${owner}:${key}:${prices?.published ? prices.asOf : 'none'}`,
    READ_EVERY_MS,
  );

  let body;
  if (!read.data && !read.failure) {
    body = <Skel rows={2} />;
  } else if (read.failure) {
    if (read.failure.code === 'venue.arrivals_not_offered') {
      body = (
        <p data-testid="money-note" className="app-pline" data-refused="venue.arrivals_not_offered">
          {t('Holdings change credits unavailable')}
        </p>
      );
    } else {
      body = (
        <div data-testid="money-state" data-slot="state-block" data-kind="error">
          <Fail
            name={mt('Change unreadable')}
            action={
              <Key variant="grey" onClick={read.reload}>
                {mt('Try again')}
              </Key>
            }
          />
        </div>
      );
    }
  } else if (!read.data || read.data.rows.length === 0) {
    body = (
      <p data-testid="money-note" className="app-pline">
        {mt('Change nothing held')}
      </p>
    );
  } else {
    body = <ChangeTable data={read.data} hidden={false} copy={copy} value={num.money} />;
  }

  return (
    <section data-testid="money-card" data-venue-holdings-change="" aria-label={mt('Holdings change')}>
      <header data-testid="money-card__head">
        <h3 className="app-head">{mt('Holdings change')}</h3>
      </header>
      <ChipGroup
        label={mt('Change range')}
        chosen={key}
        onChoose={setKey}
        options={CHANGE_RANGES.map((range) => ({ id: range.key, label: mt(range.label) }))}
      />
      <div className="app-sourcetab">{body}</div>
      <p data-testid="money-note" className="app-pline">
        {t('Holdings change rule')}
      </p>
    </section>
  );
}
