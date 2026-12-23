import { useVenueMode } from '../../trade';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { MoneyReading } from './MoneyReading';
import { AskedAgain, TradingUnread, useTradingRead } from './trading-read';
import { whereCopy } from './where-it-sits-copy';
import { MoveMoneySheet } from '../move/MoveMoneySheet';
import { navigate } from './deps';
import type { MoneyPart, MovePart } from './money-part';
import type { MoveAsk } from '../../../shared/move-ask';

const leaveMove = () => navigate('/money', true);

type Opened = { move?: boolean; moveAt?: MovePart; moveAsk?: MoveAsk; at?: MoneyPart };

export function MoneyRoom(opened: Opened) {
  return <AskedAgain>{(askAgain) => <Room {...opened} askAgain={askAgain} />}</AskedAgain>;
}

function Room({ move = false, moveAt, moveAsk, at, askAgain }: Opened & { askAgain: () => void }) {
  const { t } = whereCopy.useCopy();
  const venue = useVenueMode();
  const trading = useTradingRead(venue);
  if (trading.state === 'up')
    return <WhereItSits status={trading.status} onLeaveMove={move ? leaveMove : undefined} moveAt={moveAt} moveAsk={moveAsk} at={at} />;
  if (trading.state === 'reading') return <MoneyReading mode={venue} />;
  return (
    <>
      {trading.state === 'unread' ? <TradingUnread title={t('Title')} onRetry={askAgain} /> : <Portfolio />}
      {move && venue.mode !== 'checking' ? (
        <MoveMoneySheet start={moveAsk?.tab ?? 'deposit'} amount={moveAsk?.amount} at={moveAt} onClose={leaveMove} />
      ) : null}
    </>
  );
}
