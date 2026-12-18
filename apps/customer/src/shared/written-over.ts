import { useRef, useState } from 'react';

export function useWrittenOver<R, V>(read: R, value: V): [V, (next: V) => void] {
  const [written, setWritten] = useState<{ over: R; value: V } | null>(null);
  const current = useRef(read);
  current.current = read;
  return [written && written.over === read ? written.value : value, (next: V) => setWritten({ over: current.current, value: next })];
}
