import { useState, type FocusEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { TriangleAlert } from 'lucide-react';
import { fmtPct, fmtPrice, UNKNOWN } from '../../../../data';
import { dec } from '../../../../data/decimal';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { venueProtectCopy } from './venue-protect-copy';
import { useAtMarks } from './at-mark';
import { useBalance, useDeskView } from './desk-view';
import { Explained } from './explained';
import { signOf } from './history-tables';
import { useLateStopWords } from './late-stop';
import { positionCopy } from './position-copy';
import { positionValue } from './position-figures';
import { signedMoney } from './signed-money';
import { inHeldOrder, liquidationDistance, nearLiquidation, type StopState } from './position-urgency';
import { moneyUnit } from './venue-history-logic';

const NONE: ReadonlySet<string> = new Set();

export function useNearLiquidation(rows: readonly VenuePosition[]): ReadonlySet<string> {
  const [near, setNear] = useState(NONE);
  const now = rows.filter((row) => nearLiquidation(row, near.has(row.symbol))).map((row) => row.symbol);
  if (now.length !== near.size || now.some((symbol) => !near.has(symbol))) setNear(new Set(now));
  return near;
}

const inRows = (at: EventTarget | null) => at instanceof Element && at.closest('tbody') !== null;

export function useHeldOrder<Row>(rows: readonly Row[], keyOf: (row: Row) => string, sorts: readonly unknown[], pinned = false) {
  const now = JSON.stringify(sorts);
  const [held, setHeld] = useState<{ sort: string; keys: readonly string[] } | null>(null);
  if (pinned && held === null) setHeld({ sort: now, keys: rows.map(keyOf) });
  const sort = pinned && held ? held.sort : now;
  const hold = (on: boolean) => {
    if (pinned) return;
    if (!on) setHeld(null);
    else if (held?.sort !== sort) setHeld({ sort, keys: rows.map(keyOf) });
  };
  return {
    rows: held?.sort === sort ? inHeldOrder(rows, keyOf, held.keys) : rows,
    holds: {
      onPointerOver: (e: PointerEvent) => hold(inRows(e.target)),
      onPointerLeave: (e: PointerEvent<HTMLElement>) =>
        hold(inRows(document.activeElement) && e.currentTarget.contains(document.activeElement)),
      onFocus: (e: FocusEvent) => hold(inRows(e.target)),
      onBlur: (e: FocusEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) hold(false);
      },
    },
  };
}

export function StopCell({ stop, side, tick }: { stop: StopState; side: VenuePosition['side']; tick: string | null }) {
  const { t } = positionCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  const shown = useBalance();
  const lateWords = useLateStopWords();
  const { hideBalances } = useDeskView();
  if (stop.kind === 'unread') return <Explained words={t('Stop unread')}>{UNKNOWN}</Explained>;
  if (stop.kind === 'none')
    return (
      <Explained words={t('No stop said')} as={<span className="pd-stop-none" />}>
        <TriangleAlert size={12} aria-hidden="true" />
        {t('No stop')}
      </Explained>
    );
  if (stop.kind === 'lost') {
    const was = stop.stop.currentTrigger ?? stop.stop.triggerPrice;
    const said = was === null ? p('Lost stop no price') : p('Lost stop', { price: shown(displayAmount(was)) });
    return (
      <Explained words={said} as={<span className="pd-stop-none" />}>
        <TriangleAlert size={12} aria-hidden="true" />
        <span aria-hidden="true">
          {t('No stop')}
          {was === null ? null : <small> {t('Stop was', { price: shown(fmtPrice(was, tick)) })}</small>}
        </span>
        <span className="lit-sr" role="alert" data-testid="position-lost-stop" data-protection={stop.stop.id}>
          {said}
        </span>
      </Explained>
    );
  }
  const others = stop.others > 0 ? <small> {t('Stop more', { count: String(stop.others) })}</small> : null;
  if (stop.late !== null) {
    const said = hideBalances ? t('Stop late') : lateWords({ side, liquidationPrice: { known: true, value: stop.late } }, stop.price, tick);
    return (
      <Explained words={said} as={<span className="pd-stop-none" data-late="" />}>
        <span aria-hidden="true">
          {shown(fmtPrice(stop.price, tick))}
          {others}
          <small>
            <TriangleAlert size={10} /> {t('Stop late brief')}
          </small>
        </span>
        <span className="lit-sr">{said}</span>
      </Explained>
    );
  }
  const part = stop.part && t('Stop part said', { covers: shown(displayAmount(stop.part.covers)), of: shown(displayAmount(stop.part.of)) });
  return (
    <Explained words={part}>
      {shown(fmtPrice(stop.price, tick))}
      {others}
      {part ? (
        <>
          <small className="pd-stop-part" aria-hidden="true">
            {' '}
            {t('Stop part')}
          </small>
          <span className="lit-sr">{part}</span>
        </>
      ) : null}
    </Explained>
  );
}

const SHOWN_UNDER = dec('0.1')!;

export function LiquidationAway({ position }: { position: VenuePosition }) {
  const { t } = positionCopy.useCopy();
  const { hideBalances } = useDeskView();
  const left = liquidationDistance(position);
  const at = dec(left);
  if (hideBalances || at === null || at > SHOWN_UNDER) return null;
  return <small className="pd-liq-away" data-away={t('Liquidation away', { distance: fmtPct(left, { signed: false }) })} />;
}

export function unitOf(rows: readonly VenuePosition[], perps: readonly VenueMarket[]): string | null {
  const units = new Set(
    rows.map((row) => {
      const m = perps.find((one) => one.symbol === row.symbol);
      return m ? moneyUnit(m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset) : null;
    }),
  );
  return units.size === 1 ? [...units][0]! : null;
}

const sumOf = (values: readonly (string | null)[]): string | null =>
  values.some((one) => one === null) ? null : formatAmount(values.reduce((sum, one) => sum + parseAmount(one!), 0n));

export function PositionTotals({
  rows: held,
  perps,
  hidden,
  at,
}: {
  rows: readonly VenuePosition[];
  perps: readonly VenueMarket[];
  hidden: readonly string[];
  at: HTMLElement | null;
}) {
  const { t } = positionCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const rows = useAtMarks(held);
  const unit = unitOf(rows, perps);
  if (!at || rows.length === 0) return null;
  const figure = (column: string, name: string, value: string | null, signed: boolean) =>
    unit === null || value === null || hidden.includes(column) ? null : (
      <span>
        {name}{' '}
        <b className="lt-num" data-total={column} {...(signed && !hideBalances ? signOf(value) : {})}>
          {shown(signed ? signedMoney(value) : displayCents(value))}
        </b>
      </span>
    );
  return createPortal(
    <p className="pd-tabs-sum" data-testid="venue-positions-total" aria-label={t('Totals')}>
      <span>{t('Total open', { count: rows.length })}</span>
      {figure('value', t('Total value'), sumOf(rows.map(positionValue)), false)}
      {figure('unrealised', t('Total result'), sumOf(rows.map((row) => row.unrealisedPnl)), true)}
      {figure('margin', t('Total margin'), sumOf(rows.map((row) => row.margin)), false)}
      {unit === null ? null : <span>{unit}</span>}
    </p>,
    at,
  );
}
