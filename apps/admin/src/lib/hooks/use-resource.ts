'use client';
import { useEffect, useRef, useState } from 'react';

export type Resource<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; error: unknown };

export function useResource<T>(load: (signal: AbortSignal) => Promise<T>, key: string): { resource: Resource<T>; reload: () => void } {
  const [revision, setRevision] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const effectiveKey = `${key}:${revision}`;
  const [state, setState] = useState<{ key: string; resource: Resource<T> }>({ key: effectiveKey, resource: { status: 'loading' } });
  useEffect(() => {
    const controller = new AbortController();
    setState({ key: effectiveKey, resource: { status: 'loading' } });
    loadRef.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ key: effectiveKey, resource: { status: 'ready', data } });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ key: effectiveKey, resource: { status: 'failed', error } });
      },
    );
    return () => controller.abort();
  }, [effectiveKey]);
  return { resource: state.key === effectiveKey ? state.resource : { status: 'loading' }, reload: () => setRevision((value) => value + 1) };
}
