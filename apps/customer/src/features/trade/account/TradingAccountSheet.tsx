import { useState } from 'react';
import { createPortal } from 'react-dom';
import { coinName } from '@intafaced/contracts/coin-name';
import { Button, StateBlock } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { ScrollTable, Waiting } from '../../more';
import { needsVerification } from '../../../shared/api';
import { displayAmount } from '../../../shared/money';
import { levelName, uiCopy } from '../../../shared/ui-copy';
import { useSession } from '../../session';
import { usePolled } from '../../protocol';
import { isNotOffered, type VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { useVenueApi } from '../venue/VenueKit';
import { BalanceCoin } from '../venue/BalanceCoin';
import { AccountStrip, AccountWaiting } from './AccountStrip';
import { tradingAccountCopy } from './trading-account-copy';
import { AccountModePanel } from './AccountMode';
import { MarginModePanel } from './MarginMode';
import { percentOf } from '../positions/positions-math';
import { CrossCollateral, CrossPositions } from './CrossAccount';
import { TradingStatement } from './TradingStatement';
import { AccountCostsPane, AccountPositionsPane, AccountValuePane } from './AccountPanes';
import { MoveOut } from './MoveOut';
import { MoveIn, MOVE_AMOUNT_ID, MOVE_ASSET, MovesMade, Owned, useOwnMoves } from './MoveIn';
import { useSpendingSpaces } from './spending-spaces';
import { partnerFreeOf } from './move-route';
import { BANK_CARDS_LIST, BANK_CARDS_PARTNER_HELD } from '@intafaced/contracts/bank-cards-procedures';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';

const READ_EVERY_MS = 3_000;

type T = ReturnType<typeof tradingAccountCopy.useCopy>['t'];

export function TradingAccountSheet({ status, onClose }: { status: VenueUp; onClose: () => void }) {
  const { t } = tradingAccountCopy.useCopy();
  const { userId } = useSession();
  return (
    <Sheet open title={t('title')} description={t('lead')} onClose={onClose} closeLabel={t('close')} testId="trading-account-sheet">
      <div className="lt-stack">
        <p data-testid="liquidation-line">{t('liquidationLine')}</p>
        {!userId ? (
          <StateBlock
            kind="empty"
            title={t('signedOutTitle')}
            body={t('signedOutBody')}
            action={{ label: t('signIn'), href: `/login?redirect=${encodeURIComponent(location.pathname + location.search)}` }}
          />
        ) : !status.available ? (
          <StateBlock kind="refused" title={t('title')} body={t('venueOff')} />
        ) : (
          <Owned>{(owner) => <Room owner={owner} status={status} />}</Owned>
        )}
        <p className="lt-hint">{t('ledgerNote')}</p>
      </div>
    </Sheet>
  );
}

/** External: The same room outside the sheet, for the desktop records family: the balances in its panes, moving money in and out in its side pane. */
export function TradingAccountRoom({ status, side }: { status: VenueUp; side: HTMLElement | null }) {
  return <Owned fallback={<AccountWaiting />}>{(owner) => <Room owner={owner} status={status} records={{ side }} />}</Owned>;
}

interface Venue {
  readonly id: string | undefined;
  readonly name: string;
  readonly withdrawalChainId: number | null;
}

function venuesOf(status: VenueUp): Venue[] {
  const listed = (status.venues ?? []).filter((v): v is typeof v & { venueId: string } => v.venueId !== null);
  if (listed.length === 0) return [{ id: undefined, name: status.venue.displayName, withdrawalChainId: status.withdrawalChainId ?? null }];
  return listed.map((v) => ({ id: v.venueId, name: v.displayName ?? v.venueId, withdrawalChainId: v.withdrawalChainId ?? null }));
}

function AsOf({ iso, t }: { iso: string | null | undefined; t: T }) {
  const { timeZone } = usePreferences();
  if (!iso) return <span data-as-of="">{t('asOfUnknown')}</span>;
  return <span data-as-of={iso}>{t('asOf', { time: clockTime(iso, timeZone, { seconds: true }) })}</span>;
}

function Room({ owner, status, records }: { owner: string; status: VenueUp; records?: { side: HTMLElement | null } }) {
  const { t } = tradingAccountCopy.useCopy();
  const venues = venuesOf(status);
  const primary = venues[0]!;
  const [revision, setRevision] = useState(0);
  const spaces = useSpendingSpaces();
  const moves = useOwnMoves();
  const onMoved = () => {
    spaces.reload();
    setRevision((n) => n + 1);
  };
  const partner = (spaces.data ?? []).find((s) => s.heldAt)?.heldAt?.label ?? null;
  const primarySummary = useAccountSummary(owner, primary, revision);
  const openMoveIn = () => {
    const amount = document.getElementById(MOVE_AMOUNT_ID);
    amount?.scrollIntoView({ block: 'center' });
    amount?.focus();
  };
  if (records)
    return (
      <>
        <AccountStrip summary={primarySummary.data} spending={partnerFreeOf(spaces.data, MOVE_ASSET)} />
        <div className="rec-fill rec-account" data-revision={revision}>
          <p className="rec-note" data-testid="liquidation-line">
            {t('liquidationLine')}
          </p>
          <div className="rec-account-grid">
            <section className="rec-trading" aria-label="Trading" data-testid="group-trading">
              {venues.map((venue) => (
                <VenueAccount key={venue.id ?? 'venue'} owner={owner} venue={venue} revision={revision} onMoveIn={openMoveIn} panes />
              ))}
            </section>
            <div className="rec-spending">
              <AccountValuePane owner={owner} venueId={primary.id} venueName={primary.name} />
              <SpendingGroup revision={revision} spaces={spaces} />
              <TradingStatement status={status} owner={owner} />
              <AccountCostsPane owner={owner} venueId={primary.id} venueName={primary.name} />
            </div>
          </div>
          <p className="lt-hint rec-note">{t('ledgerNote')}</p>
        </div>
        {records.side
          ? createPortal(
              <>
                <div className="rec-moves">
                  <MoveIn
                    owner={owner}
                    venue={primary}
                    partner={partner}
                    spending={partnerFreeOf(spaces.data, MOVE_ASSET)}
                    moves={moves}
                    onMoved={onMoved}
                  />
                  <MoveOut owner={owner} venue={primary} summary={primarySummary.data?.value ?? null} partner={partner} onMoved={onMoved} />
                  <MovesMade moves={moves} />
                </div>
                <AccountPositionsPane owner={owner} venueId={primary.id} venueName={primary.name} />
              </>,
              records.side,
            )
          : null}
      </>
    );
  return (
    <>
      <MoveIn
        owner={owner}
        venue={primary}
        partner={partner}
        spending={partnerFreeOf(spaces.data, MOVE_ASSET)}
        moves={moves}
        onMoved={onMoved}
      />
      <div className="lt-grid" data-revision={revision}>
        <section className="lt-stack" aria-label="Trading" data-testid="group-trading">
          {venues.map((venue) => (
            <VenueAccount key={venue.id ?? 'venue'} owner={owner} venue={venue} revision={revision} onMoveIn={openMoveIn} />
          ))}
          <TradingStatement status={status} owner={owner} />
        </section>
        <SpendingGroup revision={revision} spaces={spaces} />
      </div>
      <MoveOut owner={owner} venue={primary} summary={primarySummary.data?.value ?? null} partner={partner} onMoved={onMoved} />
      <MovesMade moves={moves} />
    </>
  );
}

function VenueAccount({
  owner,
  venue,
  revision,
  onMoveIn,
  panes = false,
}: {
  owner: string;
  venue: Venue;
  revision: number;
  onMoveIn: () => void;
  panes?: boolean;
}) {
  const { t } = tradingAccountCopy.useCopy();
  const api = useVenueApi();
  const balances = usePolled(
    (signal) => api.balances(owner, signal, undefined, venue.id),
    `trading:${owner}:${venue.id ?? ''}:${revision}`,
    VENUE_POLL_MS,
  );
  const rows = balances.data?.value ?? null;
  const summary = useAccountSummary(owner, venue, revision);
  const book = (
    <>
      <h2>{t('tradingTitle')}</h2>
      <p className="lt-hint" data-testid="trading-source">
        {t('tradingSource', { venue: venue.name })} · <AsOf iso={balances.data?.asOf} t={t} />
      </p>
      {balances.failure && !balances.data ? (
        <p className="lt-refusal" role="alert">
          {t('readFailed', { detail: balances.failure.message })}
        </p>
      ) : rows === null ? (
        <Waiting label={t('tradingTitle')} />
      ) : rows.length === 0 ? (
        <p data-testid="trading-empty">{t('tradingEmpty')}</p>
      ) : (
        <ScrollTable label={t('tradingTitle')} headers={[t('hAsset'), t('hFree'), t('hLocked'), t('hTotal')]}>
          {rows.map((b) => (
            <tr key={b.asset} data-asset={b.asset}>
              <td>
                <BalanceCoin asset={b.asset} />
              </td>
              <td className="lt-mono" data-cell="free">
                {displayAmount(b.free, 2)}
              </td>
              <td className="lt-mono" data-cell="locked">
                {displayAmount(b.locked, 2)}
              </td>
              <td className="lt-mono" data-cell="total">
                {displayAmount(b.total, 2)}
              </td>
            </tr>
          ))}
        </ScrollTable>
      )}
    </>
  );
  const modes = (
    <>
      <AccountModePanel owner={owner} venue={venue} balances={rows} onChanged={balances.reload} />
      <MarginModePanel owner={owner} summary={summary.data} venue={venue} onChanged={summary.reload} />
      <FreeMargin summary={summary} venue={venue} />
      <CrossCollateral summary={summary.data} venue={venue} />
      <CrossMargin owner={owner} summary={summary} venue={venue} revision={revision} onMoveIn={onMoveIn} />
      <Liquidations owner={owner} venue={venue} revision={revision} />
    </>
  );
  return (
    <div data-testid="trading-venue" data-venue={venue.name} className={panes ? 'rec-venue' : undefined}>
      {panes ? (
        <>
          <div>{book}</div>
          <div className="rec-body">{modes}</div>
        </>
      ) : (
        <>
          {book}
          {modes}
        </>
      )}
    </div>
  );
}

function CrossMargin({
  owner,
  summary,
  venue,
  revision,
  onMoveIn,
}: {
  owner: string;
  summary: ReturnType<typeof useAccountSummary>;
  venue: Venue;
  revision: number;
  onMoveIn: () => void;
}) {
  const { t } = tradingAccountCopy.useCopy();
  const s = summary.data?.value ?? null;
  const cross = s?.cross ?? null;
  if (!s || !cross) return null;
  return (
    <div className="lt-stack" data-testid="cross-margin" data-state={cross.state}>
      {cross.state === 'margin_call' ? (
        <div role="alert" className="lt-refusal" data-testid="margin-call">
          <p>{t('marginCall', { venue: venue.name })}</p>
          <Button onClick={onMoveIn}>{t('marginCallAction')}</Button>
        </div>
      ) : null}
      <h3>{t('crossTitle')}</h3>
      <p className="lt-hint">
        {t('tradingSource', { venue: venue.name })} · <AsOf iso={summary.data?.asOf} t={t} />
      </p>
      <dl className="lt-kv">
        <CrossLine name="equity" label={t('crossEquity')} value={`${cross.equity} ${coinName(s.asset)}`} />
        <CrossLine name="maintenance" label={t('crossMaintenance')} value={`${cross.maintenanceMargin} ${coinName(s.asset)}`} />
        <CrossLine
          name="ratio"
          label={t('crossRatio')}
          value={cross.marginRatio.known ? `${percentOf(cross.marginRatio.value)}%` : t('notReported')}
          raw={cross.marginRatio.known ? cross.marginRatio.value : ''}
        />
        <CrossLine name="liquidation" label={t('crossLiquidation')} value={`${cross.liquidationEquity} ${coinName(s.asset)}`} />
      </dl>
      <p className="lt-hint" data-line="cross-rule">
        {cross.rule}
      </p>
      <CrossPositions owner={owner} venue={venue} asset={s.asset} revision={revision} />
    </div>
  );
}

function FreeMargin({ summary, venue }: { summary: ReturnType<typeof useAccountSummary>; venue: Venue }) {
  const { t } = tradingAccountCopy.useCopy();
  const s = summary.data?.value ?? null;
  if (!s) return null;
  return (
    <p data-testid="free-margin" data-value={s.free}>
      {t('freeMargin', { amount: s.free, asset: coinName(s.asset), venue: venue.name })} · <AsOf iso={summary.data?.asOf} t={t} />
    </p>
  );
}

function useAccountSummary(owner: string, venue: Venue, revision: number) {
  const api = useVenueApi();
  return usePolled(
    (signal) => api.accountSummary(owner, signal, venue.id),
    `trading:summary:${owner}:${venue.id ?? ''}:${revision}`,
    VENUE_POLL_MS,
  );
}

function CrossLine({ name, label, value, raw }: { name: string; label: string; value: string; raw?: string }) {
  return (
    <div data-line={name} data-value={raw ?? value.split(' ')[0]}>
      <dt>{label}</dt>
      <dd className="lt-mono">{value}</dd>
    </div>
  );
}

function Liquidations({ owner, venue, revision }: { owner: string; venue: Venue; revision: number }) {
  const { t } = tradingAccountCopy.useCopy();
  const api = useVenueApi();
  const read = usePolled(
    (signal) => api.liquidations(owner, signal, venue.id),
    `trading:liquidations:${owner}:${venue.id ?? ''}:${revision}`,
    VENUE_POLL_MS,
  );
  if (!read.data)
    return read.failure && !isNotOffered(read.failure) ? (
      <p className="lt-refusal" role="alert" data-testid="trading-liquidations-unread">
        {t('liquidationsTitle')}: {t('readFailed', { detail: read.failure.message })}
      </p>
    ) : null;
  const parts = read.data.value.flatMap((l) => l.parts.map((part) => ({ l, part })));
  if (parts.length === 0) return null;
  return (
    <div data-testid="trading-liquidations">
      <h3>{t('liquidationsTitle')}</h3>
      <p className="lt-hint">
        {t('liquidationsSource', { venue: venue.name })} · <AsOf iso={read.data.asOf} t={t} />
      </p>
      <ScrollTable label={t('liquidationsTitle')} headers={[t('hMarket'), t('hSize'), t('hPrice'), t('hFee'), t('hVenueId')]}>
        {parts.map(({ l, part }) => (
          <tr key={part.partId} data-part={part.partId} data-liquidation={l.liquidationId}>
            <td>
              {l.symbol} · {t(l.side === 'long' ? 'sideLong' : 'sideShort')}
            </td>
            <td className="lt-mono" data-cell="size">
              {part.size}
            </td>
            <td className="lt-mono" data-cell="price">
              {part.price}
            </td>
            <td className="lt-mono" data-cell="fee">
              {part.fee} {part.feeAsset}
            </td>
            <td data-cell="id">{part.partId}</td>
          </tr>
        ))}
      </ScrollTable>
    </div>
  );
}

function SpendingGroup({ revision, spaces }: { revision: number; spaces: ReturnType<typeof useSpendingSpaces> }) {
  const { t } = tradingAccountCopy.useCopy();
  const ui = uiCopy.useCopy().t;
  const { api, userId } = useSession();
  const cards = usePolled(
    async (signal) => {
      const listed = await api.call(BANK_CARDS_LIST, { limit: 50 }, { signal });
      if (!listed.ok) return listed;
      const open = listed.data.filter((c) => c.status !== 'closed');
      const held = await Promise.all(
        open.map(async (card) => {
          const read = await api.call(BANK_CARDS_PARTNER_HELD, { cardId: card.id, limit: 1 }, { signal });
          return { card, held: read.ok ? read.data : null };
        }),
      );
      return { ok: true as const, data: held };
    },
    `spending:cards:${userId}:${revision}`,
    READ_EVERY_MS,
  );
  const held = (spaces.data ?? []).filter((s) => s.heldAt);
  const partner = held[0]?.heldAt?.label ?? null;
  const gap = spaces.failure?.messageCopy?.gap;
  return (
    <section className="lt-stack" aria-label="Spending" data-testid="group-spending">
      <h2>{t('spendingTitle')}</h2>
      {spaces.failure && !spaces.data && needsVerification(spaces.failure.code, spaces.failure.message) ? (
        <p className="lt-hint" data-testid="spending-unopened">
          {gap ? t('spendingNeedsLevel', { level: levelName(ui, gap.needs) }) : t('spendingUnopened')}
        </p>
      ) : spaces.failure && !spaces.data ? (
        <p className="lt-refusal" role="alert">
          {t('spendingUnread')}
        </p>
      ) : !spaces.data ? (
        <Waiting label={t('spendingTitle')} />
      ) : held.length === 0 ? (
        <p className="lt-hint">{t('spendingNone')}</p>
      ) : (
        <>
          <p className="lt-hint" data-testid="spending-source">
            {t('spendingSource', { partner: partner ?? '' })} · <AsOf iso={held[0]?.heldAt?.asOf} t={t} />
          </p>
          <ScrollTable label={t('spendingTitle')} headers={[t('hAccount'), t('hBalance')]}>
            {held.map((space) => (
              <tr key={space.id} data-space={space.kind === 'primary' ? `main:${space.assetId}` : space.id}>
                <td>{space.kind === 'primary' ? t('mainAccount', { asset: space.assetId }) : space.name}</td>
                <td className="lt-mono" data-cell="balance">
                  {displayAmount(space.balance, 2)} {space.assetId}
                </td>
              </tr>
            ))}
          </ScrollTable>
          <ul className="lt-stack">
            {(cards.data ?? []).map(({ card, held: figures }) => (
              <li key={card.id} data-card={card.id} data-testid="spending-card">
                {figures?.figures?.available
                  ? t('cardLine', {
                      last4: card.panTail,
                      amount: displayAmount(figures.figures.available, 2),
                      asset: figures.figures.assetId,
                      partner: partner ?? '',
                    })
                  : t('cardLineUnknown', { last4: card.panTail })}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
