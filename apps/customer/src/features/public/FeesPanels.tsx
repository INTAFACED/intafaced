import { coinName } from '@intafaced/contracts/coin-name';
import { useState, type ReactNode, type Ref } from 'react';
import {
  Amount,
  Figures,
  ChipGroup,
  CostLines,
  DayBars,
  Example,
  Fail,
  Icon,
  Key,
  Note,
  OnlyOn,
  Panel,
  PanelLink,
  PLine,
  ActionBar,
  Row,
  Rows,
  Sheet,
  Skel,
  Tag,
  TierProgress,
} from '@intafaced/ui/app';
import { marketName, num, venueDoorOff } from '../../data';
import { dec, str } from '../../data/decimal';
import type { Loadable } from '../../data/types';
import { DESK_PATH } from '../../app/way-in';
import { navigate } from '../../app/location';
import { Stamp } from '../../shared/Stamp';
import { shortAddress } from '../protocol';
import { WalletBar, bpsToPercent, perpetualsDiffer, type VenueFeeTier, type VenueFeeTiers, type VenuePublicFees } from '../trade';
import {
  EXAMPLE,
  PAID_DAYS,
  addRates,
  drawnPercent,
  exampleCost,
  marketFor,
  placeIn,
  ratedByTier,
  takerSaved,
  venueRates,
  type Account,
  type Market,
  type Paid,
  type Product,
  type Rate,
} from './fees-math';
import { feesRoomCopy } from './fees-room-copy';
import { venueFeesCopy } from './venue-fees-copy';
import { BuilderFeeCell, MarketLabel, RateCell } from './VenueFees';

export type TierRead =
  | { state: 'signed-out'; signIn: string }
  | { state: 'off' | 'checking' | 'no-wallet' }
  | { state: 'reading'; owner: string; made: boolean }
  | { state: 'unread'; owner: string; made: boolean; retry: () => void }
  | { state: 'ready'; owner: string; made: boolean; tier: VenueFeeTier };

export type PaidRead =
  | { state: 'signed-out' | 'off' | 'no-wallet' | 'loading' }
  | { state: 'none'; asset: string }
  | { state: 'failed'; retry: () => void }
  | { state: 'ready'; paid: Paid; asset: string };

export type StakeRead = { asset: string; topBps: number | null } | 'not-offered' | null;

export type T = ReturnType<typeof feesRoomCopy.useCopy>['t'];

const SHOWN_MARKETS = 8;

export const accountOf = (read: TierRead): Account => (read.state === 'ready' ? read.tier.value.account : null);

export function RateText({ rate }: { rate: Rate }) {
  const { t } = venueFeesCopy.useCopy();
  if (!rate.known) return <>{t('notSet')}</>;
  if ((dec(rate.value) ?? 0n) < 0n)
    return <span data-rate="rebate">{t('venueRebate', { pct: bpsToPercent(rate.value).replace('-', '') })}</span>;
  return <span data-rate="fee">{t('pct', { pct: drawnPercent(rate.value) })}</span>;
}

export function TierHero({
  read,
  fees,
  paid,
  onVip,
  headingRef,
}: {
  read: TierRead;
  fees: VenuePublicFees | null;
  paid: PaidRead;
  onVip: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const { t } = feesRoomCopy.useCopy();
  const schedule = read.state === 'ready' ? read.tier.value.schedule : null;
  return (
    <section
      className="app-panel app-moneyhero app-feehero"
      aria-labelledby="fees-tier"
      data-tier-page={read.state === 'signed-out' ? 'sign-in' : 'venue'}
    >
      <div>
        <div className="app-balance__label">
          <h2 id="fees-tier" className="app-label app-t2" ref={headingRef} tabIndex={-1}>
            {schedule ? t('tierFrom', { days: String(schedule.volumeDays) }) : t('tierBare')}
          </h2>
        </div>
        {read.state === 'ready' ? <Counted tier={read.tier} owner={read.owner} made={read.made} t={t} /> : <Waiting read={read} t={t} />}
      </div>
      <div className="app-feehero__where">
        {read.state === 'no-wallet' ? <WalletBar /> : null}
        {read.state === 'ready' ? <Progress tier={read.tier} t={t} /> : null}
        {read.state === 'ready' ? <TierFigures account={accountOf(read)} fees={fees} paid={paid} t={t} /> : null}
      </div>
      {read.state === 'signed-out' ? null : (
        <div className="app-feehero__actions">
          <ActionBar
            label={t('actions')}
            actions={[
              {
                id: 'desk',
                href: DESK_PATH,
                label: t('openDesk'),
                icon: 'desk',
                onPress: () => navigate(DESK_PATH),
              },
              { id: 'vip', label: t('applyVip'), icon: 'star', onPress: onVip },
              {
                id: 'notices',
                href: '/status',
                label: t('notices'),
                icon: 'bell',
                onPress: () => navigate('/status'),
              },
              {
                id: 'api',
                href: '/developers',
                label: t('api'),
                icon: 'code',
                onPress: () => navigate('/developers'),
              },
            ]}
          />
        </div>
      )}
    </section>
  );
}

export function Waiting({ read, t }: { read: Exclude<TierRead, { state: 'ready' }>; t: T }) {
  switch (read.state) {
    case 'signed-out':
      return (
        <>
          <p className="app-feehero__line">{t('signInBody')}</p>
          <Key variant="grey" href={read.signIn}>
            {t('signInAction')}
          </Key>
        </>
      );
    case 'off':
      return <p className="app-feehero__line">{t('tierOff')}</p>;
    case 'no-wallet':
      return <p className="app-feehero__line">{t('walletFirst')}</p>;
    case 'unread':
      return (
        <div role="alert">
          <p className="app-feehero__line">{t('tierUnread')}</p>
          <Key variant="grey" onClick={read.retry}>
            {t('retry')}
          </Key>
        </div>
      );
    default:
      return (
        <p
          className="app-feehero__line"
          role="status"
          aria-busy="true"
          data-tier-owner={read.state === 'reading' ? (read.made ? 'made' : 'connected') : undefined}
          title={read.state === 'reading' ? read.owner : undefined}
        >
          {t('tierLoading')}
        </p>
      );
  }
}

function Counted({ tier, owner, made, t }: { tier: VenueFeeTier; owner: string; made: boolean; t: T }) {
  const { schedule, account } = tier.value;
  const place = placeIn(schedule, account);
  const left = place?.next?.left ?? null;
  return (
    <div data-testid="venue-tier" data-owner={owner} data-tier-owner={made ? 'made' : 'connected'}>
      {account?.volume.known ? (
        <div className="app-hero" data-cell="volume" data-value={account.volume.value}>
          <Amount value={account.volume.value} currency={schedule.volumeAsset} />
        </div>
      ) : (
        <p className="app-feehero__line" data-cell="volume">
          {t('volumeNone')}
        </p>
      )}
      <div className="app-balance__change">
        <span className="app-balance__when">
          <strong className="app-t1" data-cell="tier">
            {account?.tierName ?? t('tierNone')}
          </strong>
          {place ? ' · ' : null}
          {place?.next
            ? left !== null
              ? t('toNext', { amount: num.cents(left), tier: place.next.name })
              : t('stop', { tier: place.next.name, from: num.asSent(place.next.from) })
            : place
              ? t('topTier')
              : null}
        </span>
      </div>
    </div>
  );
}

export function Progress({ tier, t }: { tier: VenueFeeTier; t: T }) {
  const place = placeIn(tier.value.schedule, tier.value.account);
  if (!place) return null;
  return (
    <TierProgress
      label={t('progress')}
      share={place.share}
      from={t('stop', { tier: place.tier, from: num.asSent(place.from) })}
      to={
        <span data-cell="next">{place.next ? t('stop', { tier: place.next.name, from: num.asSent(place.next.from) }) : t('topTier')}</span>
      }
    />
  );
}

function TierFigures({ account, fees, paid, t }: { account: Account; fees: VenuePublicFees | null; paid: PaidRead; t: T }) {
  const market = marketFor(fees?.value.markets ?? [], 'perpetual');
  const { rates } = venueRates(account, market, 'perpetual', fees?.value ?? null);
  const ours: Rate = market?.builderFeeBps ?? { known: false };
  return (
    <Figures
      wrap
      items={[
        { label: t('perpsMaker'), value: <RateText rate={addRates(rates.makerFeeBps, ours)} /> },
        { label: t('perpsTaker'), value: <RateText rate={addRates(rates.takerFeeBps, ours)} /> },
        {
          label: t('paid30', { days: String(PAID_DAYS) }),
          value: (
            <span className="app-mask">
              {paid.state === 'ready'
                ? `${num.cents(paid.paid.total)} ${paid.asset}`
                : paid.state === 'none'
                  ? `${num.cents('0')} ${paid.asset}`
                  : '—'}
            </span>
          ),
        },
      ]}
    />
  );
}

export function VenuePanels({ load, tier, onMarkets }: { load: Loadable<VenuePublicFees>; tier: TierRead; onMarkets?: () => void }) {
  const { t } = feesRoomCopy.useCopy();
  const [chosen, setChosen] = useState<Product>('perpetual');
  const fees = load.status === 'ready' ? load.data : null;
  const off = venueDoorOff(load);
  const kinds = off ? [] : (['perpetual', 'spot'] as const).filter((kind) => !fees || fees.value.markets.some((m) => m.kind === kind));
  const product = kinds.includes(chosen) ? chosen : (kinds[0] ?? chosen);
  const account = accountOf(tier);
  const loading = load.status === 'loading';
  return (
    <div className="app-tools__col" data-fees="venue">
      <Panel
        headingId="fees-cost"
        title={t('costTitle')}
        count={
          <OnlyOn on="desktop">
            <span>{t('costCount')}</span>
          </OnlyOn>
        }
        action={
          kinds.length > 1 ? (
            <ChipGroup
              label={t('product')}
              options={kinds.map((id) => ({ id, label: t(id === 'spot' ? 'spot' : 'perps') }))}
              chosen={product}
              onChoose={setChosen}
            />
          ) : undefined
        }
      >
        {loading ? <Skel rows={3} label={t('tierLoading')} /> : null}
        {off ? (
          <div data-fees="venue-off">
            <Note name={t('venueOff')} sub={t('costOffSub')} />
          </div>
        ) : null}
        {!loading && !fees && !off ? (
          <div data-fees="venue-unread">
            <Fail name={t('costUnread')} sub={t('costUnreadSub')} action={retryKey(load, t)} />
          </div>
        ) : null}
        {fees ? <Cost fees={fees} account={account} product={product} t={t} /> : null}
      </Panel>
      <Panel
        headingId="fees-schedule"
        title={t('scheduleTitle')}
        count={
          <OnlyOn on="desktop">
            <span>{t('scheduleCount')}</span>
          </OnlyOn>
        }
        action={onMarkets ? <PanelLink onPress={onMarkets}>{t('learnMore')}</PanelLink> : undefined}
      >
        {loading ? <Skel rows={4} label={t('tierLoading')} /> : null}
        {off ? <Note name={t('venueOff')} sub={t('scheduleOffSub')} /> : null}
        {!loading && !fees && !off ? <Fail name={t('scheduleUnread')} sub={t('unreadSub')} action={retryKey(load, t)} /> : null}
        {fees ? <Ladder schedule={fees.value.schedule} account={account} product={product} t={t} /> : null}
      </Panel>
    </div>
  );
}

export function retryKey(load: Loadable<unknown>, t: T): ReactNode {
  return load.status === 'error' ? (
    <Key variant="grey" onClick={load.retry}>
      {t('retry')}
    </Key>
  ) : undefined;
}

export function Cost({ fees, account, product, t }: { fees: VenuePublicFees; account: Account; product: Product; t: T }) {
  const words = venueFeesCopy.useCopy();
  const { markets, schedule } = fees.value;
  const market = marketFor(markets, product);
  if (!market) return <PLine>{t('noMarket')}</PLine>;
  const { rates, yours, tier } = venueRates(account, market, product, fees.value);
  const ours = market.builderFeeBps;
  const caps = (kind: Product) => {
    const known = markets.flatMap((m) =>
      m.kind === kind && m.builderFeeCapBps.known ? [`${bpsToPercent(m.builderFeeCapBps.value)}%`] : [],
    );
    return known.length ? [...new Set(known)].join(', ') : words.t('notSet');
  };
  const spot = product === 'spot';
  const example = exampleCost(rates.takerFeeBps, ours);
  return (
    <>
      <CostLines
        label={t('costTitle')}
        heads={[<span className="app-sr">{t('fee')}</span>, t('maker'), t('taker')]}
        lines={[
          {
            key: 'venue',
            name: t('venueFee'),
            sub: yours
              ? tier || t('venueFeeYours')
              : tier
                ? t('venueFeeFirst', { tier })
                : t('venueFeeMarket', { symbol: marketName(market.symbol) }),
            cells: [
              <span data-cell="cost-maker">
                <RateText rate={rates.makerFeeBps} />
              </span>,
              <span data-cell="cost-taker">
                <RateText rate={rates.takerFeeBps} />
              </span>,
            ],
          },
          {
            key: 'builder',
            name: t('builderFee'),
            sub: (
              <span data-fees="builder-cap">
                {spot ? `${t('spotBuy')} ` : null}
                {t('cap', { perp: caps('perpetual'), spot: caps('spot') })}
              </span>
            ),
            ...(ours.known
              ? { cells: [<RateText rate={ours} />, <RateText rate={ours} />] as const }
              : { whole: <RateText rate={ours} /> }),
          },
          ...(ours.known
            ? [
                {
                  key: 'total',
                  name: <strong>{t('youPay')}</strong>,
                  ...(spot ? { sub: t('youPaySell') } : {}),
                  cells: [
                    <strong>
                      <RateText rate={addRates(rates.makerFeeBps, ours)} />
                    </strong>,
                    <strong>
                      <RateText rate={addRates(rates.takerFeeBps, ours)} />
                    </strong>,
                  ] as const,
                },
              ]
            : []),
        ]}
      />
      {example ? (
        <Example>
          {t(spot ? 'exampleSell' : 'example', {
            amount: num.asSent(EXAMPLE),
            asset: schedule.volumeAsset,
            symbol: marketName(market.symbol),
          })}{' '}
          <strong className="app-t1">
            {num.exactPrice(example.total)} {schedule.volumeAsset}
          </strong>
          {t('exampleSplit', {
            venue: num.exactPrice(example.venue),
            ours: num.exactPrice(example.ours),
          })}
        </Example>
      ) : null}
    </>
  );
}

export function Ladder({
  schedule,
  account,
  product,
  t,
  needed = false,
}: {
  schedule: VenueFeeTiers;
  account: Account;
  product: Product;
  t: T;
  needed?: boolean;
}) {
  const words = venueFeesCopy.useCopy();
  const tiers = schedule.tiers;
  if (!tiers)
    return (
      <p className="app-pline" data-fees="venue-tiers-blank">
        {words.t('tiersNotSet')}
      </p>
    );
  const days = String(schedule.volumeDays);
  const first = (i: number) => i === 0 && (dec(tiers[0]?.fromVolume) ?? 0n) === 0n && tiers[1] !== undefined;
  const mine = (name: string) => account?.tierName === name;
  const named = (name: string) => (
    <>
      {name}
      {mine(name) ? (
        <>
          {' '}
          <Tag>{t('you')}</Tag>
        </>
      ) : null}
    </>
  );
  return (
    <>
      <OnlyOn on="phone">
        <div>
          <Rows label={t('scheduleTitle')}>
            {tiers.map((tier, i) => (
              <li key={tier.name}>
                <Row
                  name={named(tier.name)}
                  sub={
                    first(i)
                      ? t('underIn', { from: num.asSent(tiers[1]?.fromVolume), days })
                      : t('fromIn', { from: num.asSent(tier.fromVolume), days })
                  }
                  value={
                    <>
                      <RateText rate={tier[product].makerFeeBps} /> · <RateText rate={tier[product].takerFeeBps} />
                    </>
                  }
                  note={<span className="app-t2">{t('makerTaker')}</span>}
                />
              </li>
            ))}
          </Rows>
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <div className="app-feetable app-feeladder">
            <table className="app-table" data-fees="venue-tiers" data-product={product} aria-labelledby="fees-schedule">
              <thead>
                <tr>
                  <th scope="col">{t('colTier')}</th>
                  <th scope="col">{t('colVolume', { days, asset: schedule.volumeAsset })}</th>
                  <th scope="col">{t('maker')}</th>
                  <th scope="col">{t('taker')}</th>
                  {needed ? <th scope="col">{t('colNeeded')}</th> : null}
                </tr>
              </thead>
              <tbody>
                {tiers.map((tier, i) => (
                  <tr
                    key={tier.name}
                    data-tier={tier.name}
                    className={mine(tier.name) ? 'app-feeladder__you' : undefined}
                    aria-current={mine(tier.name) ? 'true' : undefined}
                  >
                    <th scope="row">{named(tier.name)}</th>
                    <td data-cell="from" data-value={tier.fromVolume}>
                      {first(i) ? t('under', { from: num.asSent(tiers[1]?.fromVolume) }) : num.asSent(tier.fromVolume)}
                    </td>
                    <td data-cell="maker">
                      <RateText rate={tier[product].makerFeeBps} />
                    </td>
                    <td data-cell="taker">
                      <RateText rate={tier[product].takerFeeBps} />
                    </td>
                    {needed ? (
                      <td data-cell="needed">
                        <Needed from={tier.fromVolume} account={account} t={t} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </OnlyOn>
    </>
  );
}

function Needed({ from, account, t }: { from: string; account: Account; t: T }) {
  const volume = account?.volume.known ? dec(account.volume.value) : null;
  const start = dec(from);
  if (volume === null || start === null) return <span className="app-t3">{t('neededUnknown')}</span>;
  if (volume >= start) return <span className="app-t3">{t('reached')}</span>;
  return <>{num.cents(str(start - volume))}</>;
}

export function PlacedLine({ tier }: { tier: Extract<TierRead, { state: 'ready' }> }) {
  const { t } = feesRoomCopy.useCopy();
  const placed = tier.tier.value.account?.tierUpdatedAt ?? null;
  return (
    <p className="app-pline" data-fees="placed">
      {placed ? (
        <>
          {t('placedAt')}{' '}
          <span data-cell="updated">
            <time dateTime={placed}>
              <Stamp at={placed} />
            </time>
          </span>
          {'. '}
        </>
      ) : null}
      {t('placedRule')} {t('ownerLine')}{' '}
      <span className="app-num" title={tier.owner}>
        {shortAddress(tier.owner)}
      </span>
      .
    </p>
  );
}

export function Markets({ fees }: { fees: VenuePublicFees }) {
  const { t } = feesRoomCopy.useCopy();
  const words = venueFeesCopy.useCopy();
  const { markets } = fees.value;
  const byTier = ratedByTier(fees.value);
  const rate = (r: Rate) => (byTier ? t('byTier') : <RateCell rate={r} t={words.t} />);
  const cap = (m: Market) =>
    m.builderFeeCapBps.known ? words.t('pct', { pct: bpsToPercent(m.builderFeeCapBps.value) }) : words.t('notSet');
  const [all, setAll] = useState(false);
  const shown = all ? markets : markets.slice(0, SHOWN_MARKETS);
  return (
    <div id="fees-markets" data-fees="markets">
      <PLine>
        {t('marketsLead')} {t(byTier ? 'marketsByTier' : 'marketsNew')}
        {!byTier && perpetualsDiffer(fees.value) ? ` ${t('marketsOwnRate')}` : null}
      </PLine>
      <OnlyOn on="phone">
        <div>
          <Rows label={t('marketsTitle')}>
            {shown.map((m) => (
              <li key={m.symbol}>
                <Row
                  name={<MarketLabel symbol={m.symbol} all={markets} venue={fees.value.venue.displayName} />}
                  sub={
                    <>
                      {t('builderFee')} <BuilderFeeCell market={m} t={words.t} />, {t('capShort', { cap: cap(m) })}
                    </>
                  }
                  value={
                    byTier ? (
                      t('byTier')
                    ) : (
                      <>
                        {rate(m.makerFeeBps)} · {rate(m.takerFeeBps)}
                      </>
                    )
                  }
                  note={byTier ? undefined : <span className="app-t2">{t('makerTaker')}</span>}
                />
              </li>
            ))}
          </Rows>
        </div>
      </OnlyOn>
      <OnlyOn on="desktop">
        <div>
          <div className="app-feetable">
            <table className="app-table" data-fees="venue-markets" aria-label={t('marketsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{words.t('colMarket')}</th>
                  <th scope="col">{words.t('colVenueMaker')}</th>
                  <th scope="col">{words.t('colVenueTaker')}</th>
                  <th scope="col">{words.t('colBuilder')}</th>
                  <th scope="col">{words.t('colCap')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((m) => (
                  <tr key={m.symbol} data-market={m.symbol}>
                    <th scope="row">
                      <MarketLabel symbol={m.symbol} all={markets} venue={fees.value.venue.displayName} />
                    </th>
                    <td data-cell="venue-maker">{rate(m.makerFeeBps)}</td>
                    <td data-cell="venue-taker">{rate(m.takerFeeBps)}</td>
                    <td data-cell="builder-fee">
                      <BuilderFeeCell market={m} t={words.t} />
                    </td>
                    <td data-cell="builder-cap">{cap(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </OnlyOn>
      {shown.length < markets.length ? (
        <div className="app-panelkeys">
          <Key variant="grey" onClick={() => setAll(true)}>
            {t('allMarkets', { count: String(markets.length) })}
          </Key>
        </div>
      ) : null}
    </div>
  );
}

export function PaidPanel({ read }: { read: PaidRead }) {
  const { t } = feesRoomCopy.useCopy();
  const days = String(PAID_DAYS);
  return (
    <div data-fees="paid">
      <Panel surface="ledger" headingId="fees-paid" title={t('paidTitle')} count={t('paidCount', { days })}>
        {read.state === 'loading' ? <Skel rows={3} label={t('paidLoading')} /> : null}
        {read.state === 'signed-out' ? <Note name={t('paidSignedOut')} sub={t('paidNoneSub')} /> : null}
        {read.state === 'off' ? <Note name={t('paidOff')} sub={t('paidUnreadSub')} /> : null}
        {read.state === 'no-wallet' ? <Note name={t('paidNoWallet')} sub={t('paidNoneSub')} /> : null}
        {read.state === 'none' ? <Note name={t('paidNone')} sub={t('paidNoneSub')} /> : null}
        {read.state === 'failed' ? (
          <Fail
            name={t('paidUnread')}
            sub={t('paidUnreadSub')}
            action={
              <Key variant="grey" onClick={read.retry}>
                {t('retry')}
              </Key>
            }
          />
        ) : null}
        {read.state === 'ready' ? (
          <>
            <div className="app-feepaid" data-cell="paid-total" data-value={read.paid.total}>
              <span className="app-feepaid__fig app-num app-mask">{num.cents(read.paid.total)}</span>{' '}
              <span className="app-label app-t2">{read.asset}</span>
            </div>
            <DayBars shares={read.paid.days} label={t('paidBars', { days })} />
            <Rows>
              <li data-cell="paid-venue" data-value={read.paid.venue}>
                <Row size="one" name={t('paidVenue')} value={`${num.cents(read.paid.venue)} ${read.asset}`} masked />
              </li>
              <li data-cell="paid-builder" data-value={read.paid.ours}>
                <Row size="one" name={t('paidOurs')} value={`${num.cents(read.paid.ours)} ${read.asset}`} masked />
              </li>
              <li data-cell="paid-rebates" data-value={read.paid.rebates}>
                <Row name={t('paidRebates')} sub={t('paidRebatesSub')} value={`${num.cents(read.paid.rebates)} ${read.asset}`} masked />
              </li>
              {read.paid.others.map((o) => (
                <li key={o.asset} data-cell="paid-other" data-asset={o.asset}>
                  <Row size="one" name={t('paidOther', { asset: o.asset })} value={`${num.asSent(o.paid)} ${o.asset}`} masked />
                </li>
              ))}
            </Rows>
          </>
        ) : null}
      </Panel>
    </div>
  );
}

export function PayLess({
  tier,
  fees,
  stake,
  onVip,
  onStaking,
}: {
  tier: TierRead;
  fees: VenuePublicFees | null;
  stake: StakeRead;
  onVip: () => void;
  onStaking?: () => void;
}) {
  const { t } = feesRoomCopy.useCopy();
  const schedule = tier.state === 'ready' ? tier.tier.value.schedule : (fees?.value.schedule ?? null);
  const account = accountOf(tier);
  const place = schedule ? placeIn(schedule, account) : null;
  const days = String(schedule?.volumeDays ?? '');
  const saved = schedule && place ? takerSaved(schedule, place, 'perpetual') : null;
  const discount = account?.stakingDiscount ?? null;
  const offered = stake === 'not-offered' ? null : stake;
  const asset = discount?.asset ?? offered?.asset ?? null;
  const percent = (bps: number) => bpsToPercent(String(bps));
  const off = discount && discount.discountBps > 0 ? t('stakeNow', { pct: percent(discount.discountBps) }) : null;
  const upTo = offered?.topBps ? t('stakeUpTo', { pct: percent(offered.topBps) }) : stake === 'not-offered' ? t('stakeNone') : null;
  const lead = (name: 'trade' | 'star' | 'fees' | 'pulse') => <Icon name={name} small />;
  return (
    <Panel surface="ledger" headingId="fees-less" title={t('lessTitle')}>
      <Rows>
        {place?.next ? (
          <li>
            <Row
              href="/trade"
              lead={lead('trade')}
              name={t('reach', { tier: place.next.name })}
              sub={
                place.next.left !== null
                  ? t('reachSub', { amount: num.cents(place.next.left), days })
                  : t('reachFromSub', { from: num.asSent(place.next.from), days })
              }
              trailing={saved ? <span className="app-label app-t2">{t('reachSaves', { pct: drawnPercent(saved) })}</span> : undefined}
              chevron
            />
          </li>
        ) : null}
        {onStaking ? (
          <li data-fees="less-stake">
            <Row
              onPress={onStaking}
              lead={lead('pulse')}
              name={asset ? t('stake', { asset }) : t('stakeBare')}
              sub={t('stakeSub')}
              trailing={off || upTo ? <span className="app-label app-t2">{off ?? upTo}</span> : undefined}
              chevron
            />
          </li>
        ) : null}
        <li>
          <Row
            {...(tier.state === 'signed-out' ? { href: tier.signIn } : { onPress: onVip })}
            lead={lead('star')}
            name={t('vip')}
            sub={t('vipSub')}
            chevron
          />
        </li>
        <li>
          <Row lead={lead('fees')} name={t('ifc')} sub={t('ifcSub')} trailing={<span className="app-label app-t2">{t('ifcState')}</span>} />
        </li>
      </Rows>
    </Panel>
  );
}

export function OtherFees({ fees, opened = false }: { fees: VenuePublicFees | null; opened?: boolean }) {
  const { t } = feesRoomCopy.useCopy();
  const [open, setOpen] = useState(opened);
  const terms = fees?.value.withdrawal ?? null;
  const end = (words: string) => (
    <span className="app-label app-t2" data-testid="fee-figure">
      {words}
    </span>
  );
  const network = terms?.networkFee.known ? `${terms.networkFee.value} ${coinName(terms.asset)}` : t('notPublished');
  return (
    <div data-fees="withdrawal">
      <Panel surface="ledger" headingId="fees-other" title={t('otherTitle')}>
        <Rows>
          <li data-fees="network-row">
            <Row size="one" name={t('withdrawNetwork')} trailing={end(network)} onPress={() => setOpen(true)} />
          </li>
          <li>
            <Row size="one" name={t('deposits')} trailing={end(t('none'))} />
          </li>
          <li>
            <Row size="one" name={t('funding')} trailing={end(t('fundingWho'))} />
          </li>
        </Rows>
      </Panel>
      {open ? (
        <Sheet title={t('withdrawTitle')} onClose={() => setOpen(false)} test={false}>
          <Rows>
            {terms ? (
              <li data-cell="withdrawal-fee" data-value={terms.fee.known ? terms.fee.value : ''}>
                <Row
                  name={t('withdrawVenue')}
                  sub={
                    <span data-cell="withdrawal-arrival">
                      {terms.arrivalSeconds === null
                        ? t('arrivesUnknown')
                        : t('arrives', {
                            minutes: String(Math.max(1, Math.ceil(terms.arrivalSeconds / 60))),
                          })}
                    </span>
                  }
                  trailing={end(terms.fee.known ? `${terms.fee.value} ${coinName(terms.asset)}` : t('notPublished'))}
                />
              </li>
            ) : (
              <li data-cell="withdrawal-none">
                <Row name={t('withdrawVenue')} sub={t('withdrawAfter')} trailing={end(t('notPublished'))} />
              </li>
            )}
            <li data-cell="withdrawal-network-fee" data-value={terms?.networkFee.known ? terms.networkFee.value : ''}>
              <Row size="one" name={t('withdrawNetwork')} trailing={end(network)} />
            </li>
            <li data-cell="withdrawal-ours">
              <Row size="one" name={t('withdrawOurs')} trailing={end(t('none'))} />
            </li>
          </Rows>
        </Sheet>
      ) : null}
    </div>
  );
}
