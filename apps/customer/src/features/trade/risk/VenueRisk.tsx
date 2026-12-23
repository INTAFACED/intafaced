import { useState } from 'react';
import { Button, Checkbox } from '@intafaced/ui/lit';
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import { usePolled } from '../../protocol';
import { Section, Waiting } from '../../more';
import { displayAmount } from '../../../shared/money';
import { heldRowId, useCloseMany, type HeldRow } from '../positions/close-many';
import { VenueCancelMany } from '../screen/desk/VenueOrderChanges';
import type { VenueMode } from '../use-venue-mode';
import type { VenueMarket, VenuePosition, VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { DeskSessionLine, DeskSessionProvider } from '../venue/VenueSession';
import { VenueFrame } from '../venue/volt/VoltVenue';
import { WalletBar, useOwner, useVenueActions, useVenueApi, type RunAction } from '../venue/VenueKit';
import { openVenuePositions, summariseVenueOrders } from './risk-model';
import { riskCopy } from './risk-copy';
import { OtherSections, type T } from './risk-parts';
import { deskName } from '../venue/desk-name';

export function VenueRisk({ mode }: { mode: Extract<VenueMode, { mode: 'on' }> }) {
  const { t } = riskCopy.useCopy();
  const status = mode.status;
  if (!status.available) return null;
  return (
    <VenueFrame mode={mode}>
      <MonitorTemplate
        title={t('title')}
        description={t('venueLead')}
        state={{ kind: 'ready' }}
        mode="pro"
        figures={[]}
        actions={
          <div className="lt-stack">
            <WalletBar />
          </div>
        }
        explain={<p className="lt-hint">{t('explain')}</p>}
        panels={
          <div className="lt-stack">
            <Owned status={status} t={t} />
            <OtherSections t={t} />
          </div>
        }
      />
    </VenueFrame>
  );
}

function Owned({ status, t }: { status: VenueUp; t: T }) {
  const owner = useOwner();
  if (!owner)
    return (
      <Section title={t('exposure')}>
        <p data-testid="risk-venue-connect">{t('venueConnect')}</p>
      </Section>
    );
  return (
    <DeskSessionProvider owner={owner} status={status}>
      <DeskSessionLine />
      <Account owner={owner} status={status} t={t} />
    </DeskSessionProvider>
  );
}

const EVERY_ORDER = { kind: 'all' } as const;

function Account({ owner, status, t }: { owner: string; status: VenueUp; t: T }) {
  const venue = useVenueApi();
  const { run } = useVenueActions(owner);
  const [cancelling, setCancelling] = useState(false);
  const orders = usePolled((signal) => venue.openOrders(owner, signal), `risk-venue-orders:${owner}`, VENUE_POLL_MS);
  const positions = usePolled((signal) => venue.positions(owner, signal), `risk-venue-positions:${owner}`, VENUE_POLL_MS);
  const markets = usePolled((signal) => venue.markets(signal), 'risk-venue-markets', VENUE_POLL_MS);
  const summary = orders.data && !orders.failure ? summariseVenueOrders(orders.data.value) : null;
  const live = positions.data && !positions.failure ? openVenuePositions(positions.data.value) : null;
  const futuresOff = markets.data ? !markets.data.value.some((m) => m.kind === 'perpetual') : false;
  const cancelsMany = (status.cancelsPerAction ?? 0) >= 1;
  const reload = () => {
    orders.reload();
    positions.reload();
  };

  return (
    <>
      <Section title={t('exposure')}>
        <h3>{t('ordersHeading')}</h3>
        {summary === null ? (
          orders.failure ? (
            <p role="alert">{t('venueOrdersUnread')}</p>
          ) : (
            <Waiting label={t('ordersLoading')} />
          )
        ) : summary.total === 0 ? (
          <p>{t('ordersNone')}</p>
        ) : (
          <>
            <p>{summary.total === 1 ? t('ordersCountOne') : t('ordersCount', { count: String(summary.total) })}</p>
            <ul className="lt-rows" data-testid="risk-orders-markets">
              {summary.markets.map((market) => (
                <li key={market.symbol}>{t('ordersMarket', { symbol: deskName(market.symbol), count: String(market.count) })}</li>
              ))}
            </ul>
          </>
        )}
        <h3>{t('positionsHeading')}</h3>
        {live === null ? (
          positions.failure ? (
            <p role="alert">{t('positionsUnread')}</p>
          ) : (
            <Waiting label={t('positionsLoading')} />
          )
        ) : (
          <p>
            {live.length === 0
              ? futuresOff
                ? t('positionsOff')
                : t('positionsNone')
              : live.length === 1
                ? t('positionsCountOne')
                : t('positionsCount', { count: String(live.length) })}
          </p>
        )}
      </Section>
      <Section title={t('cancelHeading')}>
        <p>{t('cancelLead')}</p>
        <Button tone="secondary" disabled={!summary?.total || !cancelsMany} onClick={() => setCancelling(true)}>
          {t('cancelButton')}
        </Button>
        {cancelsMany ? null : <p className="lt-hint">{t('cancelNoBatch')}</p>}
        {cancelling ? (
          <VenueCancelMany
            orders={orders.data?.value ?? []}
            market={null}
            markets={markets.data?.value ?? []}
            status={status}
            owner={owner}
            run={run}
            selected={[]}
            onDone={reload}
            asked={{ scope: EVERY_ORDER, onClose: () => setCancelling(false) }}
          />
        ) : null}
      </Section>
      <Section title={t('reduceHeading')}>
        <p>{t('reduceLead')}</p>
        {live === null ? (
          positions.failure ? (
            <p role="alert">{t('positionsUnread')}</p>
          ) : (
            <Waiting label={t('positionsLoading')} />
          )
        ) : (
          <Reduce
            owner={owner}
            venue={{ id: status.venue.id, name: status.venue.displayName }}
            positions={live}
            marketOf={(symbol) => markets.data?.value.find((m) => m.symbol === symbol)}
            run={run}
            onDone={reload}
            builder={status.builder}
            closeSlippageBps={status.closeSlippageBps ?? null}
            futuresOff={futuresOff}
            t={t}
          />
        )}
      </Section>
    </>
  );
}

function Reduce({
  owner,
  venue,
  positions,
  marketOf,
  run,
  onDone,
  builder,
  closeSlippageBps,
  futuresOff,
  t,
}: {
  owner: string;
  venue: HeldRow['venue'];
  positions: VenuePosition[];
  marketOf: (symbol: string) => VenueMarket | undefined;
  run: RunAction;
  onDone: () => void;
  builder: VenueUp['builder'];
  closeSlippageBps: number | null;
  futuresOff: boolean;
  t: T;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const rows = positions.map((position): HeldRow => ({ venue, position }));
  const chosen = rows.map(heldRowId).filter((id) => picked.has(id));
  const closes = useCloseMany({
    owner,
    run,
    deskVenueId: venue.id,
    venues: [venue],
    held: rows,
    marketOf: (_venueId, symbol) => marketOf(symbol),
    builder,
    closeSlippageBps,
    words: {
      title: t('venueCloseTitle'),
      lead: t('venueCloseIntro'),
      confirm: (count) => t('venueCloseConfirm', { count: String(count) }),
      back: t('venueCloseKeep'),
      none: t('positionsNone'),
      approve: (_venue, fee) => t('venueCloseApprove', { fee }),
    },
    testId: 'risk-venue-close',
    onDone,
  });
  const busy = closes.stage !== 'idle';
  function toggle(id: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  return (
    <>
      {rows.length === 0 ? (
        <p>{futuresOff ? t('positionsOff') : t('positionsNone')}</p>
      ) : (
        <>
          <ul className="lt-rows" data-testid="risk-venue-positions">
            {rows.map((row) => (
              <li key={heldRowId(row)} data-symbol={row.position.symbol}>
                <Checkbox checked={picked.has(heldRowId(row))} disabled={busy} onCheckedChange={() => toggle(heldRowId(row))}>
                  {t('positionRow', {
                    symbol: deskName(row.position.symbol),
                    side: t(row.position.side === 'long' ? 'sideLong' : 'sideShort'),
                    size: displayAmount(row.position.size),
                  })}
                </Checkbox>
              </li>
            ))}
          </ul>
          <div className="lt-actions">
            <Button tone="secondary" disabled={busy} onClick={() => setPicked(new Set(rows.map(heldRowId)))}>
              {t('reduceSelectAll')}
            </Button>
            <Button tone="secondary" disabled={busy || picked.size === 0} onClick={() => setPicked(new Set())}>
              {t('reduceSelectNone')}
            </Button>
            <span className="lt-hint" role="status">
              {t('reduceSelected', { count: String(chosen.length) })}
            </span>
          </div>
          <div className="lt-actions">
            <Button tone="primary" disabled={busy || chosen.length === 0} onClick={() => closes.open(chosen)}>
              {t('reduceButton')}
            </Button>
            {chosen.length === 0 ? <span className="lt-hint">{t('reduceNeedsSelection')}</span> : null}
          </div>
        </>
      )}
      {closes.view}
    </>
  );
}
