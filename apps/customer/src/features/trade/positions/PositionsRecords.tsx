import { useState, type ReactNode } from 'react';
import type { VenueUp } from '../venue-api';
import { WalletBar, useTradingAddress, useVenueActions } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords, type RecordsContext } from '../screen/records/VenueRecords';
import { useVenuePositions, VenuePositionsBody, type PositionRow, type RecordsLayout, type VenuePositionsRead } from './AllVenuesPositions';
import { useAccountFigures } from './positions-records-reads';
import { positionsRead } from './risk-math';
import {
  PickedPosition,
  PositionsConnect,
  PositionsMoves,
  PositionsNone,
  PositionsScope,
  PositionsSideIdle,
  PositionsStrip,
  RiskCells,
} from './PositionsPanes';
import { positionsRecordsCopy } from './positions-records-copy';

export default function PositionsRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="positions" off={off}>
      {(ctx) => <Positions {...ctx} />}
    </VenueRecords>
  );
}

function SideWallet() {
  return (
    <div className="rec-wallet">
      <WalletBar />
    </div>
  );
}

function Positions({ status }: RecordsContext) {
  const owner = useTradingAddress();
  const { t } = positionsRecordsCopy.useCopy();
  if (!owner)
    return (
      <RecordsFrame room="positions" sub={t('sub')} side={<SideWallet />}>
        <PositionsConnect />
      </RecordsFrame>
    );
  return <Owned owner={owner} status={status} />;
}

function Owned({ owner, status }: { owner: string; status: VenueUp }) {
  const { t } = positionsRecordsCopy.useCopy();
  const { run } = useVenueActions(owner);
  const read = useVenuePositions(owner, status);
  const venues = read.venues.filter((v) => v.down === null);
  const account = useAccountFigures(
    owner,
    venues.map((v) => v.id),
  );
  const [side, setSide] = useState<HTMLElement | null>(null);
  const [scope, setScope] = useState('all');
  const rows = scope === 'all' ? read.rows : read.rows.filter((r) => r.venue.id === scope);
  const shown: VenuePositionsRead = scope === 'all' ? read : { ...read, rows };
  const fundingOf = (row: PositionRow) =>
    account.funding === null ? null : (account.funding.get(row.venue.id)?.get(row.position.symbol) ?? (read.reads === null ? null : '0'));
  const layout: RecordsLayout = {
    side,
    headers: [t('hLiquidation'), t('hDistance')],
    cells: (row) => <RiskCells row={row} />,
    aside: (row) => <PickedPosition row={row} funding={fundingOf(row)} />,
    tabs: { liquidations: t('tabLiquidations'), modes: t('tabModes'), subs: t('tabSubs') },
  };
  const loaded = positionsRead(read.reads) === 'known';
  const answered = (venueId: string | null) =>
    venueId === null ? loaded : (read.reads?.some((r) => r.venue.id === venueId && r.positions !== null && !r.kept) ?? false);
  return (
    <RecordsFrame
      room="positions"
      sub={t('sub')}
      side={
        <div className="rec-side" ref={setSide}>
          <PositionsSideIdle account={account} rows={read.rows} read={loaded} />
          <SideWallet />
        </div>
      }
    >
      <PositionsStrip account={account} rows={read.rows} read={loaded} down={read.venues.length - venues.length} />
      <PositionsScope value={scope} onChange={setScope} venues={venues} rows={read.rows} answered={answered} />
      <div className="rec-fill rec-positions">
        <VenuePositionsBody owner={owner} status={status} run={run} read={shown} records={layout} />
      </div>
      {!loaded ? null : read.rows.length === 0 ? (
        <PositionsNone />
      ) : (
        <PositionsMoves positions={read.rows.map((r) => r.position)} equity={account.equity} />
      )}
    </RecordsFrame>
  );
}
