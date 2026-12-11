import { useRef, useState } from 'react';

/**
 * A read's value, replaced by the answer of a write the room made since (a setting saved, a contact added) until the read
 * lands again: `read` is the read's own answer object (a `useResource` answer, or the one `useKept` keeps while the read
 * runs again), and a new one drops what was written over the old. Whichever lands last shows, as when both set one piece
 * of state; a room keeps a write's answer this way instead of copying the read into state with an effect
 * (garden/no-effect-in-product).
 */
export function useWrittenOver<R, V>(read: R, value: V): [V, (next: V) => void] {
  const [written, setWritten] = useState<{ over: R; value: V } | null>(null);
  const current = useRef(read);
  current.current = read;
  return [written && written.over === read ? written.value : value, (next: V) => setWritten({ over: current.current, value: next })];
}
