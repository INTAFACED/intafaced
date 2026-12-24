/** The door: one small page for every way into an account, on the Mac and on the phone. What it says and what may be done next comes from the plug's door. */
import { useEffect, useMemo, type JSX } from 'react';
import type { ProductProps } from '../../base/house.ts';
import { useLive } from '../../base/use-live.ts';
import type { Door, Person } from '../../plug/person.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Guard } from '../columns/guard.tsx';
import { Mark } from '../columns/mark.tsx';
import { known } from '../columns/trail.ts';
import { Pane, Pool } from '../glass/pool.tsx';
import '../glass/glass.css';
import '../glass/press.css';
import { MarketToday } from './market.tsx';
import type { Turn } from './back-in.tsx';
import { SAFE } from './parts.tsx';
import { Step } from './steps.tsx';
import './door.css';

export type AtDoor = Pick<Person, 'door' | 'enter' | 'removal'>;
/** The pages of the door beside signing in. The last five help somebody back in. */
export type DoorPart = 'new' | 'help' | 'password' | 'handle' | 'second step' | 'frozen' | 'write';
export type In = Extract<Door, { at: 'in' }>;

export default function DoorPage({
  plug,
  door,
  part,
  turn,
  back,
  invite,
  goOn,
  leave,
}: Pick<ProductProps, 'plug'> & {
  door: AtDoor;
  /** The page they came for. None: signing in. */ part?: DoorPart | undefined;
  /** To another page of the door. */ turn: Turn;
  /** Where they were: signed in, they land there again. */ back: string | null;
  /** The invitation they came with. */ invite: string | null;
  /** They are in, and have read what there was to read. */ goOn(at: In): void;
  /** Looks around without signing in. */ leave(): void;
}): JSX.Element {
  const at = known(useLive(door.door)),
    help = part !== undefined && part !== 'new';
  useEffect(
    () => void door.enter({ do: 'open', ...(back ? { back } : {}), ...(invite ? { invite } : {}), ...(help ? { help } : {}) }),
    [door, back, invite, help],
  );
  // What the door says to somebody stands beside signing in, so the page that helped them leads there.
  const told = help && at?.at === 'name' && at.said !== undefined;
  useEffect(() => {
    // The order above has already taken away what was said before this page.
    const now = known(door.door.read());
    if (told && now?.at === 'name' && now.said !== undefined) turn();
  }, [told, turn, door]);
  // Whoever has nothing to read is on their way at once.
  const through = at?.at === 'in' && at.codesLeft === undefined && !at.limits?.length ? at : null;
  useEffect(() => {
    // The order above has already taken away an "in" from before this page.
    if (through && known(door.door.read())?.at === 'in') goOn(through);
  }, [through, goOn, door]);
  const house = useMemo<House>(
    () => ({ plug, open: () => {}, desk: leave, finds: { use: () => null as never, pick: () => {}, say: () => {} } }),
    [plug, leave],
  );
  return (
    <HouseIs.Provider value={house}>
      <Pool calm={0.7}>
        <div className="glass dr">
          <header className="bar">
            <button type="button" className="brand" aria-label="Look around without signing in" onClick={leave}>
              <Mark />
            </button>
          </header>
          <main>
            <Pane className="dr-form" label="Your account">
              {at ? <Step at={at} door={door} part={part} turn={turn} gotIn={back === SAFE.gotIn} goOn={goOn} /> : null}
            </Pane>
            <Pane className="dr-market" label="The market today">
              <Guard>
                <MarketToday />
              </Guard>
            </Pane>
          </main>
        </div>
      </Pool>
    </HouseIs.Provider>
  );
}
