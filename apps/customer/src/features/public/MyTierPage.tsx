// volt-room: /fees/my-tier
import { useMemo, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FirstState, ReadingTemplate } from '@intafaced/ui/lit/templates';
import { BadgePercent } from 'lucide-react';
import { useDataEnv, useSource } from '../../data/hooks';
import { refusalCopy } from '../../data';
import type { Loadable } from '../../data/types';
import { useLocation } from '../../app/location';
import { safeReturnTo } from '../../app/navigation';
import { useSession } from '../session';
import { feeTierFetcher, snapshotTime, type FeeTier, type FeeTierBenefits } from './fee-tier';
import { publicFeesFetcher, scheduleCharges, type PublicFeeSchedule } from './fees';
import { feeTierCopy } from './fee-tier-copy';
import { VipApply } from './VipApply';
import { VenueTier } from './VenueFees';
import { isHiddenPath } from '../../app/feature-registry';

/**
 * /fees/my-tier: the person's own fee tier (SP-fees-vip-03, J-cex-spot-10 #5-#6). The tier their next order keeps,
 * the volume counted toward the next snapshot and what it reaches, the next threshold, when the next snapshot runs,
 * what is counted and what is not, and the snapshot rows with the figures each used. A rule the owner left blank says
 * so; nothing is a sample.
 */
export function MyTierPage() {
  const { session } = useSession();
  const location = useLocation();
  const copy = feeTierCopy.useCopy();
  if (!session) {
    return (
      <div data-room="my-tier">
        <ReadingTemplate
          title={copy.t('title')}
          description={copy.t('lead')}
          state={{ kind: 'ready' }}
          body={
            <section role="status" data-tier-page="sign-in">
              <h2>{copy.t('signInTitle')}</h2>
              <p>{copy.t('signInBody')}</p>
              <a className="lt-button lt-button-primary" href={`/login?redirect=${encodeURIComponent(safeReturnTo(location))}`}>
                {copy.t('signInAction')}
              </a>
            </section>
          }
        />
      </div>
    );
  }
  return <SignedInTier />;
}

function SignedInTier() {
  const env = useDataEnv();
  const source = useMemo(() => env.poller.source<FeeTier | null>('my-fee-tier', feeTierFetcher(env.api), { intervalMs: 15_000 }), [env]);
  const schedule = useMemo(
    () => env.poller.source<PublicFeeSchedule | null>('public-fees', publicFeesFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  const published = useSource(schedule);
  const ownBook = !(published.status === 'ready' && published.data && !scheduleCharges(published.data));
  return <MyTierView load={useSource(source)} apply={<VipApply />} venue={<VenueTier />} ownBook={ownBook} />;
}

/** `apply` is the VIP application: shown whatever the tier read answers, so a pending application stays in view. */
/** `venue` is the venue's own tier for the connected wallet (J-cex-spot-10 #6), beside our programme's. */
/**
 * `ownBook` false: our own order book is off, so every order pays the venue's tier, by the venue's own volume window, and
 * our programme (its 30-day volume, snapshots and thresholds) counts nothing; the page names that instead of a second
 * tier and a second volume window.
 */
export function MyTierView({
  load,
  apply,
  venue,
  ownBook = true,
}: {
  load: Loadable<FeeTier | null>;
  apply?: ReactNode;
  venue?: ReactNode;
  ownBook?: boolean;
}) {
  const copy = feeTierCopy.useCopy();
  return (
    <div data-room="my-tier">
      <ReadingTemplate
        title={copy.t('title')}
        description={copy.t('lead')}
        state={{ kind: 'ready' }}
        body={
          <>
            {load.status === 'loading' ? <p role="status">{copy.t('loading')}</p> : null}
            {load.status === 'error' ? (
              <p role="alert">
                {copy.t('failed')}{' '}
                <Button tone="quiet" onClick={load.retry}>
                  {copy.t('retry')}
                </Button>
              </p>
            ) : null}
            {load.status === 'refused' ? <p role="alert">{refusalCopy(load.code).title}</p> : null}
            {load.status === 'empty' || (load.status === 'ready' && load.data === null) ? (
              <section role="status" data-tier-page="blank">
                <h2>{copy.t('blankTitle')}</h2>
                <p>{copy.t('blankBody')}</p>
              </section>
            ) : null}
            {venue}
            {load.status === 'ready' && load.data && ownBook ? <Tier tier={load.data} /> : null}
            {!ownBook ? (
              <section role="status" data-tier-page="own-book-off" aria-labelledby="tier-own-book-off">
                <h2 id="tier-own-book-off">{copy.t('ownBookOffTitle')}</h2>
                <p>{copy.t('ownBookOffBody')}</p>
              </section>
            ) : null}
            {load.status === 'ready' && load.data && !ownBook ? <Programme tier={load.data} /> : null}
            {apply}
          </>
        }
        related={
          isHiddenPath('/fees') ? undefined : (
            <p>
              <a className="lt-link lt-link-alone" href="/fees">
                {copy.t('feesLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
              </a>
            </p>
          )
        }
      />
    </div>
  );
}

function Tier({ tier }: { tier: FeeTier }) {
  const copy = feeTierCopy.useCopy();
  const name = (tierId: string) => (tierId === 'regular' ? copy.t('regular') : tierId);
  const { program, volume } = tier;
  // A new trader on a programme with no tiers published yet: what this page will track, and where to start.
  const first = program === null && !tier.lastSnapshot && !tier.trial;
  return (
    <>
      {first ? (
        <FirstState
          level={2}
          icon={<BadgePercent size={24} />}
          title={copy.t('firstTitle')}
          body={copy.t('firstBody')}
          points={[copy.t('firstPointVolume'), copy.t('firstPointSnapshot'), copy.t('firstPointVip')]}
          action={{ label: copy.t('firstAction'), href: '/trade/spot/BTC-USDT' }}
        />
      ) : null}
      <section aria-label={copy.t('yourTier', { tier: name(tier.tier) })} data-tier-page="tier">
        <h2 data-tier={tier.tier}>{copy.t('yourTier', { tier: name(tier.tier) })}</h2>
        <p>
          {tier.trial ? (
            <span data-tier-page="trial">{copy.t('tierFromTrial', { time: snapshotTime(tier.trial.endsAt) })}</span>
          ) : tier.lastSnapshot ? (
            copy.t('tierFromSnapshot', { time: snapshotTime(tier.lastSnapshot.instant) })
          ) : (
            copy.t('tierNoSnapshot')
          )}
        </p>
        {program === null ? <p data-tier-page="thresholds-not-set">{copy.t('thresholdsNotSet')}</p> : null}
      </section>
      {program && volume ? (
        <>
          <section aria-label={copy.t('volumeTitle')} data-tier-page="volume">
            <h2>{copy.t('volumeTitle')}</h2>
            <p data-volume={volume.amount}>
              <strong>{copy.t('volumeLine', { amount: volume.amount, fills: String(volume.fills) })}</strong>
            </p>
            <p data-reaches={volume.reaches}>{copy.t('reaches', { tier: name(volume.reaches) })}</p>
            <p data-tier-page="next">
              {tier.next
                ? copy.t('nextTier', { tier: name(tier.next.tierId), min: tier.next.minVolume30d, remaining: tier.next.remaining })
                : copy.t('topTier')}
            </p>
            <table className="lt-table" aria-label={copy.t('thresholdsTitle')}>
              <thead>
                <tr>
                  <th scope="col">{copy.t('colTier')}</th>
                  <th scope="col">{copy.t('colFrom')}</th>
                </tr>
              </thead>
              <tbody>
                {program.thresholds.map((threshold) => (
                  <tr key={threshold.tierId} data-threshold={threshold.tierId}>
                    <th scope="row">{name(threshold.tierId)}</th>
                    <td>{threshold.minVolume30d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section aria-label={copy.t('snapshotTitle')} data-tier-page="snapshot">
            <h2>{copy.t('snapshotTitle')}</h2>
            <p data-next-snapshot={tier.nextSnapshotAt ?? ''}>
              {!tier.snapshotsRunning
                ? copy.t('snapshotsStopped')
                : tier.nextSnapshotAt
                  ? copy.t('nextSnapshot', { time: snapshotTime(tier.nextSnapshotAt) })
                  : copy.t('noSnapshotTime')}
            </p>
            <p>{copy.t('graceNotSet')}</p>
          </section>
          <section aria-label={copy.t('countsTitle')} data-tier-page="counts">
            <h2>{copy.t('countsTitle')}</h2>
            <ul>
              <li data-counted="spot">{copy.t('counted', { quotes: program.volumeQuotes.join(', ') })}</li>
              {tier.excluded.map((code) => (
                <li key={code} data-excluded={code}>
                  {copy.t(`excluded_${code}` as const)}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
      <Benefits
        benefits={program?.benefits ?? null}
        tiers={program ? ['regular', ...program.thresholds.map((threshold) => threshold.tierId)] : []}
        yours={tier.tier}
        name={name}
      />
      <section aria-label={copy.t('snapshotsTitle')} data-tier-page="snapshots">
        <h2>{copy.t('snapshotsTitle')}</h2>
        {tier.snapshots.length === 0 ? (
          <p>{copy.t('noSnapshots')}</p>
        ) : (
          <table className="lt-table">
            <thead>
              <tr>
                <th scope="col">{copy.t('colTime')}</th>
                <th scope="col">{copy.t('colTier')}</th>
                <th scope="col">{copy.t('colVolume')}</th>
                <th scope="col">{copy.t('colTrades')}</th>
                <th scope="col">{copy.t('colVersion')}</th>
              </tr>
            </thead>
            <tbody>
              {tier.snapshots.map((row) => (
                <tr key={row.key} data-snapshot={row.key}>
                  <th scope="row">{snapshotTime(row.instant)}</th>
                  <td>{name(row.tierId)}</td>
                  <td>{row.volume30d}</td>
                  <td>{row.countedFills}</td>
                  <td>{row.scheduleVersion}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}

/**
 * Our VIP programme's own part with our own book off (J-cex-spot-10 #7): the venue sets the person's rates, and our
 * programme still gives its benefits. The benefits tier the person is on, a VIP trial's until it ends or else the
 * regular one, and the benefits table; never a volume window, thresholds or snapshots of ours, which count nothing.
 */
function Programme({ tier }: { tier: FeeTier }) {
  const copy = feeTierCopy.useCopy();
  const name = (tierId: string) => (tierId === 'regular' ? copy.t('regular') : tierId);
  const { program } = tier;
  return (
    <>
      <section aria-labelledby="tier-programme-title" data-tier-page="programme">
        <h2 id="tier-programme-title" data-tier={tier.tier}>
          {copy.t('programmeTitle', { tier: name(tier.tier) })}
        </h2>
        <p>
          {tier.trial ? (
            <span data-tier-page="trial">{copy.t('programmeFromTrial', { time: snapshotTime(tier.trial.endsAt) })}</span>
          ) : (
            copy.t('programmeNoTrial')
          )}
        </p>
      </section>
      <Benefits
        benefits={program?.benefits ?? null}
        tiers={program ? ['regular', ...program.thresholds.map((threshold) => threshold.tierId)] : []}
        yours={tier.tier}
        name={name}
      />
    </>
  );
}

const NOT_SET = { prioritySupport: null, vipPortal: null, ambassador: null, subAccountCap: null, withdrawalLimit24h: null } as const;

/**
 * The owner's benefits table: one row per tier of the programme, lowest first, the person's own marked. A cell the owner
 * left blank, or a tier with no row, says "not set".
 */
function Benefits({
  benefits,
  tiers,
  yours,
  name,
}: {
  benefits: readonly FeeTierBenefits[] | null;
  tiers: readonly string[];
  yours: string;
  name: (tierId: string) => string;
}) {
  const copy = feeTierCopy.useCopy();
  const flag = (value: boolean | null) => (value === null ? copy.t('benefitNotSet') : value ? copy.t('benefitYes') : copy.t('benefitNo'));
  return (
    <section aria-labelledby="tier-benefits-title" data-tier-page="benefits">
      <h2 id="tier-benefits-title">{copy.t('benefitsTitle')}</h2>
      {benefits === null ? (
        <p data-benefits="not-set">{copy.t('benefitsNotSet')}</p>
      ) : (
        <>
          <p>{copy.t('benefitsLead')}</p>
          <table className="lt-table" aria-labelledby="tier-benefits-title">
            <thead>
              <tr>
                <th scope="col">{copy.t('colTier')}</th>
                <th scope="col">{copy.t('colPrioritySupport')}</th>
                <th scope="col">{copy.t('colVipPortal')}</th>
                <th scope="col">{copy.t('colAmbassador')}</th>
                <th scope="col">{copy.t('colSubAccountCap')}</th>
                <th scope="col">{copy.t('colWithdrawalLimit')}</th>
              </tr>
            </thead>
            <tbody>
              {tiers
                .map((tierId) => benefits.find((row) => row.tierId === tierId) ?? { ...NOT_SET, tierId })
                .map((row) => (
                  <tr key={row.tierId} data-benefits={row.tierId} aria-current={row.tierId === yours ? 'true' : undefined}>
                    <th scope="row">{row.tierId === yours ? copy.t('benefitYours', { tier: name(row.tierId) }) : name(row.tierId)}</th>
                    <td data-benefit="prioritySupport">{flag(row.prioritySupport)}</td>
                    <td data-benefit="vipPortal">{flag(row.vipPortal)}</td>
                    <td data-benefit="ambassador">{flag(row.ambassador)}</td>
                    <td data-benefit="subAccountCap">{row.subAccountCap === null ? copy.t('benefitNotSet') : String(row.subAccountCap)}</td>
                    <td data-benefit="withdrawalLimit24h">
                      {row.withdrawalLimit24h === null
                        ? copy.t('benefitNotSet')
                        : copy.t('benefitLimit', { amount: row.withdrawalLimit24h.amount, asset: row.withdrawalLimit24h.asset })}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}
