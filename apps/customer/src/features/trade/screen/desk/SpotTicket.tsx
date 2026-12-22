import { useState, type ReactNode, type Ref } from 'react';
import { DateInput } from '@intafaced/ui/lit';
import { TabPanel, Tabs } from '@intafaced/ui/lit/templates';
import type { SpotConditionalKind, VenueMarket, VenueUp } from '../../venue-api';
import { SessionOffer } from '../../venue/SessionOffer';
import { deskCopy } from './copy';
import { SpotTicketHead } from './SpotTicketParts';
import { expiryIsFuture, expiryOf } from './tif';
import type { StandingOrder } from '../perps/ticket-defaults';
import type { useSpotDefaults } from './use-spot-defaults';
import { spotVenueCopy } from './venue-copy';
import type { VenueOrderType, VenueSide } from './venue-desk';
import { VenueConditionalOrders } from './VenueConditionalOrders';
import { NotOfferedLine, NotOfferedTypes, TicketSideSwitch, VenueSelfTradeSelect, VenueTifSelect } from './VenueOrderOptions';
import { VenueSideForm, type TicketHandle } from './VenueSideForm';

type FormFacts = Omit<
  Parameters<typeof VenueSideForm>[0],
  'side' | 'type' | 'tif' | 'expireAt' | 'market' | 'status' | 'owner' | 'worst' | 'sizeUnit' | 'handle' | 'hidden' | 'desk'
>;

export interface SpotTicketState {
  readonly side: VenueSide;
  readonly type: VenueOrderType;
  readonly conditional: SpotConditionalKind | null;
}

export function SpotTicket({
  desktop,
  market,
  status,
  owner,
  state: { side, type, conditional },
  onState,
  offered,
  marketOff,
  free,
  defaults: { tif, setTif, sizeUnit },
  standing,
  onTyped,
  worstOf,
  handles,
  maintenance,
  facts,
}: {
  desktop: boolean;
  market: VenueMarket;
  status: VenueUp;
  owner: string | null;
  state: SpotTicketState;
  onState: (change: Partial<SpotTicketState>) => void;
  offered: readonly VenueOrderType[];
  marketOff: string | null;
  free: Record<VenueSide, string | null>;
  defaults: ReturnType<typeof useSpotDefaults>;
  standing: StandingOrder;
  onTyped: () => void;
  worstOf: (side: VenueSide) => string | null;
  handles: Record<VenueSide, Ref<TicketHandle>>;
  maintenance: ReactNode;
  facts: FormFacts;
}) {
  const { t } = spotVenueCopy.useCopy();
  const d = deskCopy.useCopy().t;
  const [expiry, setExpiry] = useState('');
  const expireAt = tif === 'GTD' && expiryIsFuture(expiry, Date.now()) ? expiryOf(expiry) : null;
  const limit = type === 'limit';
  const timing = (
    <>
      {limit ? <VenueTifSelect market={market} tif={tif} onTif={setTif} /> : null}
      {limit && tif === 'GTD' ? (
        <label className="lt-field">
          <span>{t('Expires')}</span>
          <DateInput
            type="datetime-local"
            value={expiry}
            onChange={(event) => setExpiry(event.target.value)}
            aria-label={t('Expires')}
            aria-invalid={expiry !== '' && expireAt === null}
          />
          {expiry !== '' && expireAt === null ? (
            <span className="lt-note lt-note-bad" role="note">
              {t('Expiry past')}
            </span>
          ) : null}
        </label>
      ) : null}
    </>
  );
  const formOf = (one: VenueSide) => ({
    ...facts,
    side: one,
    type,
    tif: limit ? tif : ('GTC' as const),
    expireAt,
    market,
    status,
    owner,
    worst: limit ? null : worstOf(one),
    sizeUnit,
  });
  if (desktop) {
    const head = (
      <>
        {maintenance}
        <SpotTicketHead
          market={market}
          side={side}
          onSide={(next) => onState({ side: next })}
          type={conditional ?? type}
          onType={(next) => onState(next === 'limit' || next === 'market' ? { type: next, conditional: null } : { conditional: next })}
          offered={offered}
          stops={owner !== null}
          marketOff={marketOff}
          held={free.sell}
        />
      </>
    );
    return (
      <div data-testid="dk-order" className="spot-ticket">
        <SessionOffer />
        {conditional && owner ? (
          <VenueConditionalOrders
            key={`${owner}:${market.symbol}:${conditional}`}
            market={market}
            owner={owner}
            venueName={status.venue.displayName}
            desk={{ head, kind: conditional, side, free: free[side] }}
          />
        ) : (
          <VenueSideForm
            key={`${owner ?? ''}:${market.symbol}`}
            {...formOf(side)}
            handle={handles[side]}
            desk={{
              head,
              timing,
              more: (
                <>
                  <VenueSelfTradeSelect market={market} />
                  <NotOfferedLine market={market} />
                </>
              ),
              standing,
              onTyped,
            }}
          />
        )}
      </div>
    );
  }
  return (
    <div className="lt-stack">
      <div data-testid="dk-order" className="lt-panel">
        {maintenance}
        <TicketSideSwitch side={side} onSide={(next) => onState({ side: next })} />
        <div className="lt-panel-head">
          <Tabs
            id="venue-type"
            label={t('Order type')}
            items={offered.map((x) => ({ value: x, label: x === 'limit' ? d('Limit') : d('Market') }))}
            value={type}
            onChange={(value) => onState({ type: value === 'market' ? 'market' : 'limit' })}
          />
          <NotOfferedTypes market={market} marketDisabledReason={marketOff} />
        </div>
        <div className="lt-row">
          {timing}
          <VenueSelfTradeSelect market={market} />
        </div>
        <TabPanel id="venue-type" value={type} current={type}>
          <div className="lt-stack">
            {(['buy', 'sell'] as const).map((one) => (
              <VenueSideForm key={`${one}:${owner ?? ''}:${market.symbol}`} {...formOf(one)} hidden={one !== side} handle={handles[one]} />
            ))}
          </div>
        </TabPanel>
      </div>
      <VenueConditionalOrders market={market} owner={owner} venueName={status.venue.displayName} />
    </div>
  );
}
