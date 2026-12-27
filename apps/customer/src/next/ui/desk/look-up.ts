import { useMemo, useRef, useState } from 'react';
import { visitAt } from '../../places';
import type { Plug } from '../../plug';
import { mostTraded, usePlug, useShell } from './core';
import { comesBackTo, placeLeft } from './glass/ask';

export function useLook() {
  const p = usePlug(),
    { go } = useShell(),
    [message, set] = useState(''),
    [busy, wait] = useState(false);
  async function look(address: string | null) {
    if (!p.look || busy) return;
    if (address != null && !/^0x[0-9a-f]{40}$/i.test(address)) {
      set('Enter a public address starting with 0x.');
      return;
    }
    // Read first: once their play money is back, the desk says that it stands on the market of the account they leave.
    const left = address === null ? placeLeft() : null;
    comesBackTo(left);
    wait(true);
    set('');
    try {
      const result = await p.look(address);
      if ('refused' in result) {
        comesBackTo(null);
        set(result.words);
      } else if (result.back !== undefined) {
        const to = visitAt(new URL(result.back, location.origin));
        go(to.room, to.market, to.part);
      }
      // Back on their play money they stand where they left it.
      else go('desk', left ?? mostTraded(p));
    } catch {
      comesBackTo(null);
      set('Check the public address and try again.');
    } finally {
      wait(false);
    }
  }
  return { look, message, busy };
}

/** Opens ⌘K and does the last thing again; money goes to its review. */
export const AGAIN = '\u0000again';

/** Keep the command history and undo for this account. A paste belongs to
 * the complete command until it is cleared, including on reopening. */
export function useDeskReader() {
  const p = usePlug(),
    pasted = useRef(false);
  return useMemo(() => {
    const reader: Plug = Object.create(p);
    reader.say = (line, here, how) => (pasted.current ? p.say(line, null, { pasted: true }) : p.say(line, here, how));
    return { reader, pasted };
  }, [p]);
}
