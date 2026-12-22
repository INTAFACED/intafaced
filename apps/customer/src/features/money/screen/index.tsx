import type { ScreenProps } from '../../../app/screen-types';
import BalanceEntries from './BalanceEntries';
import Activity from './Activity';
import ActivityDetail from './ActivityDetail';
import Pnl from './pnl/Pnl';
import { MoneyRoom } from './MoneyRoom';
import { moneyPart, movePart } from './money-part';
import { SourceEntries, asksForSourceRecords } from './SourceEntries';
import { useVenueMode, VoltVenueFrame } from '../../trade';
import { moveAskOf } from '../../../shared/move-ask';

export default function MoneyScreen({ path, search, params }: ScreenProps) {
  if (path.startsWith('/money/balance/'))
    return <Entries rawAsset={params.asset ?? path.slice('/money/balance/'.length)} search={search} />;
  if (path === '/money/pnl') return <Results search={search} />;
  if (path === '/money/activity') return <Activity search={search} />;
  if (path.startsWith('/money/activity/')) return <ActivityDetail rawId={params.id ?? path.slice('/money/activity/'.length)} />;
  const move = path === '/money/move';
  return (
    <MoneyRoom
      move={move}
      moveAt={move ? movePart(search) : undefined}
      moveAsk={move ? moveAskOf(search) : undefined}
      at={path === '/money' ? moneyPart(search) : undefined}
    />
  );
}

function Results({ search }: { search: string }) {
  const venue = useVenueMode();
  if (venue.mode !== 'on') return <Pnl search={search} />;
  return (
    <VoltVenueFrame mode={venue}>
      <Pnl search={search} />
    </VoltVenueFrame>
  );
}

function Entries({ rawAsset, search }: { rawAsset: string; search: string }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available && asksForSourceRecords(search))
    return <SourceEntries status={venue.status} rawAsset={rawAsset} search={search} />;
  return <BalanceEntries rawAsset={rawAsset} search={search} />;
}
