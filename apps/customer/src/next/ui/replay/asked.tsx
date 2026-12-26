/** The replay room, on the one trade somebody pressed when they came from there, and otherwise as it always opens. */
import { useEffect, useRef, useSyncExternalStore, type ComponentProps } from 'react';
import { askedReplay, endReplay, watchAskedReplay } from '../../base/replay-of';
import { ReplayRoom } from './index';

export function AskedReplayRoom(props: Omit<ComponentProps<typeof ReplayRoom>, 'trade'>) {
  const trade = useSyncExternalStore(watchAskedReplay, askedReplay, askedReplay);
  const here = useRef(false);
  // Leaving the room ends it. React may stop and start this at once, and then nobody has left.
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      queueMicrotask(() => {
        if (!here.current) endReplay();
      });
    };
  }, []);
  return <ReplayRoom {...props} trade={trade} />;
}
