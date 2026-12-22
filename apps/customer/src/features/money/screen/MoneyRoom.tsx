import { useVenueMode } from '../../trade';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { MoveMoneySheet } from '../move/MoveMoneySheet';
import { navigate } from './deps';
import type { MoneyPart, MovePart } from './money-part';
import type { MoveAsk } from '../../../shared/move-ask';

const leaveMove = () => navigate('/money', true);

export function MoneyRoom({ move = false, moveAt, moveAsk, at }: { move?: boolean; moveAt?: MovePart; moveAsk?: MoveAsk; at?: MoneyPart }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available)
    return <WhereItSits status={venue.status} onLeaveMove={move ? leaveMove : undefined} moveAt={moveAt} moveAsk={moveAsk} at={at} />;
  return (
    <>
      <Portfolio />
      {move && venue.mode !== 'checking' ? (
        <MoveMoneySheet start={moveAsk?.tab ?? 'deposit'} amount={moveAsk?.amount} at={moveAt} onClose={leaveMove} />
      ) : null}
    </>
  );
}
