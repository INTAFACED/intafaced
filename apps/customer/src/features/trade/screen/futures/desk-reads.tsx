import { Button } from '@intafaced/ui/lit';
import { lazyPart } from '../../../../shared/lazy-room';
import { parseAmount } from '../../../../shared/money';
import { holdInView } from '../../../../shared/hold-in-view';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueFill, VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import {
  BalancesPanel,
  ReadProblem,
  VENUE_POLL_MS,
  useTradingAddress,
  useVenueAccount,
  useVenueApi,
  type RunAction,
  type VenueAccount,
} from '../../venue/VenueKit';
import { BetaMoveQuestion } from '../../../../app/BetaMoveQuestion';
import { futuresVenueCopy } from './venue-copy';
import { VenueRoutes } from './VenueRoutes';
import { VenueCollateral } from './VenueRisk';
import { feeBasis, netAt } from './exit-figures';
import { Ticket } from './VenueTicket';
import { MarginStep, type LeverageDraft } from './MarginStep';
const Blotter = lazyPart(() => import('./VenueBlotter').then((m) => ({ default: m.Blotter })));
const RecentOrders = lazyPart(() => import('./VenueBlotter').then((m) => ({ default: m.RecentOrders })));
export const preloadBlotter = () => Promise.all([Blotter.preload(), RecentOrders.preload()]);
import { VenueRiskRow, type VenueRiskRowProps } from './VenueRiskRow';
import type { DeskEvents } from './desk-view';
import { NONE, nowOf } from './desk-layers';

export function basisIn(p: VenuePosition, fills: readonly VenueFill[], perps: readonly VenueMarket[], status: VenueUp) {
  return feeBasis(
    p,
    fills,
    perps.find((m) => m.symbol === p.symbol),
    status,
  );
}

export type AccountRowBase = Omit<VenueRiskRowProps, 'positions' | 'orders' | 'netAt' | 'whyUnknown'>;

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

export function TicketRead(props: Omit<React.ComponentProps<typeof Ticket>, 'account'>) {
  return <Ticket {...props} account={useVenueAccount(props.owner, { positions: true })} />;
}

export function TicketLeverage(props: Omit<React.ComponentProps<typeof MarginStep>, 'held' | 'disabled'> & { draft: LeverageDraft }) {
  const { positions } = useVenueAccount(props.owner, { positions: true });
  const held = positions.data?.value.some((p) => p.symbol === props.market.symbol) ?? false;
  return <MarginStep {...props} held={held} disabled={false} />;
}

export function BlotterRead(props: Omit<React.ComponentProps<typeof Blotter>, 'account'>) {
  return <Blotter {...props} account={useVenueAccount(props.owner, { positions: true })} />;
}

export function RecentOrdersRead(props: Omit<React.ComponentProps<typeof RecentOrders>, 'fills'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  return <RecentOrders {...props} fills={account.fills.data?.value ?? null} />;
}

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

export function FillSounds({ owner, events }: { owner: string; events: DeskEvents }) {
  const { fills } = useVenueAccount(owner, { positions: true });
  useWhenSet(fills.data?.value ?? null, (list) => events.fills(owner, list));
  return null;
}

function BetaMoveWhenClosed({ account }: { account: Pick<VenueAccount, 'fills'> }) {
  const closed = account.fills.data !== null && account.fills.data.value.some((fill) => fill.realisedPnl !== null);
  return closed ? <BetaMoveQuestion /> : null;
}

export function BetaMoveFromReads({ owner }: { owner: string | null }) {
  const trading = useTradingAddress();
  const account = useVenueAccount(owner ?? trading, { positions: true });
  return <BetaMoveWhenClosed account={account} />;
}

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
