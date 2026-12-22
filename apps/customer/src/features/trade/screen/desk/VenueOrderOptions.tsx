import type { VenueMarket, VenueSelfTradeMode } from '../../venue-api';
import { word } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { Button, Segmented } from '@intafaced/ui/lit';
import { ListSelect } from '@intafaced/ui/lit/templates';
import { spotVenueCopy } from './venue-copy';
import {
  OTHER_ORDER_TYPES,
  SELF_TRADE_MODES,
  TIME_IN_FORCE_NAMES,
  deskTif,
  offeredTif,
  venueSelfTrade,
  type DeskTif,
  type TimeInForceName,
} from './venue-desk';

export function NotOfferedTypes({ market, marketDisabledReason = null }: { market: VenueMarket; marketDisabledReason?: string | null }) {
  const { t } = spotVenueCopy.useCopy();
  const missing = OTHER_ORDER_TYPES.filter((x) => !market.orderTypes.includes(x));
  if (missing.length === 0 && !marketDisabledReason) return null;
  return (
    <div role="group" aria-label={t('Order types more')} data-testid="venue-order-types" className="lt-row">
      {marketDisabledReason ? (
        <Button tone="secondary" size="sm" disabled aria-disabled="true" data-testid="dk-type-off-market" data-not-offered="market">
          {t('Market')}: {marketDisabledReason}
        </Button>
      ) : null}
      <NotOfferedChips types={missing} />
    </div>
  );
}

export function NotOfferedLine({ market }: { market: VenueMarket }) {
  const missing = OTHER_ORDER_TYPES.filter((x) => !market.orderTypes.includes(x));
  return (
    <div data-testid="venue-types-not-offered">
      <NotOfferedChips types={missing} />
    </div>
  );
}

function NotOfferedChips({ types }: { types: readonly string[] }) {
  const v = venueCopy.useCopy().t;
  if (types.length === 0) return null;
  return (
    <span className="xd-not-offered">
      <span aria-hidden="true">{v('Not offered list')}</span>
      {types.map((x) => (
        <Button
          key={x}
          tone="quiet"
          size="sm"
          disabled
          aria-disabled="true"
          aria-label={`${word(v, 'type', x)}: ${v('Not offered')}`}
          data-not-offered={x}
        >
          {word(v, 'type', x)}
          <span data-sr-only>: {v('Not offered')}</span>
        </Button>
      ))}
    </span>
  );
}

function tifLabel(v: ReturnType<typeof venueCopy.useCopy>['t'], engine: string, market: VenueMarket, name: TimeInForceName): string {
  const shown = word(v, 'tif', name);
  if (offeredTif(market, name)) return shown;
  return deskTif(market, name) ? `${shown} · ${engine}` : `${shown} · ${v('Not offered')}`;
}

export function VenueTifSelect({ market, tif, onTif }: { market: VenueMarket; tif: DeskTif; onTif: (next: DeskTif) => void }) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  return (
    <div className="lt-field" data-testid="venue-tif">
      <span className="lt-label" id="venue-tif-label">
        {t('Time in force')}
      </span>
      <ListSelect
        size="sm"
        labelledBy="venue-tif-label"
        value={tif}
        onChange={(next) => {
          const offered = deskTif(market, next as TimeInForceName);
          if (offered && offered !== tif) onTif(offered);
        }}
        options={TIME_IN_FORCE_NAMES.map((name) => ({
          value: name,
          label: tifLabel(v, t('Tif engine'), market, name),
          disabled: deskTif(market, name) === null,
          data: { 'data-tif': name },
        }))}
      />
    </div>
  );
}

export function VenueSelfTradeSelect({ market }: { market: VenueMarket }) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const rule = venueSelfTrade(market);
  const label = (mode: VenueSelfTradeMode) =>
    mode === rule ? word(v, 'stp', mode) : `${word(v, 'stp', mode)} · ${rule === null ? v('Not published') : v('Not offered')}`;
  return (
    <div className="lt-field" data-testid="venue-self-trade">
      <span className="lt-label" id="venue-stp-label">
        {t('Self trade')}
      </span>
      <ListSelect
        size="sm"
        labelledBy="venue-stp-label"
        describedBy="venue-stp-note"
        value={rule ?? ''}
        placeholder={v('Not published')}
        options={SELF_TRADE_MODES.map((mode) => ({
          value: mode,
          label: label(mode),
          disabled: mode !== rule,
          data: { 'data-mode': mode },
        }))}
      />
      <span className="lt-note" id="venue-stp-note">
        {t('Self trade note')}
      </span>
    </div>
  );
}

export function UnitFlag({
  unit,
  base,
  quote,
  onUnit,
}: {
  unit: 'base' | 'quote';
  base: string;
  quote: string;
  onUnit: (next: 'base' | 'quote') => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  return (
    <div role="group" aria-label={t('Amount in')} className="lt-row" data-testid="venue-unit">
      {(['base', 'quote'] as const).map((x) => (
        <Button
          key={x}
          type="button"
          size="sm"
          tone={unit === x ? 'primary' : 'secondary'}
          aria-pressed={unit === x}
          onClick={() => onUnit(x)}
        >
          {x === 'base' ? base : quote}
        </Button>
      ))}
    </div>
  );
}

export function TicketSideSwitch({ side, onSide }: { side: 'buy' | 'sell'; onSide: (side: 'buy' | 'sell') => void }) {
  const { t } = spotVenueCopy.useCopy();
  return (
    <Segmented
      label={t('Ticket side')}
      options={[
        { value: 'buy', label: t('Buy') },
        { value: 'sell', label: t('Sell') },
      ]}
      value={side}
      onChange={(value) => onSide(value === 'sell' ? 'sell' : 'buy')}
    />
  );
}
