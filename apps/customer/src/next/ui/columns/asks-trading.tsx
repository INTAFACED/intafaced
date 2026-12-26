/** The way to "read my trading" for somebody who doesn't know that they can ask. It writes the question in the line, so that they can ask it themselves next time. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { showLine } from '../first/entry.ts';
import { everyTrade, useKnown, usePlug } from './kit.tsx';
import { known } from './trail.ts';

export const TRADING_ASK = 'What do my trades say about me?';
/** With fewer closed trades the answer is hardly more than a list of them. From twenty on it also says how they trade, and it says so itself. */
const ENOUGH = 5;
export const tellsTrading = (plug: Plug): boolean =>
  !!plug.reading && (known(everyTrade(plug)?.read() ?? { is: 'loading' })?.length ?? 0) >= ENOUGH;
export function useAsksTrading(): boolean {
  const plug = usePlug();
  return (useKnown(everyTrade(plug))?.length ?? 0) >= ENOUGH && !!plug.reading;
}
export function AsksTrading({ className = 'asks' }: { className?: string }): JSX.Element {
  const plug = usePlug();
  return (
    <button type="button" className={className} onClick={() => showLine(plug, TRADING_ASK)}>
      {TRADING_ASK}
    </button>
  );
}
