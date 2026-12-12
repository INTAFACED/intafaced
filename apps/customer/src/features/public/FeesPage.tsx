import { useMemo, useRef, type ReactNode } from 'react';
import { Column, Key, Notice, Panel, PanelLink, PLine, Skel, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../../shared/app-system';
import { VenueFees } from './VenueFees';
import { useDataEnv, useSource } from '../../data/hooks';
import { refusalCopy } from '../../data';
import type { Loadable } from '../../data/types';
import { bpsAsPercent, publicFeesFetcher, rowFor, scheduleCharges, type PublicFeeRow, type PublicFeeSchedule } from './fees';
import { feesCopy } from './fees-copy';
import { MyTierPart } from './MyTierPage';
import { useFocusStep } from '../../shared/focus-step';

type FeesPart = 'my-tier';

export function feesPart(search: string): FeesPart | undefined {
  return new URLSearchParams(search).get('at') === 'my-tier' ? 'my-tier' : undefined;
}

export function FeesPage({ at }: { at?: FeesPart } = {}) {
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  const env = useDataEnv();
  const source = useMemo(
    () => env.poller.source<PublicFeeSchedule | null>('public-fees', publicFeesFetcher(env.api), { intervalMs: 60_000 }),
    [env],
  );
  return <FeesView load={useSource(source)} venue={<VenueFees />} tier={at ? <MyTierPart headingRef={part} /> : undefined} />;
}

export function FeesView({ load, venue, tier }: { load: Loadable<PublicFeeSchedule | null>; venue?: ReactNode; tier?: ReactNode }) {
  const copy = feesCopy.useCopy();
  const charges = load.status === 'ready' && load.data ? scheduleCharges(load.data) : true;
  const blank = load.status === 'empty' || (load.status === 'ready' && load.data === null);
  return (
    <AppScope label={copy.t('title')}>
      <div data-room="fees">
        <ToolsPage label={copy.t('title')}>
          <div className="app-c12 app-pagehead">
            <h1 className="app-title">{copy.t('title')}</h1>
            <span className="app-label app-t2">{copy.t(charges ? 'lead' : 'leadVenue')}</span>
            {load.status === 'ready' && load.data && charges ? (
              <span className="app-label app-t3">{copy.t('version', { version: load.data.version })}</span>
            ) : null}
          </div>
          {load.status === 'error' ? (
            <Notice
              icon="refresh"
              role="alert"
              name={copy.t('failed')}
              action={
                <Key variant="grey" onClick={load.retry}>
                  {copy.t('retry')}
                </Key>
              }
            />
          ) : null}
          {load.status === 'refused' ? <Notice role="alert" name={refusalCopy(load.code).title} /> : null}
          {blank ? (
            <div data-fees="blank">
              <Notice name={copy.t('blankTitle')} sub={copy.t('blankBody')} />
            </div>
          ) : null}
          {!charges ? (
            <div data-fees="own-book-off">
              <Notice icon="trade" name={copy.t('ownBookOffTitle')} sub={copy.t('ownBookOffBody')} />
            </div>
          ) : null}
          <Column span={8}>
            {tier}
            {venue}
            {load.status === 'loading' ? (
              <Panel title={copy.t('scheduleTitle')}>
                <Skel rows={3} label={copy.t('loading')} />
              </Panel>
            ) : null}
            {load.status === 'ready' && load.data && charges ? <Groups schedule={load.data} /> : null}
          </Column>
          <Column span={4}>
            {tier ? null : (
              <Panel title={copy.t('tierTitle')}>
                <PLine>{copy.t('tierBody')}</PLine>
                <div className="app-pline">
                  <PanelLink href="/fees/my-tier">{copy.t('myTierLink')}</PanelLink>
                </div>
              </Panel>
            )}
            <Panel title={copy.t('makerTakerTitle')} headingId="fees-maker-taker">
              <PLine>{copy.t('makerTakerBody')}</PLine>
              <div className="app-pline">
                <PanelLink href="/exchange">{copy.t('tradeLink')}</PanelLink>
              </div>
            </Panel>
            {charges ? (
              <div data-fees="network">
                <Panel title={copy.t('networkTitle')} headingId="fees-network">
                  <PLine>
                    <strong>{copy.t('networkLine')}</strong>
                  </PLine>
                  <PLine>{copy.t('networkBody')}</PLine>
                </Panel>
              </div>
            ) : null}
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}

function Groups({ schedule }: { schedule: PublicFeeSchedule }) {
  const copy = feesCopy.useCopy();
  if (schedule.groups.length === 0)
    return (
      <Panel title={copy.t('scheduleTitle')}>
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
