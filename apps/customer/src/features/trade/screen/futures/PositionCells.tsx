import { useState } from 'react';
import { direction, fmtPct, fmtPrice, UNKNOWN } from '../../../../data';
import { leverageTimes, type VenuePosition } from '../../venue-api';
import { word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { awayOf, exitPricesOf, sumOf, type ProtectionRead } from '../perps/wings/figures';
import { CoinName, Result, Runway, Signed } from '../perps/wings/parts';
import { useBalance, useDeskView } from './desk-view';
import { HoldKey } from './HoldKey';
import { openResultRatio } from './position-figures';
import { futuresVenueCopy } from './venue-copy';

export function PositionMarket({ row }: { row: VenuePosition }) {
  const { t } = futuresVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  return (
    <CoinName symbol={row.symbol}>
      <Signed value={row.side === 'long' ? '1' : '-1'}>
        {word(v, 'side', row.side)}{' '}
        <span data-cell="leverage">
          {leverageTimes(row.leverageBps)}x{' '}
          <span className={row.marginMode === 'cross' ? 'lit-sr' : undefined}>{t(`mode_${row.marginMode}`)}</span>
        </span>
      </Signed>
    </CoinName>
  );
}

export function PositionResult({ row }: { row: VenuePosition }) {
  const { hideBalances } = useDeskView();
  const shown = useBalance();
  if (hideBalances) return <span data-cell="unrealised">{shown(row.unrealisedPnl)}</span>;
  const way = direction(row.unrealisedPnl) ?? undefined;
  return (
    <>
      <span className="pd-result" data-cell="unrealised" data-sign={way}>
        {row.unrealisedPnl}
      </span>{' '}
      <span className="pd-part">{fmtPct(openResultRatio(row), { places: 1 })}</span>
    </>
  );
}

export function LiquidationAway({ row }: { row: VenuePosition }) {
  const { t } = futuresVenueCopy.useCopy();
  const { hideBalances } = useDeskView();
  const away = awayOf(row.liquidationPrice.known ? row.liquidationPrice.value : null, row.markPrice);
  return away === null || hideBalances ? null : (
    <span role="img" aria-label={t('Away from mark', { percent: fmtPct(away, { places: 1, signed: false }) })}>
      <Runway away={away} />
    </span>
  );
}

export function PositionExits({ row, exits, tick }: { row: VenuePosition; exits: ProtectionRead; tick: string | null }) {
  const { t } = futuresVenueCopy.useCopy();
  const shown = useBalance();
  if (exits === null) return <>{UNKNOWN}</>;
  const { target, stop } = exitPricesOf(row, exits);
  const at = (price: string | null) => (price === null ? <span className="pd-part">{t('No exit')}</span> : shown(fmtPrice(price, tick)));
  return (
    <>
      {at(target)} <span className="pd-part">/</span> {at(stop)}
    </>
  );
}

export interface CloseAll {
  hold: () => void;
  letGo: () => void;
}
export function PositionsHead({ rows, closeAll }: { rows: readonly VenuePosition[]; closeAll: CloseAll }) {
  const { t } = futuresVenueCopy.useCopy();
  const [holding, setHolding] = useState(false);
  return (
    <span className="pd-deck-head">
      <span className="pd-part">{t('Unrealised')}</span>
      <span className="lt-num" data-testid="perps-open-result">
        <Result value={sumOf(rows.map((row) => row.unrealisedPnl))} />
      </span>
      <HoldKey
        size="sm"
        data-testid="perps-close-all"
        holding={holding}
        onHold={() => (setHolding(true), closeAll.hold())}
        onLetGo={() => (setHolding(false), closeAll.letGo())}
      >
        {t('Hold to close all')}
      </HoldKey>
    </span>
  );
}
