import { Fragment, type ReactNode } from 'react';
import { Button, Segmented } from '@intafaced/ui/lit';
import { KeyValue, ListSelect, Tabs } from '@intafaced/ui/lit/templates';
import { displayAmount, displayCents } from '../../../../shared/money';
import { keepRowsInRoom } from '../../../../shared/rows-in-room';
import { UNKNOWN } from '../../../../data/format';
import { SPOT_CONDITIONAL_KINDS, type SpotConditionalKind, type VenueMarket, type VenuePreview } from '../../venue-api';
import { Known } from '../../venue/VenueKit';
import { BuilderFeeAmount } from '../../venue/VenueReview';
import { useBalance } from '../futures/desk-view';
import { TicketExit } from '../futures/TicketExit';
import { EXIT_UNITS, type ExitEntry, type ExitUnit } from '../futures/ticket-draft';
import { ticketEntryCopy } from '../futures/ticket-entry-copy';
import { exitPriceOf, exitResultAt, exitShownIn, type ExitBasis, type ExitKind } from '../futures/ticket-exits';
import { futuresVenueCopy } from '../futures/venue-copy';
import { venueProtectCopy } from '../futures/venue-protect-copy';
import { priceStepOf } from '../perps/price-step';
import { deskCopy } from './copy';
import { spotConditionalCopy } from './spot-conditional-copy';
import type { SpotExitProblem, SpotExits } from './spot-exits';
import { spotTicketCopy } from './spot-ticket-copy';
import { spotVenueCopy } from './venue-copy';
import type { VenueOrderType, VenueSide } from './venue-desk';

export type SpotTicketType = VenueOrderType | SpotConditionalKind;
const TYPE_TABS = 'venue-type';

const isConditional = (type: string): type is SpotConditionalKind => SPOT_CONDITIONAL_KINDS.some((kind) => kind === type);
const conditionalOf = (type: SpotTicketType): SpotConditionalKind | null => (isConditional(type) ? type : null);

export function SpotTicketHead({
  market,
  side,
  onSide,
  type,
  onType,
  offered,
  stops,
  marketOff,
  held,
}: {
  market: VenueMarket;
  side: VenueSide;
  onSide: (side: VenueSide) => void;
  type: SpotTicketType;
  onType: (type: SpotTicketType) => void;
  offered: readonly VenueOrderType[];
  stops: boolean;
  marketOff: string | null;
  held: string | null;
}) {
  const { t } = spotVenueCopy.useCopy();
  const s = spotTicketCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  const c = spotConditionalCopy.useCopy().t;
  const perp = futuresVenueCopy.useCopy().t;
  const balance = useBalance();
  const kind = conditionalOf(type);
  return (
    <>
      <div className="pdt-head">
        <Segmented
          label={t('Ticket side')}
          options={[
            { value: 'buy', label: t('Buy') },
            { value: 'sell', label: t('Sell') },
          ]}
          value={side}
          onChange={(next) => onSide(next === 'sell' ? 'sell' : 'buy')}
          marks={{ 'data-lit-part': 'sides' }}
        />
        {held === null ? null : (
          <p className="spot-held" data-testid="venue-ticket-held" title={`${held} ${market.baseAsset}`}>
            {s('You hold', { amount: balance(displayAmount(held)), base: market.baseAsset })}
          </p>
        )}
      </div>
      <div role="group" aria-label={perp('Order types')} data-testid="venue-order-types" data-lit-part="types" data-value={type}>
        <Tabs
          id={TYPE_TABS}
          className="spot-types"
          label={t('Order type')}
          items={[
            ...offered.map((x) => ({ value: x, label: x === 'limit' ? d('Limit') : d('Market') })),
            ...(kind ? [{ value: kind, label: c(`kind_${kind}`) }] : []),
          ]}
          value={type}
          onChange={(next) => {
            if (next === 'limit' || next === 'market' || isConditional(next)) onType(next);
          }}
        />
        {stops ? (
          <ListSelect
            label={c('Kind')}
            size="sm"
            value=""
            placeholder={perp('More types')}
            options={SPOT_CONDITIONAL_KINDS.map((one) => ({ value: one, label: c(`kind_${one}`), data: { 'data-kind': one } }))}
            onChange={(next) => {
              if (isConditional(next)) onType(next);
            }}
          />
        ) : null}
        {marketOff ? (
          <Button
            tone="bare"
            type="button"
            className="spot-type-off"
            disabled
            aria-disabled="true"
            data-testid="dk-type-off-market"
            data-not-offered="market"
          >
            {t('Market')}: {marketOff}
          </Button>
        ) : null}
      </div>
    </>
  );
}

const keepPriceInView = keepRowsInRoom({
  column: '.pd-panel-body',
  under: ':scope > .xd-ticket-go',
  always: '[data-testid="spot-ticket-price"]',
  whenRoom: '[data-testid="venue-ticket-stop_loss"]',
  property: '--pdt-fields-least',
});

export function SpotTicketFields({ type, children }: { type: SpotTicketType; children: ReactNode }) {
  return (
    <div
      ref={keepPriceInView}
      className="pdt-fields"
      data-lit-part="fields"
      role="tabpanel"
      id={`${TYPE_TABS}-panel-${type}`}
      aria-labelledby={`${TYPE_TABS}-tab-${type}`}
    >
      {children}
    </div>
  );
}

const EXIT_KINDS = ['take_profit', 'stop_loss'] as const;

export function SpotTicketExits({
  market,
  unit,
  onUnit,
  entries,
  basis,
  problems,
  onType,
  onRaw,
}: {
  market: VenueMarket;
  unit: ExitUnit;
  onUnit: (unit: ExitUnit) => void;
  entries: Readonly<Record<ExitKind, ExitEntry>>;
  basis: ExitBasis;
  problems: Readonly<Partial<Record<ExitKind, SpotExitProblem>>>;
  onType: (kind: ExitKind, entry: ExitEntry) => void;
  onRaw: (kind: ExitKind, raw: string) => void;
}) {
  const e = ticketEntryCopy.useCopy().t;
  const p = venueProtectCopy.useCopy().t;
  const s = spotTicketCopy.useCopy().t;
  const balance = useBalance();
  const quote = market.quoteAsset;
  const said = (kind: ExitKind, problem: SpotExitProblem): string => {
    switch (problem.why) {
      case 'off_step':
        return e('exit_off_step', { step: problem.step, near: problem.near });
      case 'wrong_side':
        return s(`exit_wrong_side_${kind}`, { price: displayAmount(problem.price) });
      case 'needs_take_profit':
        return s('exit_needs_take_profit', { base: market.baseAsset });
      case 'needs_resting':
        return s('exit_needs_resting');
      default:
        return e(`exit_${problem.why}`);
    }
  };
  return (
    <>
      <div className="pdt-exit-unit">
        <span aria-hidden="true">{e('Exit unit short')}</span>
        <Segmented
          oneTabStop
          label={e('Exit unit')}
          options={EXIT_UNITS.map((one) => ({
            value: one,
            label: one === 'price' ? e('Exit unit price') : one === 'percent' ? e('Unit share') : quote,
            name: e(`Exit unit ${one}`, { quote }),
          }))}
          value={unit}
          onChange={onUnit}
        />
      </div>
      {EXIT_KINDS.map((kind) => {
        const at = exitPriceOf(kind, entries[kind], basis);
        const problem = problems[kind];
        const errorId = problem ? `spot-exit-${kind}` : undefined;
        return (
          <Fragment key={kind}>
            <TicketExit
              kind={kind}
              label={s(kind === 'take_profit' ? 'Take profit' : 'Stop loss')}
              name={p(kind === 'take_profit' ? 'Take profit optional' : 'Stop loss optional')}
              market={market}
              unit={unit}
              entry={entries[kind]}
              shown={exitShownIn(unit, kind, entries[kind], basis)}
              tick={priceStepOf(market, at.ok ? at.price : basis.entry)}
              price={at.ok ? at.price : null}
              result={at.ok && !problem ? exitResultAt(at.price, basis) : null}
              margin={null}
              errorId={errorId}
              onType={(text) => onType(kind, { unit, text })}
              onRaw={(raw) => onRaw(kind, raw)}
              onFocusChange={() => undefined}
              hide={balance}
            />
            {problem ? (
              <p className="lt-note lt-note-bad" role="alert" id={errorId} data-testid={`spot-exit-problem-${kind}`} data-why={problem.why}>
                {said(kind, problem)}
              </p>
            ) : null}
          </Fragment>
        );
      })}
    </>
  );
}

export function SpotTicketTotals({
  market,
  side,
  value,
  free,
  preview,
}: {
  market: VenueMarket;
  side: VenueSide;
  value: string | null;
  free: string | null;
  preview: VenuePreview | null;
}) {
  const perp = futuresVenueCopy.useCopy().t;
  const s = spotTicketCopy.useCopy().t;
  const balance = useBalance();
  const quote = market.quoteAsset;
  const cents = value === null ? '' : `${displayCents(value)} ${quote}`;
  return (
    <>
      {value === null ? null : (
        <div data-testid={preview ? 'venue-ticket-summary' : 'venue-ticket-summary-blank'}>
          <KeyValue
            rows={[
              { label: perp('Order value'), value: cents },
              {
                label: perp('Venue fee'),
                value: preview?.venueFee.known ? (
                  <>
                    <Known value={{ known: true, value: preview.venueFee.value.amount }} /> {preview.venueFee.value.asset}
                  </>
                ) : (
                  UNKNOWN
                ),
              },
              { label: perp('Builder fee unset'), value: preview ? <BuilderFeeAmount preview={preview} /> : UNKNOWN },
            ]}
          />
        </div>
      )}
      <div className="pdt-estimate" data-testid="perps-ticket-estimate">
        <div className="lt-row lt-row-between">
          <span className="lt-strong">{side === 'buy' ? perp('Estimated cost') : s('Receive')}</span>
          <span className="lt-num lt-strong" data-testid="spot-ticket-worth" data-value={value ?? undefined}>
            {value === null ? s('Cost blank') : balance(cents)}
          </span>
        </div>
        <SpotAvailable asset={side === 'buy' ? quote : market.baseAsset} free={free} />
      </div>
    </>
  );
}

export function SpotAvailable({ asset, free }: { asset: string; free: string | null }) {
  const s = spotTicketCopy.useCopy().t;
  const balance = useBalance();
  if (free === null)
    return (
      <p className="lt-note" data-testid="perps-ticket-available">
        {s('Available unread')}
      </p>
    );
  return (
    <div className="lt-row lt-row-between" data-testid="perps-ticket-available" data-value={free}>
      <span>{s('Available name')}</span> <span className="lt-num">{balance(`${displayAmount(free)} ${asset}`)}</span>
    </div>
  );
}

export function SpotExitsReview({ market, exits }: { market: VenueMarket; exits: SpotExits }) {
  const s = spotTicketCopy.useCopy().t;
  const priced = (price: string) => `${displayAmount(price)} ${market.quoteAsset}`;
  return (
    <div data-testid="venue-review-exits" data-take-profit={exits.takeProfit} data-stop-loss={exits.stopLoss ?? undefined}>
      <KeyValue
        rows={[
          { label: s('Take profit'), value: priced(exits.takeProfit) },
          ...(exits.stopLoss === null ? [] : [{ label: s('Stop loss'), value: priced(exits.stopLoss) }]),
        ]}
      />
      <p className="lt-note">{s('Exits run')}</p>
    </div>
  );
}
