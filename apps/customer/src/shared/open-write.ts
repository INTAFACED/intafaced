import { useEffect, useRef, useState } from 'react';
import { authoredRefusal, type ApiResult } from './api';
import type { Resource } from './resource';

/**
 * A write a room makes because it was opened, whose answer is what the room shows: opening a conversation marks it read
 * and returns it. It runs once per `key` while the room is on screen, and again on `retry`. Unlike a load
 * (`useResource`), the write is never cancelled: a room that goes, or a key that moves on, only stops listening for the
 * answer, since the service may already have acted. A room calls this instead of writing its own effect
 * (garden/no-effect-in-product).
 */
export function useOpenWrite<T>(open: () => Promise<ApiResult<T>>, key: string): { resource: Resource<T>; retry: () => void } {
  const latest = useRef(open);
  latest.current = open;
  const [revision, setRevision] = useState(0);
  const effectiveKey = `${key}:${revision}`;
  const [state, setState] = useState<{ key: string; resource: Resource<T> }>({ key: effectiveKey, resource: { status: 'loading' } });
  useEffect(() => {
    let listening = true;
    void latest
      .current()
      .then((result) => {
        if (listening)
          setState({
            key: effectiveKey,
            resource: result.ok ? { status: 'ready', data: result.data } : { status: 'failed', failure: result },
          });
      })
      .catch(() => {
        if (listening)
          setState({ key: effectiveKey, resource: { status: 'failed', failure: authoredRefusal('error', { key: 'loadFailed' }) } });
      });
    return () => {
      listening = false;
    };
  }, [effectiveKey]);
  return {
    resource: state.key === effectiveKey ? state.resource : { status: 'loading' },
    retry: () => setRevision((value) => value + 1),
  };
}
