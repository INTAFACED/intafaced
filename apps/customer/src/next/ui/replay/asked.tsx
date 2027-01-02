/** The replay room, on the one trade or the copied account somebody pressed when they came from there, and otherwise as it always opens. `EndsReplay` ends that. */
import { useSyncExternalStore, type ComponentProps } from 'react';
import { askedReplay, askedSource, watchAskedReplay } from '../../base/replay-of';
import { ReplayRoom } from './index';

export function AskedReplayRoom(props: Omit<ComponentProps<typeof ReplayRoom>, 'trade' | 'source'>) {
  const trade = useSyncExternalStore(watchAskedReplay, askedReplay, askedReplay),
    source = useSyncExternalStore(watchAskedReplay, askedSource, askedSource);
  return <ReplayRoom {...props} trade={trade} source={source} />;
}
