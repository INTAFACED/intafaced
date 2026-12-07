// volt-room: /fees
import { useMemo, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { VenueFees } from './VenueFees';
import { useDataEnv, useSource } from '../../data/hooks';
import { refusalCopy } from '../../data';
import type { Loadable } from '../../data/types';
import { bpsAsPercent, publicFeesFetcher, rowFor, scheduleCharges, type PublicFeeRow, type PublicFeeSchedule } from './fees';
import { feesCopy } from './fees-copy';

/**
 * /fees, on the reading template: the published spot fee schedule for anyone, signed in or not (SP-fees-vip-02, J-cex-spot-10 #2). One table per
 * pair group, one row per tier; a tier the owner left blank in a group reads "not set". The network fee for sending a
 * coin out is its own line, never folded into a trading rate. With our own order book off, every order pays the venue,
 * so the page names that in place of our schedule rather than showing a second rate for the same pair.
 */
export function FeesPage() {
  const env = useDataEnv();
  const source = useMemo(
    () => env.poller.source<PublicFeeSchedule | null>('public-fees', publicFeesFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  return <FeesView load={useSource(source)} venue={<VenueFees />} />;
}

export function FeesView({ load, venue }: { load: Loadable<PublicFeeSchedule | null>; venue?: ReactNode }) {
  const copy = feesCopy.useCopy();
  // Our own schedule is what a fill pays only while our own book runs; off, the venue's rates are the only ones.
  const charges = load.status === 'ready' && load.data ? scheduleCharges(load.data) : true;
  return (
    <div data-room="fees">
      <ReadingTemplate
        title={copy.t('title')}
        description={copy.t(charges ? 'lead' : 'leadVenue')}
        state={{ kind: 'ready' }}
        meta={
          <>
            {load.status === 'ready' && load.data && charges ? <p>{copy.t('version', { version: load.data.version })}</p> : null}
            <p>
              <a className="lt-link lt-link-alone" href="/fees/my-tier">
                {copy.t('myTierLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
              </a>
            </p>
          </>
        }
        body={
          <>
            {venue}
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
              <section role="status" data-fees="blank">
                <h2>{copy.t('blankTitle')}</h2>
                <p>{copy.t('blankBody')}</p>
              </section>
            ) : null}
            {load.status === 'ready' && load.data && charges ? <Groups schedule={load.data} /> : null}
            {!charges ? (
              <section role="status" data-fees="own-book-off" aria-labelledby="fees-own-book-off">
                <h2 id="fees-own-book-off">{copy.t('ownBookOffTitle')}</h2>
                <p>{copy.t('ownBookOffBody')}</p>
              </section>
            ) : null}
          </>
        }
        related={
          <>
            <section aria-labelledby="fees-maker-taker">
              <h2 id="fees-maker-taker">{copy.t('makerTakerTitle')}</h2>
              <p>{copy.t('makerTakerBody')}</p>
              <a className="lt-link lt-link-alone" href="/exchange">
                {copy.t('tradeLink')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
              </a>
            </section>
            {/* Our own withdrawals' network fee; with our book off, a withdrawal is the venue's, listed with its fees above. */}
            {charges ? (
              <section aria-labelledby="fees-network" data-fees="network">
                <h2 id="fees-network">{copy.t('networkTitle')}</h2>
                <p>
                  <strong>{copy.t('networkLine')}</strong>
                </p>
                <p>{copy.t('networkBody')}</p>
              </section>
            ) : null}
          </>
        }
      />
    </div>
  );
}

function Groups({ schedule }: { schedule: PublicFeeSchedule }) {
  const copy = feesCopy.useCopy();
  if (schedule.groups.length === 0) return <p role="status">{copy.t('noGroups')}</p>;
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
      {schedule.groups.map((group) => (
        <section key={group.pairGroup} aria-label={copy.t('groupTitle', { group: group.pairGroup })} data-pair-group={group.pairGroup}>
          <h2>{copy.t('groupTitle', { group: group.pairGroup })}</h2>
          {group.isDefault ? <p>{copy.t('defaultGroup')}</p> : null}
          <p>{group.symbols.length > 0 ? copy.t('pairs', { pairs: group.symbols.join(', ') }) : copy.t('noPairs')}</p>
          <table className="lt-table">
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
        </section>
      ))}
    </>
  );
}
