/** Small doors at the end of Home, for who never heard the names: an idea or a trader can be looked at in the past, and money can stand behind a second key. */
import { useContext, useMemo, type JSX } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { FOLLOW_TITLE, followRuns } from '../../base/follow-of.ts';
import { KEPT_DOOR } from '../../base/kept-of.ts';
import { LAB_TITLE, labRuns } from '../../base/lab-of.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs, usePlug } from './kit.tsx';
import { known, type Page } from './trail.ts';

type Door = readonly [words: string, go: () => void];
/** Protected money has its own line among what they have as soon as there is any, so its door is only for who has none. */
export function useDoors(plug: Plug, open: (p: Page) => void): readonly Door[] {
  const { leave } = useContext(HouseIs),
    person = known(useLive(plug.who))?.as === 'person',
    rooms = useLive(plug.nextDoor ?? NOT_YET),
    here = known(useLive(plug.protected?.here ?? NOT_YET)) === true,
    none = known(useLive(plug.protected?.accounts ?? NOT_YET))?.length === 0;
  return useMemo(() => {
    if (!person || plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return [];
    const out: Door[] = [];
    if (leave && rooms && labRuns(plug)) out.push([LAB_TITLE, () => leave({ room: 'lab' })]);
    if (leave && rooms && followRuns(plug)) out.push([FOLLOW_TITLE, () => leave({ room: 'follow' })]);
    if (here && none) out.push([KEPT_DOOR, () => open({ k: 'account', act: { do: 'protect' } })]);
    return out;
  }, [plug, leave, person, rooms, here, none, open]);
}
export function Doors({ open, phone = false }: { open: (p: Page) => void; phone?: boolean }): JSX.Element | null {
  const doors = useDoors(usePlug(), open);
  if (!doors.length) return null;
  return (
    <nav className="doors" aria-label="More you can do">
      {doors.map(([words, go]) => (
        <button key={words} type="button" className={phone ? 'quiet-line' : 'beside'} onClick={go}>
          {words}
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M6 3.500 10.500 8 6 12.500" />
          </svg>
        </button>
      ))}
    </nav>
  );
}
