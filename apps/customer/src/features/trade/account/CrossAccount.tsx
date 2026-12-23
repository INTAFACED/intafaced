import { coinName } from '@intafaced/contracts/coin-name';
import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { ScrollTable } from '../../more';
import { usePolled } from '../../protocol';
import type { AsOf, VenueAccountSummary } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { Known, useVenueApi } from '../venue/VenueKit';
import { crossAccountCopy } from './cross-account-copy';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';
import { deskName } from '../venue/desk-name';
import { useAlikeNames } from '../venue/live-listing';

type Venue = { id: string | undefined; name: string };

export function CrossCollateral({ summary, venue }: { summary: AsOf<VenueAccountSummary> | null; venue: Venue }) {
  const { t } = crossAccountCopy.useCopy();
  const { timeZone } = usePreferences();
  const [open, setOpen] = useState(false);
  const s = summary?.value ?? null;
  if (!s || s.collateral === undefined) return null;
  const rows = s.collateral.known ? s.collateral.value : null;
  return (
    <section className="lt-stack" data-testid="cross-collateral" aria-label={t('collateralTitle')}>
      <Button data-testid="cross-collateral-open" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('collateralClose') : t('collateralOpen')}
      </Button>
      {open ? (
        <>
          <h3>{t('collateralTitle')}</h3>
          <p className="lt-hint">
            {t('collateralSource', { venue: venue.name })} ·{' '}
            <span data-as-of={summary?.asOf}>{summary ? clockTime(summary.asOf, timeZone, { seconds: true }) : ''}</span>
          </p>
          {rows === null ? (
            <p data-testid="cross-collateral-unpublished">{t('collateralUnpublished', { venue: venue.name })}</p>
          ) : rows.length === 0 ? (
            <p data-testid="cross-collateral-none">{t('collateralNone', { venue: venue.name })}</p>
          ) : (
            <ScrollTable
              label={t('collateralTitle')}
              headers={[
                t('hAsset'),
                t('hAmount'),
                t('hValue', { asset: coinName(s.asset) }),
                t('hHaircut'),
                t('hCredit', { asset: coinName(s.asset) }),
              ]}
            >
              {rows.map((r) => (
                <tr key={r.asset} data-asset={r.asset}>
                  <td>{coinName(r.asset)}</td>
                  <td className="lt-mono" data-cell="amount" data-value={r.amount}>
                    {r.amount}
                  </td>
                  <td className="lt-mono" data-cell="value" data-value={r.value}>
                    {r.value}
                  </td>
                  <td className="lt-mono" data-cell="haircut" data-value={r.haircut}>
                    {r.haircut}
                  </td>
                  <td className="lt-mono" data-cell="credit" data-value={r.creditValue}>
                    {r.creditValue}
                  </td>
                </tr>
              ))}
            </ScrollTable>
          )}
          <p data-testid="buying-power" data-value={s.buyingPower ?? ''}>
            {s.buyingPower === undefined
              ? t('buyingPowerNone', { venue: venue.name })
              : t('buyingPower', { amount: s.buyingPower, asset: coinName(s.asset), venue: venue.name })}
          </p>
        </>
      ) : null}
    </section>
  );
}

export function CrossPositions({ owner, venue, asset, revision }: { owner: string; venue: Venue; asset: string; revision: number }) {
  useAlikeNames();
  const { t } = crossAccountCopy.useCopy();
  const api = useVenueApi();
  const read = usePolled(
    (signal) => api.positions(owner, signal, venue.id ? { venueId: venue.id } : {}),
    `trading:cross-positions:${owner}:${venue.id ?? ''}:${revision}`,
    VENUE_POLL_MS,
  );
  if (!read.data)
    return read.failure ? (
      <p className="lt-refusal" role="alert" data-testid="cross-positions-unread">
        {t('positionsUnread', { venue: venue.name, detail: read.failure.message })}
      </p>
    ) : null;
  const rows = read.data.value.filter((p) => p.marginMode === 'cross');
  if (rows.length === 0) return null;
  return (
    <div className="lt-stack" data-testid="cross-positions">
      <h4>{t('positionsTitle')}</h4>
      <p className="lt-hint">{t('positionsLine', { venue: venue.name })}</p>
      <ScrollTable
        label={t('positionsTitle')}
        headers={[t('hMarket'), t('hSide'), t('hSize'), t('hEntry'), t('hMark'), t('hResult'), t('hMargin'), t('hLiquidation')]}
      >
        {rows.map((p) => (
          <tr key={p.symbol} data-symbol={p.symbol} data-side={p.side}>
            <td>{deskName(p.symbol)}</td>
            <td>{p.side === 'long' ? t('long') : t('short')}</td>
            <td className="lt-mono" data-cell="size" data-value={p.size}>
              {p.size}
            </td>
            <td className="lt-mono" data-cell="entry" data-value={p.entryPrice}>
              {p.entryPrice}
            </td>
            <td className="lt-mono" data-cell="mark" data-value={p.markPrice}>
              {p.markPrice}
            </td>
            <td className="lt-mono" data-cell="result" data-value={p.unrealisedPnl}>
              {p.unrealisedPnl}
            </td>
            <td data-cell="margin" data-value={p.margin}>
              {t('sharedMargin', { amount: p.margin, asset: coinName(asset) })}
            </td>
            <td data-cell="liquidation" data-value={p.liquidationPrice.known ? p.liquidationPrice.value : ''}>
              {p.liquidationPrice.known || ('none' in p.liquidationPrice && p.liquidationPrice.none) ? (
                <Known value={p.liquidationPrice} render={(x) => x} />
              ) : (
                t('accountLevel')
              )}
            </td>
          </tr>
        ))}
      </ScrollTable>
    </div>
  );
}
