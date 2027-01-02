/** What stands around a room that came later: its files and its engine come together, and a room that doesn't run now says so. */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { NOT_YET } from '../../base/known.ts';
import { roomName } from '../../base/room-names.ts';
import { useLive } from '../../base/use-live.ts';
import type { MoreRoom } from '../../plug/more.ts';
import { later, Waits, type Later } from '../columns/later.tsx';
import { known } from '../columns/trail.ts';
import type { RoomsProps, ScreenProps } from './screen.ts';

export type Screens = Readonly<Record<string, Later<ScreenProps>>>;
/** One screen of the list. Only the room itself knows its engine, and `live/rooms/index.ts` makes that one under the same name. */
export const screen = <E,>(load: () => Promise<ComponentType<ScreenProps<E>>>): Later<ScreenProps> =>
  later(load as () => Promise<ComponentType<ScreenProps>>);
export interface Stands {
  /** The room that stands there. Null: everything they can do. */
  readonly room: MoreRoom | null;
  readonly inside: ReactNode;
  /** It isn't open, or nobody can say. What they can do instead stands under those words. */
  readonly shut?: boolean;
}
/** The room this address asks for. One that stands goes on standing when its service stops for a moment: what somebody typed there stays. */
export function useStands(all: Screens, { plug, at, to, door }: RoomsProps, words: (say: string, title: string) => ReactNode): Stands {
  const last = useRef(at ?? '');
  if (at !== null) last.current = at;
  const [name = '', ...rest] = last.current.split('/'),
    now = useLive(plug.more?.rooms ?? NOT_YET),
    been = useRef<MoreRoom | null>(null),
    found = known(now)?.find((one) => one.name === name);
  if (found) been.current = found;
  else if (been.current?.name !== name) been.current = null;
  const room = been.current,
    Screen = all[name],
    { pay } = plug;
  // Whoever goes to another part or another room has left, also where the room only rests behind the next one. Whatever a wallet they brought still asks
  // for it then counts for nothing.
  useEffect(() => () => pay?.leaveAsked?.(), [pay, at]);
  // And what a press there ends in takes nobody back to it.
  const stands = useRef<string | null>(null);
  useLayoutEffect(() => {
    stands.current = at;
    return () => void (stands.current = null);
  }, [at]);
  if (!Screen) return { room: null, inside: null };
  if (room)
    return {
      room,
      inside: (
        <Brought
          key={name}
          Screen={Screen}
          plug={plug}
          name={name}
          at={rest.join('/')}
          to={(part) => void (at !== null && stands.current === at && to(part ? `${name}/${part}` : name))}
          door={door}
        />
      ),
    };
  const title = roomName(name);
  return {
    shut: now.is !== 'loading',
    room: { name, title, called: [], also: '', tells: '', sign: 'line', under: 'keep' },
    inside:
      now.is === 'loading'
        ? words('Opening…', title)
        : now.is === 'unknown'
          ? words('We can’t check right now whether this is open. We keep trying.', title)
          : words('This isn’t open right now. It opens here by itself as soon as it is.', title),
  };
}
/** The screen and its engine are asked for at once, and drawn once both are here. */
function Brought({ Screen, name, ...props }: Omit<ScreenProps, 'engine'> & { Screen: Later<ScreenProps>; name: string }): JSX.Element {
  const { plug } = props,
    way = Screen.useWay(true),
    [engine, set] = useState<{ readonly is: unknown } | null>(null),
    [failed, fail] = useState(false),
    ask = useCallback((): void => {
      fail(false);
      void plug.more?.part(name).then(
        (is) => set({ is }),
        (why: unknown) => {
          reportError(why);
          fail(true);
        },
      );
    }, [plug, name]);
  useEffect(ask, [ask]);
  const Is: ComponentType<ScreenProps> | null = way.is;
  return Is && engine ? (
    <Is {...props} engine={engine.is} />
  ) : (
    <Waits way={{ failed: failed || way.failed, again: () => (way.failed && way.again(), failed && ask()) }} />
  );
}
