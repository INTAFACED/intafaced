import { useState } from 'react';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { Select, ToggleChips } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../venue-api';
import type { SizeUnit } from './ticket-draft';
import { ticketEntryCopy } from './ticket-entry-copy';
import { futuresVenueCopy } from './venue-copy';

const PRECISION = 18;
const SHARES = ['10', '25', '50', '75', '100'] as const;

export function TicketSize({
  id,
  market,
  unit,
  typedIn,
  typed,
  shown,
  share,
  sharesReady,
  reduceOnly,
  readOnly,
  errorId,
  labels,
  places,
  onUnit,
  onType,
  onFocusChange,
}: {
  id: string;
  market: VenueMarket;
  unit: SizeUnit;
  typedIn: SizeUnit;
  typed: string;
  shown: Readonly<Record<SizeUnit, string>>;
  share: string | null;
  sharesReady: boolean;
  reduceOnly: boolean;
  readOnly: boolean;
  errorId: string | undefined;
  labels?: { size: string; share: string };
  places?: Readonly<Record<SizeUnit, number>>;
  onUnit: (unit: SizeUnit) => void;
  onType: (unit: SizeUnit, text: string) => void;
  onFocusChange: (inside: boolean) => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const e = ticketEntryCopy.useCopy().t;
  const [held, setHeld] = useState<{ unit: SizeUnit; text: string } | null>(null);
  const converted = held?.unit === unit ? held.text : shown[unit];
  const text = readOnly || typedIn !== unit ? converted : typed;
  const label =
    unit === 'share'
      ? (labels?.share ?? e(reduceOnly ? 'Size share reduce' : 'Size share'))
      : (labels?.size ?? t('Size', { asset: unit === 'quote' ? market.quoteAsset : market.baseAsset }));
  return (
    <>
      <div className="pdt-size" data-unit={unit}>
        <DecimalInput
          id={id}
          label={labels ? label : t('Size column')}
          aria-label={label}
          value={text}
          readOnly={readOnly}
          precision={places?.[unit] ?? PRECISION}
          tick={unit === 'base' ? market.lotSize : '1'}
          min={unit === 'base' ? market.lotSize : undefined}
          max={unit === 'share' ? '100' : undefined}
          steppers={false}
          data-testid="perps-ticket-size"
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId}
          onFocus={() => {
            onFocusChange(true);
            if (typedIn !== unit) setHeld({ unit, text: shown[unit] });
          }}
          onBlur={() => {
            onFocusChange(false);
            setHeld(null);
          }}
          onValueChange={(next) => {
            setHeld(null);
            onType(unit, next);
          }}
        />
        {readOnly ? null : (
          <Select
            label={t('Size in')}
            aria-label={t('Size in')}
            value={unit}
            options={[
              { value: 'base', label: market.baseAsset },
              { value: 'quote', label: market.quoteAsset },
              { value: 'share', label: e('Unit share') },
            ]}
            data-testid="perps-ticket-unit"
            onChange={(next) => onUnit(next === 'quote' || next === 'share' ? next : 'base')}
          />
        )}
      </div>
      {readOnly ? null : (
        <ToggleChips
          className="pdt-shares"
          oneTabStop
          disabled={!sharesReady}
          label={e(reduceOnly ? 'Share keys reduce' : 'Share keys')}
          options={SHARES.map((one) => ({ value: one, label: one === '100' ? e('Share all') : e('Share key', { share: one }) }))}
          value={SHARES.find((one) => one === share) ?? null}
          onChange={(next) => (next === null ? undefined : onType('share', next))}
        />
      )}
    </>
  );
}
