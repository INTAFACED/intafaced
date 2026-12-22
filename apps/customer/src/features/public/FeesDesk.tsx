import { useId, useState, type ReactNode, type Ref } from 'react';
import { Amount, ChipGroup, Fail, Key, Note, Pane, PaneRow, PanelLink, Seg, Skel, Stats, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { marketName, num, venueDoorOff } from '../../data';
import { dec } from '../../data/decimal';
import type { Loadable } from '../../data/types';
import { DESK_PATH } from '../../app/way-in';
import { WalletBar, type VenueFeeTier, type VenuePublicFees } from '../trade';
import {
  Cost,
  Ladder,
  OtherFees,
  PaidPanel,
  PayLess,
  Progress,
  RateText,
  Waiting,
  accountOf,
  retryKey,
  type PaidRead,
  type StakeRead,
  type T,
  type TierRead,
} from './FeesPanels';
import {
  EXAMPLE,
  PAID_DAYS,
  addRates,
  drawnPercent,
  feeOn,
  marketFor,
  placeIn,
  takerSaved,
  tradesToReach,
  venueRates,
  type Account,
  type Product,
  type Rate,
} from './fees-math';
import { feesRoomCopy } from './fees-room-copy';

type Role = 'maker' | 'taker';

export function FeesDesk({
  load,
  tier,
  paid,
  stake,
  head,
  notices,
  hidden,
  headingRef,
  onVip,
  onMarkets,
  onStaking,
  children,
}: {
  load: Loadable<VenuePublicFees>;
  tier: TierRead;
  paid: PaidRead;
  stake: StakeRead;
  head: string | undefined;
  notices: ReactNode;
  hidden: boolean;
  headingRef?: Ref<HTMLHeadingElement>;
  onVip: () => void;
  onMarkets?: () => void;
  onStaking?: () => void;
  children: ReactNode;
}) {
  const { t } = feesRoomCopy.useCopy();
  const fees = load.status === 'ready' ? load.data : null;
  return (
    <div data-system="app" className={`app-shell app-scope ln-room ln-fees${hidden ? ' app-hidden' : ''}`} data-room="fees">
      <Workspace
        testId="fees-desk"
        label={t('title')}
        sideLabel={t('deskSide')}
        side={
          <>
            <PaidPanel read={paid} />
            <PayLess tier={tier} fees={fees} stake={stake} onVip={onVip} onStaking={onStaking} />
            <OtherFees fees={fees} />
          </>
        }
      >
        <Pane
          level={1}
          title={t('title')}
          sub={head === undefined ? t('lead') : `${t('lead')} · ${head}`}
          tools={tier.state === 'signed-out' ? undefined : <FeeKeys onVip={onVip} t={t} />}
        >
          {notices}
        </Pane>
        <TierPane read={tier} fees={fees} paid={paid} headingRef={headingRef} t={t} />
        <VenueDesk load={load} tier={tier} onMarkets={onMarkets} t={t} />
      </Workspace>
      {children}
    </div>
  );
}

function FeeKeys({ onVip, t }: { onVip: () => void; t: T }) {
  return (
    <div className="ln-keyrow" role="group" aria-label={t('actions')}>
      <Key variant="line" href={DESK_PATH}>
        {t('openDesk')}
      </Key>
      <Key variant="line" onPress={onVip}>
        {t('applyVip')}
      </Key>
      <Key variant="quiet" href="/status">
        {t('notices')}
      </Key>
      <Key variant="quiet" href="/developers">
        {t('api')}
      </Key>
    </div>
  );
}

function TierPane({
  read,
  fees,
  paid,
  headingRef,
  t,
}: {
  read: TierRead;
  fees: VenuePublicFees | null;
  paid: PaidRead;
  headingRef?: Ref<HTMLHeadingElement>;
  t: T;
}) {
  const schedule = read.state === 'ready' ? read.tier.value.schedule : null;
  return (
    <section className="ws-pane ln-tier" aria-labelledby="fees-tier" data-tier-page={read.state === 'signed-out' ? 'sign-in' : 'venue'}>
      <header className="ws-head">
        <h2 id="fees-tier" className="app-head" ref={headingRef} tabIndex={-1}>
          {schedule ? t('tierFrom', { days: String(schedule.volumeDays) }) : t('tierBare')}
        </h2>
      </header>
      <div className="ws-body">
        {read.state === 'ready' ? (
          <TierFigures tier={read.tier} owner={read.owner} made={read.made} fees={fees} paid={paid} t={t} />
        ) : (
          <div className="ln-tier-wait">
            <Waiting read={read} t={t} />
            {read.state === 'no-wallet' ? <WalletBar /> : null}
          </div>
        )}
        {read.state === 'ready' ? (
          <div className="ln-tier-progress">
            <Progress tier={read.tier} t={t} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function TierFigures({
  tier,
  owner,
  made,
  fees,
  paid,
  t,
}: {
  tier: VenueFeeTier;
  owner: string;
  made: boolean;
  fees: VenuePublicFees | null;
  paid: PaidRead;
  t: T;
}) {
  const { schedule, account } = tier.value;
  const place = placeIn(schedule, account);
  const left = place?.next?.left ?? null;
  const market = marketFor(fees?.value.markets ?? [], 'perpetual');
  const { rates } = venueRates(account, market, 'perpetual', fees?.value ?? null);
  const ours: Rate = market?.builderFeeBps ?? { known: false };
  const saved = place ? takerSaved(schedule, place, 'perpetual') : null;
  const days = String(schedule.volumeDays);
  return (
    <div data-testid="venue-tier" data-owner={owner} data-tier-owner={made ? 'made' : 'connected'}>
      <Stats
        label={t('tierFigures')}
        items={[
          {
            key: 'volume',
            label: t('volumeIn', { days }),
            value: account?.volume.known ? (
              <span data-cell="volume" data-value={account.volume.value}>
                <Amount value={account.volume.value} currency={schedule.volumeAsset} />
              </span>
            ) : (
              <span data-cell="volume">{t('volumeNone')}</span>
            ),
          },
          {
            key: 'tier',
            label: t('colTier'),
            value: <span data-cell="tier">{account?.tierName ?? t('tierNone')}</span>,
            sub: place?.next
              ? left !== null
                ? t('toNext', { amount: num.cents(left), tier: place.next.name })
                : t('stop', { tier: place.next.name, from: num.asSent(place.next.from) })
              : place
                ? t('topTier')
                : undefined,
          },
          { key: 'maker', label: t('perpsMaker'), value: <RateText rate={addRates(rates.makerFeeBps, ours)} />, sub: t('withBuilder') },
          { key: 'taker', label: t('perpsTaker'), value: <RateText rate={addRates(rates.takerFeeBps, ours)} />, sub: t('withBuilder') },
          {
            key: 'paid',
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
          {
            key: 'saves',
            label: t('nextSaves'),
            value: saved ? `−${drawnPercent(saved)}%` : '—',
            sub: place?.next ? t('nextSavesSub', { tier: place.next.name }) : t('nextSavesNone'),
          },
        ]}
      />
    </div>
  );
}

function VenueDesk({ load, tier, onMarkets, t }: { load: Loadable<VenuePublicFees>; tier: TierRead; onMarkets?: () => void; t: T }) {
  const [chosen, setChosen] = useState<Product>('perpetual');
  const fees = load.status === 'ready' ? load.data : null;
  const off = venueDoorOff(load);
  const kinds = off ? [] : (['perpetual', 'spot'] as const).filter((kind) => !fees || fees.value.markets.some((m) => m.kind === kind));
  const product = kinds.includes(chosen) ? chosen : (kinds[0] ?? chosen);
  const account = accountOf(tier);
  const loading = load.status === 'loading';
  const unread = !loading && !fees && !off;
  const chips =
    kinds.length > 1 ? (
      <ChipGroup
        label={t('product')}
        options={kinds.map((id) => ({ id, label: t(id === 'spot' ? 'spot' : 'perps') }))}
        chosen={product}
        onChoose={setChosen}
      />
    ) : undefined;
  return (
    <div className="ln-stack" data-fees="venue">
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
        <Pane title={t('costTitle')} count={t('costCount')} tools={chips}>
          {loading ? <Skel rows={3} label={t('tierLoading')} /> : null}
          {off ? (
            <div data-fees="venue-off">
              <Note name={t('venueOff')} sub={t('costOffSub')} />
            </div>
          ) : null}
          {unread ? (
            <div data-fees="venue-unread">
              <Fail name={t('costUnread')} sub={t('costUnreadSub')} action={retryKey(load, t)} />
            </div>
          ) : null}
          {fees ? <Cost fees={fees} account={account} product={product} t={t} /> : null}
        </Pane>
        <Pane title={t('calcTitle')} count={t('calcCount')}>
          {fees ? (
            <Calculator fees={fees} tier={tier} product={product} t={t} />
          ) : (
            <p className="ln-quiet">{off ? t('costOffSub') : loading ? t('tierLoading') : t('calcNoRates')}</p>
          )}
        </Pane>
      </PaneRow>
      <Pane
        title={t('scheduleTitle')}
        count={t('scheduleCount')}
        flush
        tools={onMarkets ? <PanelLink onPress={onMarkets}>{t('learnMore')}</PanelLink> : undefined}
      >
        {loading ? <Skel rows={4} label={t('tierLoading')} /> : null}
        {off ? <Note name={t('venueOff')} sub={t('scheduleOffSub')} /> : null}
        {unread ? <Fail name={t('scheduleUnread')} sub={t('unreadSub')} action={retryKey(load, t)} /> : null}
        {fees ? <Ladder schedule={fees.value.schedule} account={account} product={product} t={t} needed={account !== null} /> : null}
      </Pane>
    </div>
  );
}

function Calculator({ fees, tier, product, t }: { fees: VenuePublicFees; tier: TierRead; product: Product; t: T }) {
  const amountId = useId();
  const [amount, setAmount] = useState(EXAMPLE);
  const [role, setRole] = useState<Role>('taker');
  const { markets, schedule } = fees.value;
  const account: Account = accountOf(tier);
  const market = marketFor(markets, product);
  const { rates, yours, tier: tierName } = venueRates(account, market, product, fees.value);
  const ours: Rate = market?.builderFeeBps ?? { known: false };
  const place = tier.state === 'ready' ? placeIn(tier.tier.value.schedule, account) : null;
  const next = place?.next ? (schedule.tiers?.find((x) => x.name === place.next?.name) ?? null) : null;
  const side = (r: { makerFeeBps: Rate; takerFeeBps: Rate }) => (role === 'maker' ? r.makerFeeBps : r.takerFeeBps);
  const valid = (dec(amount) ?? 0n) > 0n;
  const asset = schedule.volumeAsset;
  const trades = place?.next && valid ? tradesToReach(place.next.left, amount) : null;
  const rows: { key: string; name: string; venue: Rate }[] = [
    {
      key: 'now',
      name: tierName ? t(yours ? 'calcNow' : 'calcStart', { tier: tierName }) : t('calcNowBare'),
      venue: side(rates),
    },
    ...(next ? [{ key: 'next', name: t('calcAt', { tier: next.name }), venue: side(next[product]) }] : []),
  ];
  return (
    <div className="ln-calc" data-fees="calculator">
      <div className="ln-calc-inputs">
        <label className="ln-field" htmlFor={amountId}>
          <span>{t('calcAmount', { asset })}</span>
          <input
            id={amountId}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            value={amount}
            onChange={(event) => setAmount(event.target.value.replace(/[^\d.]/g, ''))}
          />
        </label>
        <Seg
          label={t('calcRole')}
          pressed
          options={[
            { id: 'maker', label: t('maker') },
            { id: 'taker', label: t('taker') },
          ]}
          chosen={role}
          onChoose={setRole}
        />
      </div>
      {valid ? (
        <table className="ln-table" aria-label={t('calcTitle')}>
          <thead>
            <tr>
              <th scope="col">{t('colTier')}</th>
              <th scope="col">{t('venueFee')}</th>
              <th scope="col">{t('builderFee')}</th>
              <th scope="col">{t('calcTotal')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} data-calc={row.key}>
                <th scope="row">{row.name}</th>
                <td>
                  <Money value={feeOn(amount, row.venue)} asset={asset} t={t} />
                </td>
                <td>
                  <Money value={feeOn(amount, ours)} asset={asset} t={t} />
                </td>
                <td>
                  <strong>
                    <Money value={feeOn(amount, addRates(row.venue, ours))} asset={asset} t={t} />
                  </strong>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="ln-quiet" role="status">
          {t('calcEnter')}
        </p>
      )}
      <p className="ln-quiet">
        {product === 'spot' ? `${t('youPaySell')} ` : null}
        {market ? t('calcOn', { symbol: marketName(market.symbol) }) : t('noMarket')}{' '}
        {trades !== null && place?.next
          ? t('calcTrades', { count: num.asSent(trades), tier: place.next.name })
          : place && !place.next
            ? t('topTier')
            : null}
      </p>
    </div>
  );
}

function Money({ value, asset, t }: { value: string | null; asset: string; t: T }) {
  if (value === null) return <span className="app-t3">{t('rateNotSet')}</span>;
  const n = dec(value) ?? 0n;
  if (n < 0n) return <span data-rate="rebate">{t('calcRebate', { amount: num.exactPrice(value.replace('-', '')), asset })}</span>;
  return (
    <span className="app-num">
      {num.exactPrice(value)} {asset}
    </span>
  );
}
