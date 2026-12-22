import { useState } from 'react';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { displayAmount, displayCents } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import type { ExitEntry, ExitUnit } from './ticket-draft';
import { percentOfMargin, type ExitKind, type ExitResult } from './ticket-exits';
import { ticketEntryCopy } from './ticket-entry-copy';

const PRECISION = 18;

const unsigned = (value: string) => value.replace(/^-/, '');

export function TicketExit({
  kind,
  label,
  name,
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
  name: string;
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
  const quote = market.quoteAsset;
  const onMargin = result === null ? null : percentOfMargin(result.money, margin);
  return (
    <>
      <DecimalInput
        label={label}
        aria-label={name}
        placeholder={e('Optional')}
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
          data-side={result.money === null ? undefined : result.money.startsWith('-') ? 'loss' : 'gain'}
        >
          <span>
            {result.money === null
              ? e('Exit says at', { price: displayAmount(price) })
              : `${e(result.money.startsWith('-') ? 'Exit says lose' : 'Exit says win', {
                  price: displayAmount(price),
                  money: hide(displayCents(unsigned(result.money))),
                  quote,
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
