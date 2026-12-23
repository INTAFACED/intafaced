import { useMemo, useRef, useState } from 'react';
import { ChipGroup, Fail, Key, Skel } from '@intafaced/ui/app';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import { usePolled } from '../../protocol';
import { createVenueAccountApi } from '../../protocol';
import { useVenueApi } from '../../trade';
import { moneyCopy } from './copy';
import { num } from './deps';
import { CHANGE_RANGES, type ChangeRangeKey } from './holdings-change-source';
import { ChangeTable } from './HoldingsChange';
import { READ_EVERY_MS } from './standing-data';
import { venueHoldingsChange, type ProvenHistory, type VenueHistory, type VenueHoldingsChange } from './where-holdings-change';
import { whereCopy } from './where-it-sits-copy';

type WhereT = ReturnType<typeof whereCopy.useCopy>['t'];

/** The whole history is long and changes slowly, so it is read once a minute, not with every balance. */
const HISTORY_EVERY_MS = 60_000;
const BEGINNING = new Date(0).toISOString();

interface Kept {
  readonly owner: string;
  history: VenueHistory | null;
  readAt: number;
  readonly proven: ProvenHistory;
}

const notOffered = (read: ApiResult<unknown>): boolean => !read.ok && /not_offered/.test(`${read.code ?? ''} ${read.message}`);

/** Everything the venue lists for this account. A list it doesn't offer counts as empty: the sum then only holds if nothing was in it. */
async function readHistory(
  venue: ReturnType<typeof useVenueApi>,
  venueAccount: ReturnType<typeof createVenueAccountApi>,
  owner: string,
  signal: AbortSignal,
): Promise<ApiResult<VenueHistory>> {
  const [fills, credits, funding, departures, withdrawals] = await Promise.all([
    venue.fills(owner, BEGINNING, signal),
    venue.arrivals(owner, signal),
    venue.fundingPayments(owner, BEGINNING, signal),
    venue.departures(owner, signal),
    venueAccount.withdrawals(owner, signal),
  ]);
  if (!fills.ok) return fills;
  if (!funding.ok && !notOffered(funding)) return funding;
  if (!departures.ok && !notOffered(departures)) return departures;
  if (!withdrawals.ok && !notOffered(withdrawals)) return withdrawals;

  let arrivals: VenueHistory['arrivals'];
  if (credits.ok) arrivals = credits.data.value;
  else if (!notOffered(credits)) return credits;
  else {
    const deposits = await venueAccount.deposits(owner, signal);
    if (!deposits.ok)
      return notOffered(deposits) ? { ok: false, reason: 'not_supported', code: 'venue.arrivals_not_offered', message: '' } : deposits;
    arrivals = deposits.data.value
      .filter((d) => d.status === 'credited')
      .map((d) => ({ asset: d.asset, amount: d.amount, arrivedAt: d.seenAt }));
  }

  const left = departures.ok ? departures.data.value : [];
  /** A withdrawal signed here is in both lists once the venue has it. */
  const leftNonces = new Set(left.map((d) => d.nonce));

  return {
    ok: true,
    data: {
      fills: fills.data.value,
      arrivals,
      funding: funding.ok ? funding.data.value : [],
      departures: [
        ...left.map((d) => ({
          asset: d.asset,
          amount: d.amount,
          fee: d.accountFee ?? '0',
          feeAsset: d.accountFeeAsset ?? d.asset,
          leftAt: d.leftAt,
        })),
        ...(withdrawals.ok
          ? withdrawals.data.value
              .filter((w) => w.status !== 'failed' && !leftNonces.has(w.nonce))
              .map((w) => ({
                asset: w.asset,
                amount: w.amount,
                fee: w.fee.known ? w.fee.value : '0',
                leftAt: w.leftAt ?? w.requestedAt ?? w.askedAt,
              }))
          : []),
      ],
    },
  };
}

export function WhereHoldingsChange({ owner, prices, t }: { owner: string; prices: ValuationPrices | null; t: WhereT }) {
  const copy = moneyCopy.useCopy();
  const { t: mt } = copy;
  const { api } = useSession();
  const venue = useVenueApi();
  const venueAccount = useMemo(() => createVenueAccountApi(api), [api]);
  const [key, setKey] = useState<ChangeRangeKey>('7d');
  const hours = CHANGE_RANGES.find((range) => range.key === key)!.hours;

  const kept = useRef<Kept>({ owner, history: null, readAt: 0, proven: new Map() });

  const read = usePolled<VenueHoldingsChange>(
    async (signal) => {
      if (kept.current.owner !== owner) kept.current = { owner, history: null, readAt: 0, proven: new Map() };
      const known = kept.current;
      const toMs = Date.now();
      const due = known.history === null || toMs - known.readAt >= HISTORY_EVERY_MS;
      const [balances, positions, markets, vaults, listed] = await Promise.all([
        venue.balances(owner, signal),
        venue.positions(owner, signal),
        venue.markets(signal),
        venue.vaultHoldings(owner, signal),
        due ? readHistory(venue, venueAccount, owner, signal) : null,
      ]);
      if (!balances.ok) return balances;
      if (!positions.ok) return positions;
      if (!markets.ok) return markets;
      if (!vaults.ok && !notOffered(vaults)) return vaults;
      if (listed?.ok) {
        known.history = listed.data;
        known.readAt = toMs;
      } else if (listed && known.history === null) return listed;
      if (known.history === null) return null;

      return {
        ok: true as const,
        data: venueHoldingsChange({
          fromIso: new Date(toMs - hours * 3_600_000).toISOString(),
          toIso: new Date(toMs).toISOString(),
          balances: balances.data.value,
          vaults: vaults.ok ? vaults.data.value.positions : [],
          positions: positions.data.value,
          markets: markets.data.value,
          history: known.history,
          prices,
          proven: known.proven,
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
      {!read.failure && read.data?.rows.some((row) => row.startAmount === null) ? (
        <p data-testid="money-note" className="app-pline" data-then-unknown="">
          {t('Holdings change then unknown')}
        </p>
      ) : null}
      <p data-testid="money-note" className="app-pline">
        {t('Holdings change rule')}
      </p>
    </section>
  );
}
