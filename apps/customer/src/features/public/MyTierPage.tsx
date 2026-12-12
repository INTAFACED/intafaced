import { useId, useMemo, type ReactNode, type Ref } from 'react';
import { Fail, Key, Panel, PLine, Skel } from '@intafaced/ui/app';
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

type HeadingRef = Ref<HTMLHeadingElement>;

export function MyTierPart({ headingRef }: { headingRef?: HeadingRef }) {
  const { session } = useSession();
  const location = useLocation();
  const copy = feeTierCopy.useCopy();
  if (session) return <SignedInTier headingRef={headingRef} />;
  return (
    <Head headingRef={headingRef}>
      <div role="status" data-tier-page="sign-in">
        <h3 className="app-subhead">{copy.t('signInTitle')}</h3>
        <PLine>{copy.t('signInBody')}</PLine>
        <div className="app-panelkeys">
          <Key variant="lime" href={`/login?redirect=${encodeURIComponent(safeReturnTo(location))}`}>
            {copy.t('signInAction')}
          </Key>
        </div>
      </div>
    </Head>
  );
}

function Head({ headingRef, children }: { headingRef?: HeadingRef; children?: ReactNode }) {
  const copy = feeTierCopy.useCopy();
  const heading = useId();
  return (
    <div data-room="my-tier">
      <Panel id="my-tier" headingId={heading} headingRef={headingRef} title={copy.t('title')}>
        <PLine>{copy.t('lead')}</PLine>
        {children}
      </Panel>
    </div>
  );
}

function SignedInTier({ headingRef }: { headingRef?: HeadingRef }) {
  const env = useDataEnv();
  const source = useMemo(() => env.poller.source<FeeTier | null>('my-fee-tier', feeTierFetcher(env.api), { intervalMs: 15_000 }), [env]);
  const schedule = useMemo(
    () => env.poller.source<PublicFeeSchedule | null>('public-fees', publicFeesFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  const published = useSource(schedule);
  const ownBook = !(published.status === 'ready' && published.data && !scheduleCharges(published.data));
  return <MyTierView load={useSource(source)} apply={<VipApply />} venue={<VenueTier />} ownBook={ownBook} headingRef={headingRef} />;
}

export function MyTierView({
  load,
  apply,
  venue,
  ownBook = true,
  headingRef,
}: {
  load: Loadable<FeeTier | null>;
  apply?: ReactNode;
  venue?: ReactNode;
  ownBook?: boolean;
  headingRef?: HeadingRef;
}) {
  const copy = feeTierCopy.useCopy();
  return (
    <>
      <Head headingRef={headingRef}>
        {load.status === 'loading' ? <Skel rows={2} label={copy.t('loading')} /> : null}
        {load.status === 'error' ? (
          <Fail
            icon="refresh"
            name={copy.t('failed')}
            action={
              <Key variant="grey" onClick={load.retry}>
                {copy.t('retry')}
              </Key>
            }
          />
        ) : null}
        {load.status === 'refused' ? <Fail name={refusalCopy(load.code).title} /> : null}
        {load.status === 'empty' || (load.status === 'ready' && load.data === null) ? (
          <div role="status" data-tier-page="blank">
            <h3 className="app-subhead">{copy.t('blankTitle')}</h3>
            <PLine>{copy.t('blankBody')}</PLine>
          </div>
        ) : null}
        {venue ? <div className="app-partbody">{venue}</div> : null}
        {!ownBook ? (
          <div role="status" data-tier-page="own-book-off">
            <h3 className="app-subhead">{copy.t('ownBookOffTitle')}</h3>
            <PLine>{copy.t('ownBookOffBody')}</PLine>
          </div>
        ) : null}
      </Head>
      {load.status === 'ready' && load.data ? ownBook ? <Tier tier={load.data} /> : <Programme tier={load.data} /> : null}
      {apply}
    </>
  );
}

function TierPanel({ page, title, tier, children }: { page: string; title: string; tier?: string; children: ReactNode }) {
  const heading = useId();
  return (
    <div data-tier-page={page}>
      <section className="app-panel" aria-labelledby={heading}>
        <div className="app-panel__head">
          <h2 className="app-head" id={heading} data-tier={tier}>
            {title}
          </h2>
        </div>
        {children}
      </section>
    </div>
  );
}

function Tier({ tier }: { tier: FeeTier }) {
  const copy = feeTierCopy.useCopy();
  const name = (tierId: string) => (tierId === 'regular' ? copy.t('regular') : tierId);
  const { program, volume } = tier;
  const first = program === null && !tier.lastSnapshot && !tier.trial;
  return (
    <>
      {first ? (
        <Panel title={copy.t('firstTitle')}>
          <PLine>{copy.t('firstBody')}</PLine>
          <ul className="app-feelist">
            <li>{copy.t('firstPointVolume')}</li>
            <li>{copy.t('firstPointSnapshot')}</li>
            <li>{copy.t('firstPointVip')}</li>
          </ul>
          <div className="app-panelkeys">
            <Key variant="grey" href="/trade/spot/BTC-USDT">
              {copy.t('firstAction')}
            </Key>
          </div>
        </Panel>
      ) : null}
      <TierPanel page="tier" title={copy.t('yourTier', { tier: name(tier.tier) })} tier={tier.tier}>
        <PLine>
          {tier.trial ? (
            <span data-tier-page="trial">{copy.t('tierFromTrial', { time: snapshotTime(tier.trial.endsAt) })}</span>
          ) : tier.lastSnapshot ? (
            copy.t('tierFromSnapshot', { time: snapshotTime(tier.lastSnapshot.instant) })
          ) : (
            copy.t('tierNoSnapshot')
          )}
        </PLine>
        {program === null ? (
          <p className="app-pline" data-tier-page="thresholds-not-set">
            {copy.t('thresholdsNotSet')}
          </p>
        ) : null}
      </TierPanel>
      {program && volume ? (
        <>
          <TierPanel page="volume" title={copy.t('volumeTitle')}>
            <p className="app-pline" data-volume={volume.amount}>
              <strong>{copy.t('volumeLine', { amount: volume.amount, fills: String(volume.fills) })}</strong>
            </p>
            <p className="app-pline" data-reaches={volume.reaches}>
              {copy.t('reaches', { tier: name(volume.reaches) })}
            </p>
            <p className="app-pline" data-tier-page="next">
              {tier.next
                ? copy.t('nextTier', { tier: name(tier.next.tierId), min: tier.next.minVolume30d, remaining: tier.next.remaining })
                : copy.t('topTier')}
            </p>
            <div className="app-feetable">
              <table className="app-table" aria-label={copy.t('thresholdsTitle')}>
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
            </div>
          </TierPanel>
          <TierPanel page="snapshot" title={copy.t('snapshotTitle')}>
            <p className="app-pline" data-next-snapshot={tier.nextSnapshotAt ?? ''}>
              {!tier.snapshotsRunning
                ? copy.t('snapshotsStopped')
                : tier.nextSnapshotAt
                  ? copy.t('nextSnapshot', { time: snapshotTime(tier.nextSnapshotAt) })
                  : copy.t('noSnapshotTime')}
            </p>
            <p className="app-pline">{copy.t('graceNotSet')}</p>
          </TierPanel>
          <TierPanel page="counts" title={copy.t('countsTitle')}>
            <ul className="app-feelist">
              <li data-counted="spot">{copy.t('counted', { quotes: program.volumeQuotes.join(', ') })}</li>
              {tier.excluded.map((code) => (
                <li key={code} data-excluded={code}>
                  {copy.t(`excluded_${code}` as const)}
                </li>
              ))}
            </ul>
          </TierPanel>
        </>
      ) : null}
      <Benefits
        benefits={program?.benefits ?? null}
        tiers={program ? ['regular', ...program.thresholds.map((threshold) => threshold.tierId)] : []}
        yours={tier.tier}
        name={name}
      />
      <TierPanel page="snapshots" title={copy.t('snapshotsTitle')}>
        {tier.snapshots.length === 0 ? (
          <p className="app-pline">{copy.t('noSnapshots')}</p>
        ) : (
          <div className="app-feetable">
            <table className="app-table">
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
          </div>
        )}
      </TierPanel>
    </>
  );
}

function Programme({ tier }: { tier: FeeTier }) {
  const copy = feeTierCopy.useCopy();
  const name = (tierId: string) => (tierId === 'regular' ? copy.t('regular') : tierId);
  const { program } = tier;
  return (
    <>
      <TierPanel page="programme" title={copy.t('programmeTitle', { tier: name(tier.tier) })} tier={tier.tier}>
        <p className="app-pline">
          {tier.trial ? (
            <span data-tier-page="trial">{copy.t('programmeFromTrial', { time: snapshotTime(tier.trial.endsAt) })}</span>
          ) : (
            copy.t('programmeNoTrial')
          )}
        </p>
      </TierPanel>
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
    <TierPanel page="benefits" title={copy.t('benefitsTitle')}>
      {benefits === null ? (
        <p className="app-pline" data-benefits="not-set">
          {copy.t('benefitsNotSet')}
        </p>
      ) : (
        <>
          <p className="app-pline">{copy.t('benefitsLead')}</p>
          <div className="app-feetable">
            <table className="app-table" aria-label={copy.t('benefitsTitle')}>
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
                      <td data-benefit="subAccountCap">
                        {row.subAccountCap === null ? copy.t('benefitNotSet') : String(row.subAccountCap)}
                      </td>
                      <td data-benefit="withdrawalLimit24h">
                        {row.withdrawalLimit24h === null
                          ? copy.t('benefitNotSet')
                          : copy.t('benefitLimit', { amount: row.withdrawalLimit24h.amount, asset: row.withdrawalLimit24h.asset })}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </TierPanel>
  );
}
