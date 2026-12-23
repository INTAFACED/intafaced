import { useState } from 'react';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { Select, ToggleChips } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../venue-api';
import { displayAmount } from '../../../../shared/money';
import type { TicketSizeKeys } from '../perps/ticket-defaults';
import type { SizeUnit } from './ticket-draft';
import { ticketEntryCopy } from './ticket-entry-copy';
import { futuresVenueCopy } from './venue-copy';
import { deskName } from '../../venue/desk-name';

const PRECISION = 18;

export function TicketSize({
  id,
  market,
  unit,
  typedIn,
  typed,
  shown,
  share,
  keys,
  standing,
  sharesReady,
  reduceOnly,
  worked,
  errorId,
  saysId,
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
  keys: TicketSizeKeys;
  standing: boolean;
  sharesReady: boolean;
  reduceOnly: boolean;
  /** The size is worked out, not typed. Typing one takes its place. */
  worked: boolean;
  errorId: string | undefined;
  saysId: string;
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
  const text = worked || typedIn !== unit ? converted : typed;
  const label =
    unit === 'share'
      ? (labels?.share ?? e(reduceOnly ? 'Size share reduce' : 'Size share'))
      : (labels?.size ?? t('Size', { asset: unit === 'quote' ? market.quoteAsset : deskName(market.baseAsset) }));
  const pressed = keys.unit === 'share' ? share : typedIn === keys.unit ? typed : null;
  const keysIn = keys.unit === 'quote' ? market.quoteAsset : market.baseAsset;
  const keyName = (one: string) =>
    keys.unit === 'share'
      ? one === '100'
        ? e('Share all')
        : e('Share key', { share: one })
      : `${keys.unit === 'quote' ? '$' : ''}${displayAmount(one)}`;
  return (
    <>
      <div className="pdt-size" data-unit={unit} data-default={standing ? '' : undefined}>
        <DecimalInput
          id={id}
          label={label}
          value={text}
          precision={places?.[unit] ?? PRECISION}
          tick={unit === 'base' ? market.lotSize : '1'}
          min={unit === 'base' ? market.lotSize : undefined}
          max={unit === 'share' ? '100' : undefined}
          steppers={false}
          data-testid="perps-ticket-size"
          aria-invalid={errorId ? true : undefined}
          aria-describedby={errorId ?? (standing ? saysId : undefined)}
          onMouseUp={({ currentTarget: box }) => {
            if (standing && box.selectionStart === box.selectionEnd) box.select();
          }}
          onFocus={({ currentTarget: box }) => {
            if (standing) box.select();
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
        {worked ? null : (
          <Select
            label={t('Size in')}
            aria-label={t('Size in')}
            value={unit}
            options={[
              { value: 'base', label: deskName(market.baseAsset) },
              { value: 'quote', label: market.quoteAsset },
              { value: 'share', label: e('Unit share') },
            ]}
            data-testid="perps-ticket-unit"
            onChange={(next) => onUnit(next === 'quote' || next === 'share' ? next : 'base')}
          />
        )}
      </div>
      {worked ? null : (
        <ToggleChips
          className="pdt-shares"
          oneTabStop
          disabled={keys.unit === 'share' && !sharesReady}
          label={keys.unit === 'share' ? e(reduceOnly ? 'Share keys reduce' : 'Share keys') : e('Size keys', { unit: keysIn })}
          options={keys.amounts.map((one) => ({ value: one, label: keyName(one) }))}
          value={standing ? null : (keys.amounts.find((one) => one === pressed) ?? null)}
          onChange={(next) => (next === null ? undefined : onType(keys.unit, next))}
        />
      )}
    </>
  );
}
