import type { ReactNode } from 'react';
import { OverviewTemplate, type OverviewProps } from '@intafaced/ui/lit/templates';
import { useVenueMode } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';
import { MoveMoneySheet } from '../move/MoveMoneySheet';
import { navigate } from './deps';

const leaveMove = () => navigate('/money', true);

export function MoneyRoom({ move = false }: { move?: boolean }) {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available)
    return <WhereItSits status={venue.status} onLeaveMove={move ? leaveMove : undefined} />;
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
  const { layoutMode } = usePreferences();
  return <OverviewTemplate {...props} state={state} mode={layoutMode === 'pro' ? 'pro' : 'simple'} />;
}
