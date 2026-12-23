import type { ScreenProps } from '../../../app/screen-types';
import BalanceEntries from './BalanceEntries';
import Activity from './Activity';
import ActivityDetail from './ActivityDetail';
import Pnl from './pnl/Pnl';
import { MoneyRoom } from './MoneyRoom';
import { moneyPart, movePart } from './money-part';
import { SourceEntries, asksForSourceRecords } from './SourceEntries';
import { assetFromPath } from './balance-entries-model';
import { AskedAgain, TradingReading, useTradingRead } from './trading-read';
import { whereCopy } from './where-it-sits-copy';
import { useVenueMode, VoltVenueFrame } from '../../trade';
import { moveAskOf } from '../../../shared/move-ask';

export default function MoneyScreen({ path, search, params }: ScreenProps) {
  if (path.startsWith('/money/balance/'))
    return (
      <AskedAgain>
        {(askAgain) => <Entries rawAsset={params.asset ?? path.slice('/money/balance/'.length)} search={search} askAgain={askAgain} />}
      </AskedAgain>
    );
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

function Entries({ rawAsset, search, askAgain }: { rawAsset: string; search: string; askAgain: () => void }) {
  const { t } = whereCopy.useCopy();
  const venue = useVenueMode();
  const trading = useTradingRead(venue);
  if (asksForSourceRecords(search)) {
    const title = t('Records title', { asset: assetFromPath(rawAsset) });
    if (trading.state === 'up' || trading.state === 'unread') {
      const status = trading.state === 'up' ? trading.status : null;
      return <SourceEntries status={status} rawAsset={rawAsset} search={search} onAskAgain={askAgain} />;
    }
    if (trading.state === 'reading') return <TradingReading title={title} mode={venue} />;
  }
  return <BalanceEntries rawAsset={rawAsset} search={search} />;
}
