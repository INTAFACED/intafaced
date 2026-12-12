import type { ReactNode } from 'react';
import { OverviewTemplate, type OverviewProps } from '@intafaced/ui/lit/templates';
import { useVenueMode } from '../../trade';
import Portfolio from './Portfolio';
import { WhereItSits } from './WhereItSits';

export function MoneyRoom() {
  const venue = useVenueMode();
  if (venue.mode === 'on' && venue.status.available) return <WhereItSits status={venue.status} />;
  return <Portfolio />;
}

export type MoneyOverviewProps = Omit<OverviewProps, 'state' | 'mode'> & {
  state?: OverviewProps['state'];
  hero: ReactNode;
};

export function MoneyOverview({ state = { kind: 'ready' }, ...props }: MoneyOverviewProps) {
  return <OverviewTemplate {...props} state={state} />;
}
