/**
 * What became of an order whose answer came late, where somebody may have to do something: it never went through, or its stop isn't there. It stands
 * until they have read it, also when the answer came before the desk was opened, and nothing said meanwhile takes its place.
 */
import type { Told } from '../../plug';
import { dollars } from '../../base/dollars';
import { useLeft } from '../columns/left.ts';
import { Tool, useFeed, usePlug, val } from './core';
import { toldOf } from './told';

/** More of them come as the first ones go, so that they never cover the desk. */
const AT_ONCE = 3;
const NONE: readonly Told[] = [];

/** `quiet`: an order is being reviewed. Its window says what became of its own order, and news of another one waits until it is closed. */
export function LateNews({ quiet }: { quiet: boolean }) {
  const p = usePlug(),
    told = val(useFeed(toldOf(p))) ?? NONE;
  const { hear, unheard } = useLeft(p);
  if (quiet || p.mode === 'watching' || p.replayAt !== undefined) return null;
  return unheard(told, false)
    .slice(0, AT_ONCE)
    .map((one) => (
      <div key={`${one.market}:${one.at}:${one.review ?? ''}`} role="alert" className={'notice' + (one.reached ? ' good' : '')}>
        <span>{dollars(one.words)}</span>
        <Tool name="close" label="Dismiss notification" click={() => hear([one])} />
      </div>
    ));
}
