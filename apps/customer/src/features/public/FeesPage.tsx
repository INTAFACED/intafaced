import { useCallback, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Column, Key, Notice, PageHead, Panel, PanelLink, PLine, Sheet, ToolsPage, OnlyOn } from '@intafaced/ui/app';
import { AppScope } from '../../shared/app-system';
import { useFocusStep } from '../../shared/focus-step';
import { usePreferences } from '../../shared/preferences';
import { useProduct } from '../../shared/product';
import type { ApiResult } from '../../shared/api';
import { useResource, type Resource } from '../../shared/resource';
import { clockTime } from '../../shared/time';
import { useLocation } from '../../app/location';
import { safeReturnTo } from '../../app/navigation';
import { useDataEnv, useSource } from '../../data/hooks';
import { refusalCopy, venueDoorOff } from '../../data';
import type { Loadable } from '../../data/types';
import type { VenueStaking } from '@intafaced/contracts/trade-venue-door';
import { useSession } from '../session';
import {
  useTradingWallet,
  useVenueApi,
  useVenueMode,
  venueApi,
  type VenueFeeTier,
  type VenueFill,
  type VenueMode,
  type VenuePublicFees,
} from '../trade';
import {
  Markets,
  OtherFees,
  PaidPanel,
  PayLess,
  PlacedLine,
  TierHero,
  VenuePanels,
  type PaidRead,
  type StakeRead,
  type TierRead,
} from './FeesPanels';
import { DAY_MS, PAID_DAYS, paidIn } from './fees-math';
import { bpsAsPercent, publicFeesFetcher, rowFor, scheduleCharges, type PublicFeeRow, type PublicFeeSchedule } from './fees';
import { FeesDesk } from './FeesDesk';
import { feesCopy } from './fees-copy';
import { feesRoomCopy } from './fees-room-copy';
import { MyTier, OwnBookOff } from './MyTierPage';
import { StakingSheet } from './VenueFees';
import { FeesVenueFrame } from './venue-fees-kit';
import { VipApply } from './VipApply';

type FeesPart = 'my-tier';

export type FeesSheet = 'vip' | 'markets' | 'staking';

export function feesPart(search: string): FeesPart | undefined {
  return new URLSearchParams(search).get('at') === 'my-tier' ? 'my-tier' : undefined;
}

export function FeesPage({ at }: { at?: FeesPart } = {}) {
  const { session } = useSession();
  const location = useLocation();
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => (at ? part.current : null));
  const env = useDataEnv();
  const own = useMemo(
    () =>
      env.poller.source<PublicFeeSchedule | null>('public-fees', publicFeesFetcher(env.api), {
        intervalMs: 60_000,
      }),
    [env],
  );
  const venue = useMemo(
    () => env.poller.source<VenuePublicFees>('venue-public-fees', (signal) => venueApi(env.api).publicFees(signal), { intervalMs: 60_000 }),
    [env],
  );
  const reads: Reads = { load: useSource(own), fees: useSource(venue), headingRef: part };
  if (session) return <SignedIn {...reads} />;
  const signIn = `/login?redirect=${encodeURIComponent(safeReturnTo(location))}`;
  return <FeesView {...reads} tier={{ state: 'signed-out', signIn }} />;
}

type Reads = {
  load: Loadable<PublicFeeSchedule | null>;
  fees: Loadable<VenuePublicFees>;
  headingRef?: Ref<HTMLHeadingElement>;
};

function SignedIn(reads: Reads) {
  const mode = useVenueMode();
  const charges = chargesOf(reads.load);
  return (
    <FeesVenueFrame mode={mode}>
      <WithVenueTier mode={mode}>
        {(account) => <FeesView {...reads} {...account} programme={<MyTier ownBook={charges} />} />}
      </WithVenueTier>
    </FeesVenueFrame>
  );
}

type AccountReads = {
  tier: TierRead;
  paid: PaidRead;
  stake: StakeRead;
};

const NOTHING: ApiResult<null> = { ok: true, data: null };

export function WithVenueTier({ mode, children }: { mode: VenueMode; children: (reads: AccountReads) => ReactNode }) {
  const api = useVenueApi();
  const { timeZone } = usePreferences();
  const wallet = useTradingWallet();
  const owner = mode.mode === 'on' ? wallet.address : null;
  const made = wallet.source === 'made';
  const tierRead = useResource<VenueFeeTier | null>(
    async (signal) => (owner ? api.feeTier(owner, signal) : NOTHING),
    `venue-fee-tier:${owner ?? ''}`,
  );
  const fillsRead = useResource<{ fills: readonly VenueFill[]; now: number } | null>(
    async (signal) => {
      if (!owner) return NOTHING;
      const now = Date.now();
      const read = await api.fills(owner, new Date(now - PAID_DAYS * DAY_MS).toISOString(), signal);
      return read.ok ? { ok: true, data: { fills: read.data.value, now } } : read;
    },
    `venue-fees-paid:${owner ?? ''}`,
  );
  const stakingRead = useResource<{ value: VenueStaking } | null>(
    async (signal) => (mode.mode === 'on' ? api.staking(signal) : NOTHING),
    `venue-fees-staking:${mode.mode}`,
  );
  const tier = tierRead.resource;
  const fills = fillsRead.resource;
  const asset = tier.status === 'ready' && tier.data ? tier.data.value.schedule.volumeAsset : 'USDC';
  const staking = stakingRead.resource.status === 'ready' ? (stakingRead.resource.data?.value ?? null) : null;
  return (
    <>
      {children({
        tier:
          mode.mode !== 'on'
            ? { state: mode.mode }
            : !owner
              ? { state: 'no-wallet' }
              : tier.status === 'failed'
                ? { state: 'unread', owner, made, retry: tierRead.reload }
                : tier.status === 'ready' && tier.data
                  ? { state: 'ready', owner, made, tier: tier.data }
                  : { state: 'reading', owner, made },
        paid: !owner
          ? { state: mode.mode === 'checking' ? 'loading' : mode.mode === 'off' ? 'off' : 'no-wallet' }
          : fills.status === 'failed'
            ? { state: 'failed', retry: fillsRead.reload }
            : fills.status !== 'ready' || !fills.data
              ? { state: 'loading' }
              : fills.data.fills.length === 0
                ? { state: 'none', asset }
                : {
                    state: 'ready',
                    asset,
                    paid: paidIn(fills.data.fills, asset, fills.data.now, timeZone),
                  },
        stake: staking
          ? { asset: staking.asset, topBps: staking.discountTiers?.reduce((top, x) => Math.max(top, x.discountBps), 0) ?? null }
          : notOffered(stakingRead.resource)
            ? 'not-offered'
            : null,
      })}
    </>
  );
}

const notOffered = (read: Resource<unknown>) => read.status === 'failed' && read.failure.code === 'trade.venue.not_offered';

function chargesOf(load: Loadable<PublicFeeSchedule | null>): boolean {
  return load.status === 'ready' && load.data ? scheduleCharges(load.data) : true;
}

export function FeesView({
  load,
  fees = { status: 'loading' },
  tier = { state: 'signed-out', signIn: '/login' },
  paid = { state: 'signed-out' },
  stake = null,
  programme,
  headingRef,
  sheet,
}: Pick<Reads, 'load' | 'headingRef'> &
  Partial<Pick<Reads, 'fees'> & AccountReads> & {
    sheet?: FeesSheet;
    programme?: ReactNode;
  }) {
  const own = feesCopy.useCopy();
  const { t } = feesRoomCopy.useCopy();
  const { hideBalances, timeZone } = usePreferences();
  const charges = chargesOf(load);
  const blank = load.status === 'empty' || (load.status === 'ready' && load.data === null);
  const published = fees.status === 'ready' ? fees.data : null;
  const builderUnset =
    published !== null && published.value.markets.length > 0 && published.value.markets.every((m) => !m.builderFeeBps.known);
  const scheduleLine = published ? t('readAt', { time: clockTime(Date.parse(published.asOf), timeZone) }) : undefined;
  const discount = tier.state === 'ready' ? (tier.tier.value.account?.stakingDiscount ?? null) : null;
  const test = tier.state === 'ready' && tier.tier.test;
  const [open, setOpen] = useState<FeesSheet | null>(sheet ?? null);
  const close = useCallback(() => setOpen(null), []);
  const vip = useCallback(() => setOpen('vip'), []);
  const ownBook = load.status === 'ready' && load.data && charges ? load.data : null;
  const desk = useProduct() === 'desktop';
  const notices = (
    <>
      {fees.status === 'error' || (fees.status === 'refused' && !venueDoorOff(fees)) || fees.status === 'empty' ? (
        <Notice
          icon="refresh"
          name={t('unreadTitle')}
          sub={t('unreadSub')}
          action={
            fees.status === 'error' ? (
              <Key variant="grey" onClick={fees.retry}>
                {t('retry')}
              </Key>
            ) : undefined
          }
        />
      ) : null}
      {builderUnset ? <Notice name={t('builderUnsetTitle')} sub={t('builderUnsetSub')} /> : null}
      {load.status === 'error' && fees.status !== 'error' ? (
        <Notice
          icon="refresh"
          role="alert"
          name={own.t('failed')}
          action={
            <Key variant="grey" onClick={load.retry}>
              {own.t('retry')}
            </Key>
          }
        />
      ) : null}
      {load.status === 'refused' ? <Notice role="alert" name={refusalCopy(load.code).title} /> : null}
      {blank ? (
        <div data-fees="blank">
          <Notice name={own.t('blankTitle')} sub={own.t('blankBody')} />
        </div>
      ) : null}
    </>
  );
  const onMarkets = published || ownBook ? () => setOpen('markets') : undefined;
  const onStaking = discount ? () => setOpen('staking') : undefined;
  const sheets = (
    <>
      {open === 'markets' ? (
        <Sheet title={t('marketsTitle')} onClose={close} test={false}>
          {published ? <Markets fees={published} /> : null}
          {programme || charges ? null : <OwnBookOff />}
          {ownBook ? <OwnBook schedule={ownBook} /> : null}
        </Sheet>
      ) : null}
      {open === 'staking' && discount ? (
        <StakingSheet discount={discount} builder={published?.value.markets ?? null} test={test} onClose={close} />
      ) : null}
      {open === 'vip' ? (
        <AppScope>
          <VipApply
            onClose={close}
            details={
              <div data-fees="tier-details">
                {tier.state === 'ready' ? <PlacedLine tier={tier} /> : null}
                {programme}
              </div>
            }
          />
        </AppScope>
      ) : null}
    </>
  );
  if (desk)
    return (
      <FeesDesk
        load={fees}
        tier={tier}
        paid={paid}
        stake={stake}
        head={scheduleLine}
        notices={notices}
        hidden={hideBalances}
        headingRef={headingRef}
        onVip={vip}
        onMarkets={onMarkets}
        onStaking={onStaking}
      >
        {sheets}
      </FeesDesk>
    );
  return (
    <AppScope label={t('title')}>
      <div data-room="fees" className={hideBalances ? 'app-hidden' : undefined}>
        <ToolsPage label={t('title')}>
          {tier.state === 'signed-out' ? (
            <div className="app-c12 app-pagehead">
              <h1 className="app-title">{t('title')}</h1>
              <OnlyOn on="desktop">
                <span className="app-label app-t2">{t('lead')}</span>
              </OnlyOn>
              {scheduleLine === undefined ? null : (
                <OnlyOn on="desktop">
                  <span className="app-label app-t3">{scheduleLine}</span>
                </OnlyOn>
              )}
            </div>
          ) : (
            <PageHead title={t('title')} words={t('lead')} aside={scheduleLine} />
          )}
          {notices}
          <TierHero read={tier} fees={published} paid={paid} onVip={vip} headingRef={headingRef} />
          <Column span={8}>
            <VenuePanels load={fees} tier={tier} onMarkets={onMarkets} />
          </Column>
          <Column span={4}>
            <PaidPanel read={paid} />
            <PayLess tier={tier} fees={published} stake={stake} onVip={vip} onStaking={onStaking} />
            <OtherFees fees={published} />
          </Column>
          {sheets}
        </ToolsPage>
      </div>
    </AppScope>
  );
}

function OwnBook({ schedule }: { schedule: PublicFeeSchedule }) {
  const own = feesCopy.useCopy();
  return (
    <>
      <Panel surface="ledger" title={own.t('makerTakerTitle')} headingId="fees-maker-taker">
        <PLine>{own.t('makerTakerBody')}</PLine>
        <div className="app-pline">
          <PanelLink href="/exchange">{own.t('tradeLink')}</PanelLink>
        </div>
      </Panel>
      <div data-fees="network">
        <Panel surface="ledger" title={own.t('networkTitle')} headingId="fees-network">
          <PLine>
            <strong>{own.t('networkLine')}</strong>
          </PLine>
          <PLine>{own.t('networkBody')}</PLine>
        </Panel>
      </div>
      <Groups schedule={schedule} />
    </>
  );
}

function Groups({ schedule }: { schedule: PublicFeeSchedule }) {
  const copy = feesCopy.useCopy();
  if (schedule.groups.length === 0)
    return (
      <Panel surface="ledger" title={copy.t('scheduleTitle')}>
        <PLine>{copy.t('noGroups')}</PLine>
      </Panel>
    );
  const tierName = (tierId: string) => (tierId === 'regular' ? copy.t('regular') : tierId);
  const rate = (row: PublicFeeRow | null, role: 'maker' | 'taker') =>
    row === null
      ? copy.t('notSet')
      : row.refusal
        ? copy.t('notAvailable')
        : row.zeroFee
          ? copy.t('zeroFee')
          : bpsAsPercent(role === 'maker' ? row.makerBps : row.takerBps);
  return (
    <>
      <PLine>
        {copy.t('lead')} {copy.t('version', { version: schedule.version })}
      </PLine>
      {schedule.groups.map((group) => (
        <div key={group.pairGroup} data-pair-group={group.pairGroup}>
          <Panel title={copy.t('groupTitle', { group: group.pairGroup })} label={copy.t('groupTitle', { group: group.pairGroup })}>
            {group.isDefault ? <PLine>{copy.t('defaultGroup')}</PLine> : null}
            <PLine>{group.symbols.length > 0 ? copy.t('pairs', { pairs: group.symbols.join(', ') }) : copy.t('noPairs')}</PLine>
            <div className="app-feetable">
              <table className="app-table">
                <thead>
                  <tr>
                    <th scope="col">{copy.t('colTier')}</th>
                    <th scope="col">{copy.t('colMaker')}</th>
                    <th scope="col">{copy.t('colTaker')}</th>
                  </tr>
                </thead>
                <tbody>
                  {schedule.tiers.map((tierId) => {
                    const row = rowFor(group, tierId);
                    return (
                      <tr key={tierId} data-tier={tierId}>
                        <th scope="row">{tierName(tierId)}</th>
                        <td>{rate(row, 'maker')}</td>
                        <td>{rate(row, 'taker')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      ))}
    </>
  );
}
