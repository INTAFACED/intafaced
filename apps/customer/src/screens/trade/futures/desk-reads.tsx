import { Button } from '@intafaced/ui/lit';
import { afterPrice } from '../../../shared/after-price';
import { parseAmount } from '../../../shared/money';
import { holdInView } from '../../../shared/hold-in-view';
import { useWhenSet } from '../../../shared/outside';
import type { VenueFill, VenueMarket, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import {
  BalancesPanel,
  ReadProblem,
  VENUE_POLL_MS,
  useTradingAddress,
  useVenueAccount,
  useVenueApi,
  type RunAction,
  type VenueAccount,
} from '../../../features/trade/venue/VenueKit';
import { BetaMoveQuestion } from '../../../app/BetaMoveQuestion';
import { futuresVenueCopy } from './venue-copy';
import { VenueRoutes } from './VenueRoutes';
import { VenueCollateral } from './VenueRisk';
import { feeBasis, netAt } from './exit-figures';
import { Suspense } from 'react';
import type { Ticket as TicketView } from './VenueTicket';
import type { Blotter as BlotterView, RecentOrders as RecentOrdersView } from './VenueBlotter';
import { lazyRoom } from '../../../shared/lazy-room';
import { VenueRiskRow, type VenueRiskRowProps } from './VenueRiskRow';
import type { DeskEvents } from './desk-view';
import { NONE, nowOf } from './desk-layers';

/** The ticket, the blotter and the recent orders load when the layout draws them: a phone opens on the chart. */
const Ticket = lazyRoom(afterPrice(() => import('./VenueTicket').then((m) => ({ default: m.Ticket }))));
const Blotter = lazyRoom(afterPrice(() => import('./VenueBlotter').then((m) => ({ default: m.Blotter }))));
const RecentOrders = lazyRoom(afterPrice(() => import('./VenueBlotter').then((m) => ({ default: m.RecentOrders }))));

/** A position's fee basis from the account's fills and the market it is on (J-derivatives-32). */
export function basisIn(p: VenuePosition, fills: readonly VenueFill[], perps: readonly VenueMarket[], status: VenueUp) {
  return feeBasis(
    p,
    fills,
    perps.find((m) => m.symbol === p.symbol),
    status,
  );
}

export type AccountRowBase = Omit<VenueRiskRowProps, 'positions' | 'orders' | 'netAt' | 'whyUnknown'>;

/**
 * The risk strip with the account's positions and orders read here, every stop and target in dollars
 * after the venue's fee and ours, from the venue's own figures (J-derivatives-32).
 */
export function AccountRow(base: AccountRowBase) {
  const now = nowOf(useVenueAccount(base.owner, { positions: true }));
  const basisOf = (p: VenuePosition) => basisIn(p, now.fills, base.perps, base.status);
  return (
    <VenueRiskRow
      {...base}
      positions={now.positionsAnswered ? now.positions : null}
      orders={now.orders}
      netAt={(p, price) => netAt(p, price, basisOf(p))}
      whyUnknown={(p) => {
        const basis = basisOf(p);
        return basis.ok ? null : basis.missing;
      }}
    />
  );
}

/** The market the address asked for is not listed: the notice, with a key to a position still held on it, read here. */
export function UnlistedNotice({ owner, unlisted, shown }: { owner: string | null; unlisted: string; shown: string }) {
  const { t } = futuresVenueCopy.useCopy();
  const { positions } = useVenueAccount(owner, { positions: true });
  const held = (positions.data?.value ?? NONE).find((p) => p.symbol === unlisted && parseAmount(p.size) !== 0n);
  const toPosition = () => {
    const row = held
      ? document.querySelector<HTMLElement>(`[data-testid="venue-positions"] tr[data-symbol="${CSS.escape(held.symbol)}"]`)
      : null;
    if (!row) return;
    holdInView(row);
    (row.querySelector<HTMLElement>('button:not([disabled])') ?? row).focus({ preventScroll: true });
  };
  return (
    <p className="lt-note lt-note-bad" role="alert" data-testid="venue-market-unlisted" data-symbol={unlisted}>
      {t('Market not listed', { gone: unlisted, shown })}{' '}
      {held ? (
        <Button tone="quiet" size="sm" data-testid="venue-market-unlisted-position" onClick={toPosition}>
          {t('Go to unlisted position', { symbol: held.symbol })}
        </Button>
      ) : null}
    </p>
  );
}

/** The order ticket, with the account's record read here. */
export function TicketRead(props: Omit<React.ComponentProps<typeof TicketView>, 'account'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  return (
    <Suspense fallback={null}>
      <Ticket {...props} account={account} />
    </Suspense>
  );
}

/** The positions, orders and history tabs, with the account's record read here. */
export function BlotterRead(props: Omit<React.ComponentProps<typeof BlotterView>, 'account'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  return (
    <Suspense fallback={null}>
      <Blotter {...props} account={account} />
    </Suspense>
  );
}

/** The wallet's last orders, with its fills read here. */
export function RecentOrdersRead(props: Omit<React.ComponentProps<typeof RecentOrdersView>, 'fills'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  return (
    <Suspense fallback={null}>
      <RecentOrders {...props} fills={account.fills.data?.value ?? null} />
    </Suspense>
  );
}

/** The balances under the ticket and the collateral they hold, with a balances read's refusal. */
export function TicketBalances({
  owner,
  market,
  status,
  hidden,
}: {
  owner: string;
  market: VenueMarket;
  status: VenueUp;
  hidden: boolean;
}) {
  const { balances } = useVenueAccount(owner, { positions: true });
  return (
    <>
      <ReadProblem failure={balances.failure} venueName={status.venue.displayName} />
      <BalancesPanel balances={balances.data} test={status.test} hidden={hidden} />
      <VenueCollateral market={market} venueName={status.venue.displayName} balances={balances.data} test={status.test} />
    </>
  );
}

/** Tells the desk's sounds of each new fills list the account's record reads; draws nothing. */
export function FillSounds({ owner, events }: { owner: string; events: DeskEvents }) {
  const { fills } = useVenueAccount(owner, { positions: true });
  useWhenSet(fills.data?.value ?? null, (list) => events.fills(owner, list));
  return null;
}

/**
 * The beta's closing question, once the trading wallet has closed a trade on the venue: a fill that closed or reduced a
 * position, the one kind the venue reports a realised P&L for (an opening fill's is null). Reading and answering it signs
 * nothing, so it is asked whichever network the wallet is on: with no wallet on the venue's network, the trading
 * wallet's own read-only reads decide.
 */
function BetaMoveWhenClosed({ account }: { account: Pick<VenueAccount, 'fills'> }) {
  const closed = (account.fills.data?.value ?? []).some((fill) => fill.realisedPnl !== null);
  return closed ? <BetaMoveQuestion /> : null;
}

export function BetaMoveFromReads({ owner }: { owner: string | null }) {
  const trading = useTradingAddress();
  const account = useVenueAccount(owner ?? trading, { positions: true });
  return <BetaMoveWhenClosed account={account} />;
}

/** The venues strip, with the leverage the person set on the primary venue for "set here" on the others (J-derivatives-28). */
export function PrimaryLeverageRoutes({
  symbol,
  owner,
  side,
  run,
}: {
  symbol: string;
  owner: string;
  side: 'buy' | 'sell';
  run: RunAction;
}) {
  const venue = useVenueApi();
  const lev = useVenueRead((signal) => venue.leverage(owner, symbol, signal), `lev:${owner}:${symbol}`, VENUE_POLL_MS);
  return <VenueRoutes symbol={symbol} owner={owner} side={side} run={run} leverage={lev.data?.value ?? null} />;
}
