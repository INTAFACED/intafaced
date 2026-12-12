import type { ReactNode } from 'react';
import { OverviewTemplate, type OverviewProps } from '@intafaced/ui/lit/templates';
import { useVenueMode } from '../../trade';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { MoveMoneySheet } from '../move/MoveMoneySheet';
import { navigate } from './deps';
import type { MoneyPart } from './money-part';

const leaveMove = () => navigate('/money', true);

export function MoneyRoom({ move = false, at }: { move?: boolean; at?: MoneyPart }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available)
    return <WhereItSits status={venue.status} onLeaveMove={move ? leaveMove : undefined} at={at} />;
  return (
    <>
      <Portfolio />
      {move && venue.mode !== 'checking' ? <MoveMoneySheet start="deposit" onClose={leaveMove} /> : null}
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
