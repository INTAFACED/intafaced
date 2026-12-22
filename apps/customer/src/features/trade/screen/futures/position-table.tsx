import { useState, type FocusEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import type { Column } from '@intafaced/ui/lit/templates';
import { fmtPct, fmtPrice } from '../../../../data';
import { dec } from '../../../../data/decimal';
import { displayAmount, displayCents, formatAmount, parseAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { rowTime } from '../../../../shared/time';
import { useFreshAsOf } from '../../venue/shared-read';
import type { VenueMarket, VenuePosition } from '../../venue-api';
import { venueProtectCopy } from './venue-protect-copy';
import { useAtMarks } from './at-mark';
import { useBalance, useDeskView } from './desk-view';
import { Explained } from './explained';
import { signOf } from './history-tables';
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

export function useHeldOrder<Row>(rows: readonly Row[], keyOf: (row: Row) => string, sorts: readonly unknown[]) {
  const sort = JSON.stringify(sorts);
  const [held, setHeld] = useState<{ sort: string; keys: readonly string[] } | null>(null);
  const hold = (on: boolean) => {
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

function coveredShare({ covers, of }: { covers: string; of: string }): string {
  const whole = dec(of);
  const share = whole ? (dec(covers)! * 100n) / whole : 0n;
  return share < 1n ? '<1%' : `${share}%`;
}

export function StopCell({ stop, tick }: { stop: StopState; tick: string | null }) {
  const { t } = positionCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  const shown = useBalance();
  if (stop.kind === 'unread') return <Explained words={t('Stop unread')}>{t('Unknown')}</Explained>;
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
          {was === null ? null : (
            <small className="pd-stop-was" data-stop-was={t('Stop was', { price: shown(fmtPrice(was, tick)) })}>
              {' · '}
              {t('Stop was', { price: shown(fmtPrice(was, tick)) })}
            </small>
          )}
        </span>
        <span className="lit-sr" role="alert" data-testid="position-lost-stop" data-protection={stop.stop.id}>
          {said}
        </span>
      </Explained>
    );
  }
  const part = stop.part && t('Stop part said', { covers: shown(displayAmount(stop.part.covers)), of: shown(displayAmount(stop.part.of)) });
  return (
    <Explained words={part}>
      {shown(fmtPrice(stop.price, tick))}
      {stop.others > 0 ? <small> {t('Stop more', { count: String(stop.others) })}</small> : null}
      {part ? (
        <>
          <small className="pd-stop-part" aria-hidden="true">
            {' '}
            {t('Stop part', { percent: shown(coveredShare(stop.part!)) })}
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

function unitOf(rows: readonly VenuePosition[], perps: readonly VenueMarket[]): string | null {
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

export function RowMargin({ position, hidden, mode }: { position: VenuePosition; hidden: readonly string[]; mode: string }) {
  const { t } = positionCopy.useCopy();
  const shown = useBalance();
  return (
    <span className="pd-row-margin">
      {hidden.includes('margin') ? null : (
        <span>
          {t('Total margin')} <b className="lt-num">{shown(displayCents(position.margin))}</b>
        </span>
      )}
      {hidden.includes('leverage') ? null : <span>{mode}</span>}
    </span>
  );
}

export function RowMoreKey({ id, symbol, open, press }: { id: string; symbol: string; open: boolean; press: () => void }) {
  const { t } = positionCopy.useCopy();
  const Mark = open ? ChevronUp : ChevronDown;
  return (
    <Button
      tone="bare"
      className="pd-row-more-key"
      aria-expanded={open}
      aria-controls={open ? id : undefined}
      aria-label={t('More on row', { symbol })}
      onClick={press}
    >
      <Mark size={14} aria-hidden="true" />
    </Button>
  );
}

export function RowMore({
  id,
  position,
  columns,
  children,
}: {
  id: string;
  position: VenuePosition;
  columns: readonly Column<VenuePosition>[];
  children?: React.ReactNode;
}) {
  return (
    <div id={id} className="pd-row-more" data-testid="venue-position-more">
      <dl>
        {columns.map((column) => (
          <div key={column.key} data-more={column.key} data-sign={column.cellMarks?.(position)['data-sign']}>
            <dt>{column.label}</dt>
            <dd className="lt-num">{column.cell(position)}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  );
}

function TotalsAsOf({ of }: { of: { asOf: string } | null }) {
  const { t } = positionCopy.useCopy();
  const { timeZone } = usePreferences();
  const at = useFreshAsOf(of);
  return at === null ? null : (
    <time className="pd-tabs-as-of" dateTime={at} data-testid="venue-as-of">
      {t('As of', { time: rowTime(at, timeZone) })}
    </time>
  );
}

export function PositionTotals({
  rows: held,
  perps,
  hidden,
  at,
  asOf,
}: {
  asOf: { asOf: string } | null;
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
  if (!at) return null;
  const figure = (column: string, name: string, value: string | null, signed: boolean) =>
    unit === null || value === null || hidden.includes(column) ? null : (
      <span data-total-of={column}>
        {name}{' '}
        <b className="lt-num" data-total={column} {...(signed && !hideBalances ? signOf(value) : {})}>
          {shown(signed ? signedMoney(value) : displayCents(value))}
        </b>
      </span>
    );
  const totals =
    rows.length === 0 ? null : (
      <p className="pd-tabs-sum" data-testid="venue-positions-total" aria-label={t('Totals')}>
        <span>{t('Total open', { count: rows.length })}</span>
        {figure('value', t('Total value'), sumOf(rows.map(positionValue)), false)}
        {figure('unrealised', t('Total result'), sumOf(rows.map((row) => row.unrealisedPnl)), true)}
        {figure('margin', t('Total margin'), sumOf(rows.map((row) => row.margin)), false)}
        {unit === null ? null : <span data-total-unit="">{unit}</span>}
      </p>
    );
  return createPortal(
    <>
      {totals}
      <TotalsAsOf of={asOf} />
    </>,
    at,
  );
}
