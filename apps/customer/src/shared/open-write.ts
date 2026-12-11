import { useEffect, useRef, useState } from 'react';
import { authoredRefusal, type ApiResult } from './api';
import type { Resource } from './resource';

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
