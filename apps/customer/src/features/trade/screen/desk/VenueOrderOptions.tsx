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

// The venue spot desk's order options (J-cex-spot-03): every order type, time in force and self-trade rule the desk
// names, each the venue offers on the market pickable, the rest listed disabled with "not offered by this venue". A
// disabled choice signs and sends nothing: it can't be picked. Good till date, which the venue lacks, is run by
// INTAFACED instead, by the owner's choice, and says so.

/** The order types beside limit and market (plus market itself when limited) that the venue does not offer, disabled. */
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

/**
 * The order types the venue does not offer, on one quiet line for both desks: "Not offered by this venue: Stop · Take
 * profit". Each stays a disabled button whose name says it in full ("Stop: not offered by this venue").
 */
function NotOfferedChips({ types }: { types: readonly string[] }) {
  const v = venueCopy.useCopy().t;
  if (types.length === 0) return null;
  return (
    <span className="xd-not-offered">
      <span aria-hidden="true">{v('Not offered list')}</span>
      {types.map((x) => (
        // The full name is the button's label ("Stop: not offered by this venue"); the line's lead says the rest once. A
        // visually hidden span would join the name with a space before its colon.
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
          {/* The full words stay in the button's text for find-in-page and the tests that read it; aria-label gives the same
              words as its name, without the space a hidden span's text puts before the colon. */}
          <span data-sr-only>: {v('Not offered')}</span>
        </Button>
      ))}
    </span>
  );
}

/**
 * A label for a time in force: its name; "run by INTAFACED" where our engine runs it in the venue's place; "not offered
 * by this venue" where neither does.
 */
function tifLabel(v: ReturnType<typeof venueCopy.useCopy>['t'], engine: string, market: VenueMarket, name: TimeInForceName): string {
  const shown = word(v, 'tif', name);
  if (offeredTif(market, name)) return shown;
  return deskTif(market, name) ? `${shown} · ${engine}` : `${shown} · ${v('Not offered')}`;
}

/** Time in force for a limit order, picked once for both tickets. */
export function VenueTifSelect({
  market,
  tif,
  onTif,
  onUnoffered,
}: {
  market: VenueMarket;
  tif: DeskTif;
  onTif: (next: DeskTif) => void;
  onUnoffered?: (name: TimeInForceName) => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  return (
    <div
      className="lt-field"
      data-testid="venue-tif"
      onClick={(event) => {
        const name = (event.target as HTMLElement).closest('[data-tif]')?.getAttribute('data-tif') as TimeInForceName | undefined;
        if (name && deskTif(market, name) === null) onUnoffered?.(name);
      }}
    >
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

/** What an order does when it would meet the person's own resting order: the venue's own rule, the others disabled. */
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

/** Which field the person types the order's size in: the base asset (Amount) or the quote asset (Total or Spend). */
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

/** The ticket's side, as the perps ticket's Long and Short: one side's form shown at a time. */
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
