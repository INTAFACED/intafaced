import type { ReactNode } from 'react';
import { OverviewTemplate, type OverviewProps } from '@intafaced/ui/lit/templates';
import { useVenueMode } from '../../trade';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { MoveMoneySheet } from '../move/MoveMoneySheet';
import { navigate } from './deps';
import type { MoneyPart, MovePart } from './money-part';

const leaveMove = () => navigate('/money', true);

export function MoneyRoom({ move = false, moveAt, at }: { move?: boolean; moveAt?: MovePart; at?: MoneyPart }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available)
    return <WhereItSits status={venue.status} onLeaveMove={move ? leaveMove : undefined} moveAt={moveAt} at={at} />;
  return (
    <>
      <Portfolio venue={venue.mode} />
      {move && venue.mode !== 'checking' ? <MoveMoneySheet start="deposit" at={moveAt} onClose={leaveMove} /> : null}
    </>
  );
}

export type MoneyOverviewProps = Omit<OverviewProps, 'state' | 'mode'> & {
  state?: OverviewProps['state'];
  hero: ReactNode;
};

export function MoneyOverview({ state = { kind: 'ready' }, ...props }: MoneyOverviewProps) {
  return <OverviewTemplate {...props} state={state} />;
}
