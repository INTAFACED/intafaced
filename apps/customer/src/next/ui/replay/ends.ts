/**
 * Ends the trade somebody asked to live again when they leave the replay room. It stands beside the guard of that room and never inside it:
 * a room that breaks and is opened again was not left, and still owes them the trade they asked for.
 */
import { useEffect, useRef } from 'react';
import { endReplay } from '../../base/replay-of.ts';

export function EndsReplay(): null {
  const here = useRef(false);
  // React may stop and start this at once, and then nobody has left.
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      queueMicrotask(() => {
        if (!here.current) endReplay();
      });
    };
  }, []);
  return null;
}
