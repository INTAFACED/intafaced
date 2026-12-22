import { useState } from 'react';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { displayAmount, displayCents } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import type { ExitEntry, ExitUnit } from './ticket-draft';
import { percentOfMargin, type ExitKind, type ExitResult } from './ticket-exits';
import { signedMoney } from './loss-words';
import { ticketEntryCopy } from './ticket-entry-copy';

const PRECISION = 18;

const NAMES = {
  stop_loss: { loss: 'Loss at stop', gain: 'Result at stop' },
  take_profit: { loss: 'Result at target', gain: 'Gain at target' },
} as const;

export function TicketExit({
  kind,
  label,
  market,
  unit,
  entry,
  shown,
  tick,
  price,
  result,
  margin,
  errorId,
  onType,
  onRaw,
  onFocusChange,
  hide,
}: {
  kind: ExitKind;
  label: string;
  market: VenueMarket;
  unit: ExitUnit;
  entry: ExitEntry;
  shown: string;
  tick: string;
  price: string | null;
  result: ExitResult | null;
  margin: string | null;
  errorId: string | undefined;
  onType: (text: string) => void;
  onRaw: (raw: string) => void;
  onFocusChange: (inside: boolean) => void;
  hide: (text: string) => string;
}) {
  const e = ticketEntryCopy.useCopy().t;
  const [held, setHeld] = useState<{ unit: ExitUnit; text: string } | null>(null);
  const text = entry.unit === unit || entry.text === '' ? entry.text : held?.unit === unit ? held.text : shown;
  const side = result?.money == null ? null : result.money.startsWith('-') ? 'loss' : 'gain';
  const onMargin = result === null ? null : percentOfMargin(result.money, margin);
  return (
    <>
      <DecimalInput
        label={label}
        aria-label={label}
        value={text}
        precision={PRECISION}
        tick={unit === 'price' ? tick : unit === 'percent' ? '0.1' : '1'}
        steppers={false}
        data-testid={`venue-ticket-${kind}`}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        onInput={(event) => onRaw(event.currentTarget.value)}
        onFocus={() => {
          onFocusChange(true);
          if (entry.unit !== unit && entry.text !== '') setHeld({ unit, text: shown });
        }}
        onBlur={() => {
          onFocusChange(false);
          setHeld(null);
        }}
        onValueChange={(next) => {
          setHeld(null);
          onType(next);
        }}
      />
      {price !== null && result !== null && errorId === undefined ? (
        <p
          className="lt-note pdt-exit-says"
          data-testid={`venue-ticket-${kind}-result`}
          data-price={price}
          data-money={result.money ?? undefined}
          data-side={side ?? undefined}
        >
          <span>
            {result.money === null || side === null
              ? e('Exit says at', { price: displayAmount(price) })
              : `${e('Exit says', {
                  name: e(NAMES[kind][side]),
                  price: displayAmount(price),
                  money: hide(signedMoney(result.money, market.quoteAsset)),
                })}, ${e(result.afterFees ? 'Exit after fees' : 'Exit before fees')}`}
          </span>
          <span>
            {onMargin === null
              ? e('Exit says move', { move: displayCents(result.movePercent) })
              : e('Exit says more', { move: displayCents(result.movePercent), margin: displayCents(onMargin) })}
          </span>
        </p>
      ) : null}
    </>
  );
}
