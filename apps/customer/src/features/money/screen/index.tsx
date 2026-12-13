import './volt.css';
import './wallet-looks.css';
import './money-desk.css';
import type { ScreenProps } from '../../../app/screen-types';
import BalanceEntries from './BalanceEntries';
import Activity from './Activity';
import ActivityDetail from './ActivityDetail';
import Pnl from './pnl/Pnl';
import { MoneyRoom } from './MoneyRoom';
import { moneyPart, movePart } from './money-part';
import { SourceEntries, asksForSourceRecords } from './SourceEntries';
import { useVenueMode } from '../../trade';

export default function MoneyScreen({ path, search, params }: ScreenProps) {
  if (path.startsWith('/money/balance/'))
    return <Entries rawAsset={params.asset ?? path.slice('/money/balance/'.length)} search={search} />;
  if (path === '/money/pnl') return <Pnl search={search} />;
  if (path === '/money/activity') return <Activity search={search} />;
  if (path.startsWith('/money/activity/')) return <ActivityDetail rawId={params.id ?? path.slice('/money/activity/'.length)} />;
  const move = path === '/money/move';
  return <MoneyRoom move={move} moveAt={move ? movePart(search) : undefined} at={path === '/money' ? moneyPart(search) : undefined} />;
}

function Entries({ rawAsset, search }: { rawAsset: string; search: string }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available && asksForSourceRecords(search))
    return <SourceEntries status={venue.status} rawAsset={rawAsset} search={search} />;
  return <BalanceEntries rawAsset={rawAsset} search={search} />;
}
