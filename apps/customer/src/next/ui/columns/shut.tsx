/** The wallet they chose is closed, so no balance can be read: said where the balance would stand, with both ways on beside it. */
import type { JSX } from 'react';
import { usePart } from '../../base/use-live.ts';
import type { Plug, Who } from '../../plug.ts';
import './shut.css';

type Next = NonNullable<Who['next']>;
export type ShutNext = Next & Required<Pick<Next, 'shut'>>;
export function useShut(plug: Plug): ShutNext | null {
  // Another wallet or another sentence draws again; what the buttons do is read as it is now.
  const which = usePart(plug.who, ({ next }) => (next?.shut ? `${next.words} ${next.shut.words} ${next.shut.other.words}` : null));
  const who = plug.who.read();
  return 'value' in which && which.value !== null && 'value' in who && who.value.next?.shut ? (who.value.next as ShutNext) : null;
}
export const ShutWallet = ({
  next,
  press = 'press quiet',
}: {
  next: ShutNext;
  /** How a button looks in this house. */ press?: string;
}): JSX.Element => (
  <span className="wallet-shut" role="status">
    <span>{next.shut.words}</span>
    <span className="wallet-shut-ways">
      <button type="button" className={press} onClick={() => void next.start()}>
        {next.words}
      </button>
      <button type="button" className={press} onClick={() => void next.shut.other.start()}>
        {next.shut.other.words}
      </button>
    </span>
  </span>
);
