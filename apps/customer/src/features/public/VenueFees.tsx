import { PanelLink, Sheet } from '@intafaced/ui/app';
import { bpsToPercent, rateShown, type VenueFeeRates, type VenueFeeTier, type VenueFeeTiers, type VenuePublicFees } from '../trade';
import { venueFeesCopy } from './venue-fees-copy';
import { FeesTestMark as TestMark } from './venue-fees-kit';
import { marketName, sharedNames, venueNote } from '../../data';
import { Stamp } from '../../shared/Stamp';

type T = ReturnType<typeof venueFeesCopy.useCopy>['t'];
type Rate = VenueFeeRates['makerFeeBps'];

export function RateCell({ rate, t }: { rate: Rate; t: T }) {
  if (!rate.known) return <>{t('notSet')}</>;
  const shown = rateShown(rate.value);
  if (shown.kind === 'zero') return <span data-rate="zero">{t('zeroFee')}</span>;
  if (shown.kind === 'rebate') return <span data-rate="rebate">{t('venueRebate', { pct: shown.value })}</span>;
  return <span data-rate="fee">{t('pct', { pct: shown.value })}</span>;
}

function TiersTable({ schedule, current, t }: { schedule: VenueFeeTiers; current?: string | null; t: T }) {
  if (!schedule.tiers) return <p data-fees="venue-tiers-blank">{t('tiersNotSet')}</p>;
  return (
    <table className="lt-table" data-fees="venue-tiers">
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
              <span className="lt-nowrap">{tier.name}</span>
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
}

export function MarketLabel({ symbol, all, venue }: { symbol: string; all: readonly { symbol: string }[]; venue?: string }) {
  const note = venueNote(symbol, sharedNames(all.map((market) => market.symbol)), venue);
  return (
    <>
      {marketName(symbol)}
      {note ? <span className="app-t2"> {note.replace(' · ', '')}</span> : null}
    </>
  );
}

export function BuilderFeeCell({ market, t }: { market: VenuePublicFees['value']['markets'][number]; t: T }) {
  if (!market.builderFeeBps.known) return <>{t('notSet')}</>;
  const onSell = market.kind === 'spot' ? ` ${t('onSell')}` : '';
  return (
    <>
      {t('pct', { pct: bpsToPercent(market.builderFeeBps.value) })}
      {onSell}
    </>
  );
}

type Discount = NonNullable<NonNullable<VenueFeeTier['value']['account']>['stakingDiscount']>;
type BuilderRows = VenuePublicFees['value']['markets'] | null;

function StakingLine({ discount, className, t }: { discount: Discount; className?: string; t: T }) {
  const pct = bpsToPercent(String(discount.discountBps));
  return (
    <p
      className={className}
      data-testid="tier-staking-line"
      data-tier={discount.tierName ?? ''}
      data-discount={discount.discountBps}
      data-counted={discount.countedStake}
    >
      {discount.tierName
        ? t('stakingLine', {
            amount: discount.countedStake,
            asset: discount.asset,
            tier: discount.tierName,
            pct,
          })
        : t('stakingNone', { amount: discount.countedStake, asset: discount.asset })}
    </p>
  );
}

function StakingTable({ discount, builder, className, t }: { discount: Discount; builder: BuilderRows; className: string; t: T }) {
  return (
    <table className={className} data-fees="staking-markets">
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
              <th scope="row">
                <MarketLabel symbol={m.symbol} all={discount.markets} />
              </th>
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
  );
}

function StakingDiscountView({ discount, builder, t }: { discount: Discount; builder: BuilderRows; t: T }) {
  return (
    <section data-testid="tier-staking" aria-labelledby="tier-staking-title">
      <h3 id="tier-staking-title">{t('stakingTitle')}</h3>
      <StakingLine discount={discount} t={t} />
      <p className="lt-hint" data-testid="tier-staking-builder">
        {t('stakingBuilderNote')}
      </p>
      <StakingTable discount={discount} builder={builder} className="lt-table" t={t} />
      <p>
        <a className="lt-link lt-link-alone" href="/trade/staking">
          {t('stakingMore')}
        </a>
      </p>
    </section>
  );
}

export function StakingSheet({
  discount,
  builder,
  test,
  onClose,
}: {
  discount: Discount;
  builder: BuilderRows;
  test: boolean;
  onClose: () => void;
}) {
  const { t } = venueFeesCopy.useCopy();
  return (
    <div data-testid="tier-staking">
      <Sheet title={t('stakingTitle')} onClose={onClose} test={test}>
        <StakingLine discount={discount} className="app-pline" t={t} />
        <p className="app-pline" data-testid="tier-staking-builder">
          {t('stakingBuilderNote')}
        </p>
        <div className="app-feetable" role="region" aria-label={t('stakingTitle')} tabIndex={0}>
          <StakingTable discount={discount} builder={builder} className="app-table" t={t} />
        </div>
        <div className="app-pline">
          <PanelLink href="/trade/staking">{t('stakingMore')}</PanelLink>
        </div>
      </Sheet>
    </div>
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
              ? t('nextLine', {
                  name: next.name,
                  from: next.fromVolume,
                  asset: tier.value.schedule.volumeAsset,
                })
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
