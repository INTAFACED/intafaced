import { Button } from '@intafaced/ui/lit';
import { useAppProduct } from '@intafaced/ui/product';
import { lazyPart } from '../../../../shared/lazy-room';
import { parseAmount } from '../../../../shared/money';
import { holdInView } from '../../../../shared/hold-in-view';
import { useWhenSet } from '../../../../shared/outside';
import type { VenueFill, VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import { saidBy } from '../../venue/last-said';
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
import { useOrderTypedBeforeWallet } from './access-draft';
const Blotter = lazyPart(() => import('./VenueBlotter').then((m) => ({ default: m.Blotter })));
const RecentOrders = lazyPart(() => import('./VenueBlotter').then((m) => ({ default: m.RecentOrders })));
export const preloadBlotter = () => Promise.all([Blotter.preload(), RecentOrders.preload()]);
import { VenueRiskRow, type VenueRiskRowProps } from './VenueRiskRow';
import type { DeskEvents } from './desk-view';
import { NONE, nowOf } from './desk-layers';
import { OwnWait, TableComing } from './OwnWait';

export function basisIn(p: VenuePosition, fills: readonly VenueFill[], perps: readonly VenueMarket[], status: VenueUp) {
  return feeBasis(
    p,
    fills,
    perps.find((m) => m.symbol === p.symbol),
    status,
  );
}

export type AccountRowBase = Omit<VenueRiskRowProps, 'positions' | 'orders' | 'ordersRead' | 'quiet' | 'netAt' | 'whyUnknown'>;

export function AccountRow(base: AccountRowBase) {
  const now = nowOf(useVenueAccount(base.owner, { positions: true }));
  const basisOf = (p: VenuePosition) => basisIn(p, now.fills, base.perps, base.status);
  return (
    <VenueRiskRow
      {...base}
      positions={now.positionsAnswered ? now.positions : null}
      orders={now.orders}
      ordersRead={now.ordersRead}
      quiet={now.quiet}
      netAt={(p, price, slice) => netAt(p, price, basisOf(p), slice)}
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
  useOrderTypedBeforeWallet(props.owner, { venue: props.status.venue, symbol: props.market.symbol });
  return <Ticket {...props} account={useVenueAccount(props.owner, { positions: true })} />;
}

export function BlotterRead(props: Omit<React.ComponentProps<typeof Blotter>, 'account'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  const venueName = props.status.venue.displayName;
  return (
    <OwnWait reading={<TableComing of={props.only ?? 'positions'} titled={!props.only} venueName={venueName} />}>
      <Blotter {...props} account={account} />
    </OwnWait>
  );
}

export function RecentOrdersRead(props: Omit<React.ComponentProps<typeof RecentOrders>, 'fills'>) {
  const account = useVenueAccount(props.owner, { positions: true });
  const reading = props.panel ? <TableComing of="orders" venueName={props.panel.venueName} /> : null;
  return (
    <OwnWait reading={reading}>
      <RecentOrders {...props} fills={saidBy(account.fills).data?.value ?? null} />
    </OwnWait>
  );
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
  const desktop = useAppProduct() === 'desktop';
  const said = saidBy(balances);
  return (
    <>
      <ReadProblem failure={balances.failure} venueName={status.venue.displayName} kept={said.data !== null} />
      <BalancesPanel balances={said.data} quiet={said.quiet} hidden={hidden} folded={desktop} />
      <VenueCollateral market={market} venueName={status.venue.displayName} balances={balances.data} />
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
