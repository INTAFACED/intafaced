import { useMemo } from 'react';
import { Fail, Panel, PLine, Skel, Tag } from '@intafaced/ui/app';
import { useDataEnv, useSource } from '../../data/hooks';
import type { Loadable } from '../../data/types';
import { useResource } from '../../shared/resource';
import {
  WalletBar,
  bpsToPercent,
  rateShown,
  useTradingWallet,
  useVenueApi,
  useVenueMode,
  venueApi,
  venueCopy,
  type VenueFeeRates,
  type VenueFeeTier,
  type VenueFeeTiers,
  type VenuePublicFees,
} from '../trade';
import { venueFeesCopy } from './venue-fees-copy';
import { FeesTestMark as TestMark, FeesVenueFrame as VenueFrame } from './venue-fees-kit';
import { Stamp } from '../../shared/Stamp';
import { marketName, sharedNames, venueNote } from '../../data';

type T = ReturnType<typeof venueFeesCopy.useCopy>['t'];
type Rate = VenueFeeRates['makerFeeBps'];

function RateCell({ rate, t }: { rate: Rate; t: T }) {
  if (!rate.known) return <>{t('notSet')}</>;
  const shown = rateShown(rate.value);
  if (shown.kind === 'zero') return <span data-rate="zero">{t('zeroFee')}</span>;
  if (shown.kind === 'rebate') return <span data-rate="rebate">{t('venueRebate', { pct: shown.value })}</span>;
  return <span data-rate="fee">{t('pct', { pct: shown.value })}</span>;
}

function TiersTable({ schedule, current, t, app = false }: { schedule: VenueFeeTiers; current?: string | null; t: T; app?: boolean }) {
  if (!schedule.tiers)
    return (
      <p className={app ? 'app-pline' : undefined} data-fees="venue-tiers-blank">
        {t('tiersNotSet')}
      </p>
    );
  const table = (
    <table className={app ? 'app-table' : 'lt-table'} data-fees="venue-tiers">
      <caption>{t('tiersCaption', { days: String(schedule.volumeDays), asset: schedule.volumeAsset })}</caption>
      <thead>
        <tr>
          <th scope="col">{t('colTier')}</th>
          <th scope="col">{t('colFrom', { asset: schedule.volumeAsset })}</th>
          <th scope="col">{t('colSpotMaker')}</th>
          <th scope="col">{t('colSpotTaker')}</th>
          <th scope="col">{t('colPerpMaker')}</th>
          <th scope="col">{t('colPerpTaker')}</th>
        </tr>
      </thead>
      <tbody>
        {schedule.tiers.map((tier) => (
          <tr key={tier.name} data-tier={tier.name} aria-current={current === tier.name ? 'true' : undefined}>
            <th scope="row">
              <span className={app ? undefined : 'lt-nowrap'}>{tier.name}</span>
              {current === tier.name ? ` (${t('yours')})` : ''}
            </th>
            <td data-align="end" data-cell="from" data-label={t('colFrom', { asset: schedule.volumeAsset })}>
              {tier.fromVolume}
            </td>
            <td data-cell="spot-maker" data-label={t('colSpotMaker')}>
              <RateCell rate={tier.spot.makerFeeBps} t={t} />
            </td>
            <td data-cell="spot-taker" data-label={t('colSpotTaker')}>
              <RateCell rate={tier.spot.takerFeeBps} t={t} />
            </td>
            <td data-cell="perp-maker" data-label={t('colPerpMaker')}>
              <RateCell rate={tier.perpetual.makerFeeBps} t={t} />
            </td>
            <td data-cell="perp-taker" data-label={t('colPerpTaker')}>
              <RateCell rate={tier.perpetual.takerFeeBps} t={t} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return app ? <div className="app-feetable">{table}</div> : table;
}

export function VenueFeesView({ load }: { load: Loadable<VenuePublicFees> }) {
  const { t } = venueFeesCopy.useCopy();
  return (
    <div data-fees="venue">
      <Panel
        headingId="fees-venue"
        title={
          <>
            {t('venueTitle')} {load.status === 'ready' && load.data.value.test ? <AppTestMark /> : null}
          </>
        }
      >
        <PLine>{t('venueLead')}</PLine>
        {load.status === 'loading' ? <Skel rows={3} label={t('loading')} /> : null}
        {load.status === 'error' || load.status === 'refused' || load.status === 'empty' ? (
          <div data-fees="venue-unread">
            <Fail icon="refresh" name={t('unread')} />
          </div>
        ) : null}
        {load.status === 'ready' ? <VenueFeesBody fees={load.data.value} t={t} /> : null}
      </Panel>
    </div>
  );
}

function AppTestMark() {
  const { t } = venueCopy.useCopy();
  return (
    <span data-testid="venue-test" title={t('Venue TEST note')}>
      <Tag test>{t('TEST')}</Tag>
    </span>
  );
}

function VenueFeesBody({ fees, t }: { fees: VenuePublicFees['value']; t: T }) {
  const caps = (kind: 'spot' | 'perpetual') => [
    ...new Set(
      fees.markets
        .filter((m) => m.kind === kind && m.builderFeeCapBps.known)
        .map((m) => bpsToPercent((m.builderFeeCapBps as { value: string }).value)),
    ),
  ];
  const spotCaps = caps('spot');
  const perpCaps = caps('perpetual');
  return (
    <>
      <PLine>
        <span data-testid="fees-venue-name">{t('venueName', { name: fees.venue.displayName })}</span>
      </PLine>
      <h3 className="app-subhead">{t('tiersTitle')}</h3>
      <TiersTable schedule={fees.schedule} t={t} app />
      <h3 className="app-subhead">{t('marketsTitle')}</h3>
      <PLine>{t('marketsRateNote')}</PLine>
      <p className="app-pline" data-fees="builder-cap">
        {t('capLine', {
          spot: spotCaps.length ? spotCaps.map((c) => `${c}%`).join(', ') : t('notSet'),
          perp: perpCaps.length ? perpCaps.map((c) => `${c}%`).join(', ') : t('notSet'),
        })}
      </p>
      <div className="app-feetable">
        <table className="app-table" data-fees="venue-markets">
          <thead>
            <tr>
              <th scope="col">{t('colMarket')}</th>
              <th scope="col">{t('colVenueMaker')}</th>
              <th scope="col">{t('colVenueTaker')}</th>
              <th scope="col">{t('colBuilder')}</th>
              <th scope="col">{t('colCap')}</th>
            </tr>
          </thead>
          <tbody>
            {fees.markets.map((m) => (
              <tr key={m.symbol} data-market={m.symbol}>
                <MarketHead symbol={m.symbol} all={fees.markets} venue={fees.venue.displayName} />
                <td data-cell="venue-maker" data-label={t('colVenueMaker')}>
                  <RateCell rate={m.makerFeeBps} t={t} />
                </td>
                <td data-cell="venue-taker" data-label={t('colVenueTaker')}>
                  <RateCell rate={m.takerFeeBps} t={t} />
                </td>
                <td data-cell="builder-fee" data-label={t('colBuilder')}>
                  {m.builderFeeBps.known ? (
                    <>
                      {t('pct', { pct: bpsToPercent(m.builderFeeBps.value) })}
                      {m.kind === 'spot' ? ` ${t('onSell')}` : ''}
                    </>
                  ) : (
                    t('notSet')
                  )}
                </td>
                <td data-cell="builder-cap" data-label={t('colCap')}>
                  {m.builderFeeCapBps.known ? t('pct', { pct: bpsToPercent(m.builderFeeCapBps.value) }) : t('notSet')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {fees.withdrawal !== undefined ? <WithdrawalTerms terms={fees.withdrawal} t={t} /> : null}
    </>
  );
}

function WithdrawalTerms({ terms, t }: { terms: VenuePublicFees['value']['withdrawal']; t: T }) {
  if (!terms) {
    return (
      <section aria-labelledby="fees-withdrawal" data-fees="withdrawal">
        <h3 className="app-subhead" id="fees-withdrawal">
          {t('withdrawalTitle', { asset: 'USDC' })}
        </h3>
        <p className="app-pline" data-cell="withdrawal-none">
          {t('withdrawalNone')}
        </p>
        <PLine>{t('withdrawalNoTradingFee')}</PLine>
      </section>
    );
  }
  const { asset } = terms;
  return (
    <section aria-labelledby="fees-withdrawal" data-fees="withdrawal">
      <h3 className="app-subhead" id="fees-withdrawal">
        {t('withdrawalTitle', { asset })}
      </h3>
      <ul className="app-feelist">
        <li data-cell="withdrawal-fee" data-value={terms.fee.known ? terms.fee.value : ''}>
          {terms.fee.known ? t('withdrawalFee', { amount: terms.fee.value, asset }) : t('withdrawalFeeUnpublished')}
        </li>
        <li data-cell="withdrawal-network-fee" data-value={terms.networkFee.known ? terms.networkFee.value : ''}>
          {terms.networkFee.known
            ? t('withdrawalNetworkFee', { amount: terms.networkFee.value, asset })
            : t('withdrawalNetworkFeeUnpublished')}
        </li>
        <li data-cell="withdrawal-arrival">
          {terms.arrivalSeconds === null
            ? t('withdrawalArrivalUnpublished')
            : t('withdrawalArrival', { minutes: String(Math.max(1, Math.ceil(terms.arrivalSeconds / 60))) })}
        </li>
      </ul>
      <PLine>{t('withdrawalNoTradingFee')}</PLine>
    </section>
  );
}

export function VenueFees() {
  const env = useDataEnv();
  const source = useMemo(
    () => env.poller.source<VenuePublicFees>('venue-public-fees', (signal) => venueApi(env.api).publicFees(signal), { intervalMs: 60_000 }),
    [env],
  );
  return <VenueFeesView load={useSource(source)} />;
}

export function VenueTier() {
  const mode = useVenueMode();
  if (mode.mode !== 'on') return null;
  return (
    <VenueFrame mode={mode}>
      <VenueTierBody />
    </VenueFrame>
  );
}

function VenueTierBody() {
  const { t } = venueFeesCopy.useCopy();
  const trading = useTradingWallet();
  const owner = trading.address;
  return (
    <section aria-labelledby="tier-venue" data-tier-page="venue">
      <h2 id="tier-venue">{t('tierTitle')}</h2>
      <p>{t('tierLead')}</p>
      {trading.source === 'made' ? (
        <p data-tier-owner="made">
          {t('tierMadeWallet')}{' '}
          <span className="lt-mono lt-wrap" data-testid="tier-made-address">
            {trading.address}
          </span>
        </p>
      ) : (
        <WalletBar />
      )}
      {owner ? <OwnerTier owner={owner} /> : null}
    </section>
  );
}

function OwnerTier({ owner }: { owner: string }) {
  const api = useVenueApi();
  const { resource } = useResource((signal) => api.feeTier(owner, signal), `venue-fee-tier:${owner}`);
  const { resource: fees } = useResource((signal) => api.publicFees(signal), 'venue-public-fees:tier');
  const { t } = venueFeesCopy.useCopy();
  if (resource.status === 'loading') return <p role="status">{t('loading')}</p>;
  if (resource.status !== 'ready') return <p role="alert">{t('unread')}</p>;
  return <VenueTierView tier={resource.data} builder={fees.status === 'ready' ? fees.data.value.markets : null} />;
}

type Discount = NonNullable<NonNullable<VenueFeeTier['value']['account']>['stakingDiscount']>;
type BuilderRows = VenuePublicFees['value']['markets'] | null;

function StakingDiscountView({ discount, builder, t }: { discount: Discount; builder: BuilderRows; t: T }) {
  const pct = bpsToPercent(String(discount.discountBps));
  return (
    <section data-testid="tier-staking" aria-labelledby="tier-staking-title">
      <h3 id="tier-staking-title">{t('stakingTitle')}</h3>
      <p
        data-testid="tier-staking-line"
        data-tier={discount.tierName ?? ''}
        data-discount={discount.discountBps}
        data-counted={discount.countedStake}
      >
        {discount.tierName
          ? t('stakingLine', { amount: discount.countedStake, asset: discount.asset, tier: discount.tierName, pct })
          : t('stakingNone', { amount: discount.countedStake, asset: discount.asset })}
      </p>
      <p className="lt-hint" data-testid="tier-staking-builder">
        {t('stakingBuilderNote')}
      </p>
      <table className="lt-table" data-fees="staking-markets">
        <thead>
          <tr>
            <th scope="col">{t('colMarket')}</th>
            <th scope="col">{t('colVenueMakerBefore')}</th>
            <th scope="col">{t('colVenueMakerAfter')}</th>
            <th scope="col">{t('colVenueTakerBefore')}</th>
            <th scope="col">{t('colVenueTakerAfter')}</th>
            <th scope="col">{t('colBuilder')}</th>
          </tr>
        </thead>
        <tbody>
          {discount.markets.map((m) => {
            const ours = builder?.find((b) => b.symbol === m.symbol)?.builderFeeBps ?? null;
            const bps = (r: Rate) => (r.known ? r.value : '');
            return (
              <tr key={m.symbol} data-market={m.symbol}>
                <MarketHead symbol={m.symbol} all={discount.markets} />
                <td data-cell="maker-before" data-label={t('colVenueMakerBefore')} data-value={bps(m.before.makerFeeBps)}>
                  <RateCell rate={m.before.makerFeeBps} t={t} />
                </td>
                <td data-cell="maker-after" data-label={t('colVenueMakerAfter')} data-value={bps(m.after.makerFeeBps)}>
                  <RateCell rate={m.after.makerFeeBps} t={t} />
                </td>
                <td data-cell="taker-before" data-label={t('colVenueTakerBefore')} data-value={bps(m.before.takerFeeBps)}>
                  <RateCell rate={m.before.takerFeeBps} t={t} />
                </td>
                <td data-cell="taker-after" data-label={t('colVenueTakerAfter')} data-value={bps(m.after.takerFeeBps)}>
                  <RateCell rate={m.after.takerFeeBps} t={t} />
                </td>
                <td
                  data-cell="builder-fee"
                  data-label={t('colBuilder')}
                  data-value={builder === null ? undefined : ours?.known ? ours.value : ''}
                >
                  {builder === null
                    ? t('loading')
                    : ours === null
                      ? t('notOffered')
                      : ours.known
                        ? t('pct', { pct: bpsToPercent(ours.value) })
                        : t('notSet')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p>
        <a className="lt-link lt-link-alone" href="/trade/staking">
          {t('stakingMore')}
        </a>
      </p>
    </section>
  );
}

export function VenueTierView({ tier, builder = null }: { tier: VenueFeeTier; builder?: BuilderRows }) {
  const { t } = venueFeesCopy.useCopy();
  const a = tier.value.account;
  const tiers = tier.value.schedule.tiers;
  const at = tiers && a?.tierName ? tiers.findIndex((x) => x.name === a.tierName) : -1;
  const next = tiers && at >= 0 ? (tiers[at + 1] ?? null) : null;
  return (
    <div data-testid="venue-tier">
      <TestMark test={tier.test} />
      <dl className="lt-kv">
        <div>
          <dt>{t('yourTier')}</dt>
          <dd data-cell="tier">{a?.tierName ?? t('notReported')}</dd>
        </div>
        <div>
          <dt>{t('volumeCounted', { days: String(tier.value.schedule.volumeDays) })}</dt>
          <dd className="lt-mono" data-cell="volume">
            {a?.volume.known ? `${a.volume.value} ${tier.value.schedule.volumeAsset}` : t('notReported')}
          </dd>
        </div>
        <div>
          <dt>{t('updatedAt')}</dt>
          <dd data-cell="updated">
            {a?.tierUpdatedAt ? (
              <time dateTime={a.tierUpdatedAt}>
                <Stamp at={a.tierUpdatedAt} />
              </time>
            ) : (
              t('notReported')
            )}
          </dd>
        </div>
        <div>
          <dt>{t('yourSpotRates')}</dt>
          <dd data-cell="spot-rates">
            <RatesLine rates={a?.spot ?? null} t={t} />
          </dd>
        </div>
        <div>
          <dt>{t('nextThreshold')}</dt>
          <dd data-cell="next">
            {next
              ? t('nextLine', { name: next.name, from: next.fromVolume, asset: tier.value.schedule.volumeAsset })
              : at >= 0
                ? t('topTier')
                : t('notReported')}
          </dd>
        </div>
      </dl>
      <p>
        <small>{t('updateRule')}</small>
      </p>
      <TiersTable schedule={tier.value.schedule} current={a?.tierName ?? null} t={t} />
      {a?.stakingDiscount ? <StakingDiscountView discount={a.stakingDiscount} builder={builder} t={t} /> : null}
    </div>
  );
}

function RatesLine({ rates, t }: { rates: VenueFeeRates | null; t: T }) {
  if (!rates || (!rates.makerFeeBps.known && !rates.takerFeeBps.known)) return <>{t('eachMarket')}</>;
  return (
    <>
      {t('maker')} <RateCell rate={rates.makerFeeBps} t={t} />, {t('taker')} <RateCell rate={rates.takerFeeBps} t={t} />
    </>
  );
}

function MarketHead({ symbol, all, venue }: { symbol: string; all: readonly { symbol: string }[]; venue?: string }) {
  const note = venueNote(symbol, sharedNames(all.map((market) => market.symbol)), venue);
  return (
    <th scope="row">
      {marketName(symbol)}
      {note ? <span className="app-t2"> {note.replace(' · ', '')}</span> : null}
    </th>
  );
}
