/** The app outside the desk: dark liquid, glass on it, and one line that takes what you type. The desk is another product and looks like one. */
// Before every other sheet: whatever is more particular than this stands later.
import './veil.css';
import {
  Activity,
  memo,
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
} from 'react';
import { askDesk, askMoney } from '../../base/ask-ahead.ts';
import { buildNext, thinLine } from '../../base/free.ts';
import { AGAIN, useWentOn } from '../../base/go-on.ts';
import { staysFor } from '../../base/renews.ts';
import { bringWayOut } from '../../base/way-out.ts';
import { onceItRests } from '../../base/press.ts';
import { followLook } from '../../base/follow-of.ts';
import { labLeads, labMarket } from '../../base/lab-of.ts';
import type { ProductProps, Visit } from '../../base/house.ts';
import { manual } from '../../base/manual.ts';
import { usePrices, useUnsure } from '../../base/prices.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { isOwn } from '../../places.ts';
import { useAppSpeaks } from '../../speech/app/follow.ts';
import type { Plug } from '../../plug.ts';
import { EndedIdeas } from '../columns/ended-way.ts';
import { ToEntry } from '../columns/to-entry-way.ts';
import { Mark } from '../columns/mark.tsx';
import { askChart } from '../columns/ask-chart.ts';
import { What } from '../first/what.tsx';
import { Guard } from '../columns/guard.tsx';
import { later, useIntent, Waits } from '../columns/later.tsx';
import { HouseIs, seenOf, useOpen, type House } from '../columns/kit.tsx';
import { sharesOf } from '../columns/home.tsx';
import { useOn } from '../columns/kept.ts';
import { useArrives } from '../columns/arrives.ts';
import { useCollects } from '../pay/here.ts';
import { Times } from '../columns/times.tsx';
import { known, houseRoom, opensAgain, pageAt, type Page } from '../columns/trail.ts';
import '../columns/columns.css';
import { EndsReplay } from '../replay/ends.ts';
import { GlassHome } from './home.tsx';
import { Door } from './door.tsx';
import { Lens } from './parts.tsx';
import { Feedback } from '../../base/feedback.tsx';
import { Palette, useCommand, type Room } from './palette.tsx';
import { Pane, Pool } from './pool.tsx';
import { Me } from './me.tsx';
import { useStageKeys, type RoomProps } from './stage-keys.ts';
import { useTuner } from './tuner-state.ts';
import { useWake } from './wake.ts';
import { overWhat, useGlassStand } from './way-back.ts';
import type { FollowProps } from '../follow/index.tsx';
import type { LabProps } from '../lab/index.tsx';
import type { RoomsProps } from '../rooms/screen.ts';
import { Would } from './would-here.ts';
import { WouldIs } from './would-is.ts';
import './glass.css';
import './press.css';

const MarketsRoom = later<RoomProps>(() => import('./markets.tsx').then((m) => m.MarketsRoom));
function Markets(props: RoomProps): JSX.Element {
  const part = MarketsRoom.useWay(true),
    Room = part.is;
  if (Room) return <Room {...props} />;
  if (part.failed) return <Waits way={part} />;
  return (
    <div className="split markets">
      <Pane edge={20}>
        <Waits way={part} />
      </Pane>
      <Pane edge={20}>
        <span className="market-wait" aria-hidden="true">
          Opening chart…
        </span>
      </Pane>
    </div>
  );
}
const MoneyRoom = later<RoomProps>(() => import('./money.tsx').then((m) => m.MoneyRoom));
const ActivityRoom = later<RoomProps>(() => import('./activity.tsx').then((m) => m.ActivityRoom));
const AccountRoom = later<RoomProps>(() => import('../you/room.tsx').then((m) => m.AccountRoom));
const ReplayRoom = later<{
  toTrades?: () => void;
  plug: Plug;
  back: () => void;
  phone: boolean;
  leave?: ProductProps['leave'];
  onDeskOpen?: (open: boolean) => void;
}>(() => import('../replay/asked.tsx').then((m) => m.AskedReplayRoom));
const FollowRoom = later<FollowProps>(() => import('../follow/index.tsx').then((m) => m.FollowRoom));
const LabRoom = later<LabProps>(() => import('../lab/index.tsx').then((m) => m.LabRoom));
/** Every room that came later is one part, so a new one adds nothing here. */
const MoreRooms = later<RoomsProps>(() => import('../rooms/laptop.tsx').then((m) => m.Rooms));
const Stage = later<RoomProps>(
  () => import('./stage.tsx').then((m) => m.Stage),
  (p) => p.shut,
);
const Tuner = later<{ shut(): void }>(
  () => import('./tuner.tsx').then((m) => m.Tuner),
  (p) => p.shut,
);
/** The sheet holds every form, review and receipt of a trade here (`base/way-out.ts`). */
const WAY_OUT = [Stage.prefetch, EndedIdeas.prefetch, ToEntry.prefetch];
const LATER = {
  markets: MarketsRoom,
  money: MoneyRoom,
  activity: ActivityRoom,
  account: AccountRoom,
  replay: ReplayRoom,
  lab: LabRoom,
  follow: FollowRoom,
  more: MoreRooms,
};
/** These bring no other room along, and a sheet opens over them as over Home. */
const ALONE: ReadonlySet<Room> = new Set<Room>(['replay', 'lab', 'follow', 'more']);
/** The rooms of the rail and the account, in the order they are built. */
const BESIDE = ['markets', 'money', 'activity', 'account'] as const;
type Beside = (typeof BESIDE)[number];
const QUIET_WAY: RoomProps = { trail: [], back: () => {}, shut: () => {}, ahead: true };
/** What opens the sheet: a press on Home, and one in what the line at the top found. */
const OPENS = '.glass main button:not([type=submit]), .glass .found button';
const nearRoom = (r: Room): void => (r === 'home' ? undefined : LATER[r].near());

const REVIEW_PAGES: ReadonlySet<string> = new Set(['leave', 'sure', 'suremoney', 'suresell', 'surepay', 'surewallet']);
const FORMS = new Set([
  'swap',
  'trade',
  'exit',
  'margin',
  'alert',
  'taken',
  'send',
  'shift',
  'leave',
  'sure',
  'suremoney',
  'suresell',
  'people',
  'move',
  'pay',
  'surepay',
]);
const ICON: Record<Exclude<Room, 'account' | 'replay' | 'lab' | 'follow' | 'more'>, string> = {
  home: 'M3 8.200 9 3l6 5.200V15H3zM7.200 15v-4h3.600v4',
  markets: 'M3 13l3.600-4.500 3 2.500L15 4M11.200 4H15v3.800',
  money: 'M3 5.500h12v8.500H3zM3 5.500 12 3v2.500M11.800 9.800h.2',
  activity: 'M2.500 9.500h3L7.500 4l3 10 2-4.500h3',
};
const NAMES: readonly (readonly [Exclude<Room, 'account' | 'replay' | 'lab' | 'follow' | 'more'>, string])[] = [
  ['home', 'Home'],
  ['markets', 'Markets'],
  ['money', 'Money'],
  ['activity', 'Activity'],
];

function Glass({ plug, leave, at, ahead, href, elsewhere, out, under = false, scope = 0 }: ProductProps): JSX.Element {
  // A room that changes the language by itself leaves the bars around it to be said again here.
  useAppSpeaks();
  const { room, part, trail, go, set, back, again } = useGlassStand(at, under, href);
  // Keep visited desktop rooms alive in React 19 <Activity> so room switches stay instant with zero background effects while hidden.
  // Drop hidden rooms synchronously on sign-out or account switch (`scope` bump).
  const [visited, setVisited] = useState<{ scope: number; rooms: readonly Room[] }>(() => ({ scope, rooms: [room] }));
  const mounted = visited.scope === scope ? (visited.rooms.includes(room) ? visited.rooms : [...visited.rooms, room]) : [room];
  useEffect(() => {
    setVisited((prev) => {
      if (prev.scope !== scope) return { scope, rooms: [room] };
      return prev.rooms.includes(room) ? prev : { scope, rooms: [...prev.rooms, room] };
    });
  }, [scope, room]);
  const cameAt = useRef(0);
  useEffect(() => {
    cameAt.current = performance.now();
  }, [room]);
  useEffect(() => bringWayOut(WAY_OUT), []);
  useWentOn(plug, under, (draft) => set((t) => [...t, { k: 'done', draft, out: AGAIN, words: '' }]));
  // The rooms beside this one are built before anybody goes there. A hidden room asks for nothing and hears of nothing.
  useEffect(() => {
    if (ALONE.has(room) || room === 'account' || under) return;
    const rooms = visited.scope === scope ? visited.rooms : [room];
    const beside = (): Beside[] => {
      const read = plug.who.read(),
        who = 'value' in read ? read.value : null,
        all = plug.person && who?.as === 'person' ? BESIDE : BESIDE.filter((r) => r !== 'account');
      // Whoever only looks around finds the door before every room of somebody's own.
      return all.filter((r) => !rooms.includes(r) && !(who?.as === 'visitor' && !who.next && isOwn({ room: r })));
    };
    // On a thin line Home brings only itself along.
    if (!beside().length || (room === 'home' && thinLine())) return;
    return buildNext(cameAt.current, beside, {
      files: (r) => {
        // The sheet comes along, as on the phone: the first press on a coin opens it, and not first a page that waits for it. No room waits for it here.
        Stage.near();
        return LATER[r].prefetch();
      },
      // Then this begins anew, with the next one.
      build: (r) =>
        startTransition(() =>
          setVisited((was) => (was.scope !== scope || was.rooms.includes(r) ? was : { scope, rooms: [...was.rooms, r] })),
        ),
    });
  }, [room, under, scope, visited, plug]);
  // Leaving Glass (including into hidden <Activity> or via browser Back) never keeps a review sheet open behind it.
  useEffect(
    () => () => {
      set((t) => {
        const cut = t.findIndex((p) => REVIEW_PAGES.has(p.k));
        return cut < 0 ? t : t.slice(0, cut);
      });
    },
    [set],
  );
  const times = useMemo(() => new Times(plug, false), [plug]);
  // How it looks, for the first moment of their next visit.
  useEffect(() => {
    if (room !== 'home' || under || plug.mode === 'watching') return;
    return plug.lastPicture?.('home', () => import('../columns/last-home').then((one) => one.take(() => times.line.moment.is === 'now')));
  }, [plug, room, under, times]);
  useEffect(() => {
    times.open();
    times.line.reach('week');
    return () => times.close();
  }, [times]);
  const gated = useCallback(
    (to: Visit): boolean => {
      if (elsewhere?.(to)) return true;
      if (!isOwn(to)) return false;
      const who = plug.who.read();
      return 'value' in who && who.value.as === 'visitor' && !who.value.next;
    },
    [elsewhere, plug],
  );
  // What has a room of its own opens as that room, never as a sheet over another one.
  const open = useCallback(
    (lane: string, at: number, _id: string, page: Page | null): void => {
      const to = page && houseRoom(page);
      if (to && leave && gated(to)) {
        leave(to);
        return;
      }
      // A change to the account is made beside it, from wherever somebody comes.
      if (page?.k === 'account') {
        nearRoom('account');
        set(page.act ? [page] : []);
        go('account');
        return;
      }
      if (page?.k === 'activity' || page?.k === 'money' || (page?.k === 'markets' && !page.buy)) {
        nearRoom(page.k);
        set([]);
        go(page.k);
        return;
      }
      if (page) Stage.near();
      if (page?.k === 'coin') {
        const markets = known(plug.daily?.asset(page.id).read());
        // the chart stands in the market of their own trade, or else in the busiest
        askChart(plug, known(plug.positions.read())?.find((p) => markets?.markets.includes(p.market))?.market ?? markets?.main, '1W');
      }
      if (page && FORMS.has(page.k)) times.line.now();
      set((t) => (lane === 'stage' ? [...t.slice(0, at + 1), ...(page ? [page] : [])] : page ? [overWhat(page, t)] : []));
    },
    [plug, times, gated, leave, go, set],
  );
  useArrives(
    plug,
    trail.some((p) => p.k === 'taken'),
    () => {
      go('home');
      set([{ k: 'taken' }]);
    },
  );
  // The coin that lies open is the one they are looking at, and an idea to test begins there.
  const looks = trail.findLast((p) => p.k === 'coin'),
    looksAt = useRef<string | null>(null);
  looksAt.current = looks?.k === 'coin' ? looks.id : null;
  useCollects(
    plug,
    trail.some((p) => p.k === 'collect'),
    !!under,
    () => {
      go('home');
      set([{ k: 'collect' }]);
    },
  );
  const visit = useCallback(
    (r: Room | 'desk' | 'door', part?: string, deskSearch?: Visit['deskSearch']): void => {
      // The door lies over the room they are in, which stays as it is.
      if (r === 'door') return leave?.({ room: 'door', ...(part ? { part } : {}) });
      if (r === 'desk') {
        set([]);
        leave?.({ room: r, ...(part ? { part } : {}), ...(deskSearch ? { deskSearch } : {}) });
        return;
      }
      if (leave && gated({ room: r })) {
        leave({ room: r });
        return;
      }
      if (r === 'lab' && looksAt.current) labMarket.set(known(plug.daily?.asset(looksAt.current).read())?.future);
      set([]);
      nearRoom(r);
      go(r, part);
    },
    [plug, leave, gated, go, set],
  );
  const near = useCallback(
    (r: Room): void => {
      nearRoom(r);
      onceItRests(r === 'money' && r !== room ? () => askMoney(plug) : undefined);
    },
    [plug, room],
  );
  const would = useMemo(() => new Would(), []),
    asks = useSyncExternalStore(would.watch, () => !!would.read());
  const cmd = useCommand({ plug, go: (p) => open('home', 0, '', p), room: visit, here: () => null });
  useOn([at], () => {
    if (at?.room === 'lab') labLeads(at);
    if (at?.room === 'follow' && at.part) followLook.set(at.part);
  });
  const house = useMemo<House>(
    () => ({
      plug,
      open,
      times,
      leave: (to) => {
        if (to.room !== 'replay' && to.room !== 'lab' && to.room !== 'follow' && to.room !== 'more') return leave?.(to);
        if (to.room === 'follow') followLook.set(to.part);
        if (to.room === 'lab') labLeads(to);
        visit(to.room, to.part);
      },
      ...(elsewhere ? { elsewhere } : {}),
      ...(href ? { href } : {}),
      desk: (market) => leave?.({ room: 'desk', ...(market ? { market } : {}) }),
      home: () => visit('home'),
      finds: {
        use: () => cmd.c.read(),
        pick: (k) => cmd.c.choose(k),
        say: (t) => {
          cmd.c.open();
          cmd.c.type(t);
        },
      },
    }),
    [plug, open, times, cmd, leave, elsewhere, href, visit],
  );
  // "Open Money" on a page of the manual that lies over this room.
  useEffect(
    () =>
      under
        ? undefined
        : manual.leads((to) =>
            to.room === 'home' || to.room === 'markets' || to.room === 'money' || to.room === 'activity'
              ? visit(to.room)
              : to.room === 'account'
                ? open('home', 0, '', pageAt(to))
                : house.leave?.(to),
          ),
    [house, open, under, visit],
  );
  useWake();
  useIntent(Stage, OPENS);
  // The strip of colours lies over everything, so Escape takes it away first.
  const [tuner, tune] = useTuner();
  const holdsOn = useEffectEvent(() => tuner || asks || ALONE.has(room) || !trail.every(opensAgain));
  useEffect(() => staysFor(() => holdsOn()), []);
  const [replayDeskOpen, setReplayDeskOpen] = useState(false);
  const covered = !!under || (room === 'replay' && replayDeskOpen);
  useStageKeys(!covered && (tuner || trail.length > 0), () => (tuner ? tune(false) : back(trail.length - 1)));
  useStageKeys(!covered && !tuner && !trail.length, () => times.line.now());
  const some = known(usePart(seenOf(plug).holdings, () => sharesOf(plug).length > 2)) === true;
  const [wide, stretch] = useState(innerWidth >= 2600);
  useEffect(() => {
    const f = (): void => stretch(innerWidth >= 2600);
    // While the desk is open nobody listens here, and the window may have become another one meanwhile.
    f();
    addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);
  const way = useMemo<RoomProps>(() => ({ trail, back: (n) => back(n + 1), shut: () => back(0) }), [trail, back]);
  return (
    <HouseIs.Provider value={house}>
      <WouldIs.Provider value={would}>
        <Pool calm={some ? 0 : 0.8}>
          <div
            className={`glass surfaceControls${covered ? ' staged' : room === 'home' ? (wide ? ' wide' : trail.length ? ' staged' : '') : ALONE.has(room) && trail.length ? ' staged' : ''}${asks ? ' asks' : ''}`}
            inert={covered}
          >
            <header className="bar">
              <span className="brand">
                <Mark />
              </span>
              <What />
              <Palette
                plug={plug}
                cmd={cmd}
                go={(p) => open('home', 0, '', p)}
                home={room === 'home' && !covered && !trail.length && !asks}
                again={again}
                reviewing={trail.some((p) => REVIEW_PAGES.has(p.k))}
              />
              <Feedback />
              <Who
                plug={plug}
                leave={leave}
                out={out}
                account={plug.person ? () => visit('account') : null}
                nearAccount={plug.person ? () => nearRoom('account') : undefined}
              />
            </header>
            <Pane as="nav" className="rail" r={12} edge={16} label="Rooms">
              <Lens<Room>
                tall
                heavy
                rooms
                label="Rooms"
                on={
                  room === 'more' && /^(card|pay|payouts|passes|savings|get-paid|till|shop)\b/.test(part ?? '')
                    ? 'money'
                    : ALONE.has(room) && room !== 'lab'
                      ? 'home'
                      : room
                }
                set={visit}
                near={near}
                of={NAMES.map(
                  ([k, w]) =>
                    [
                      k,
                      <span key={k} className="room">
                        <svg viewBox="0 0 18 18" aria-hidden>
                          <path d={ICON[k]} />
                        </svg>
                        <small>{w}</small>
                      </span>,
                    ] as const,
                )}
              />
            </Pane>
            <Door
              plug={plug}
              go={() => visit('desk')}
              near={() => {
                ahead?.('desk');
                askDesk(plug);
              }}
            />
            {mounted.map((r) => {
              const shown = r === room;
              const props = shown ? way : QUIET_WAY;
              return (
                <Activity key={r} mode={shown ? 'visible' : 'hidden'}>
                  {r === 'replay' ? <EndsReplay /> : null}
                  <Guard key={r}>
                    {r === 'home' ? (
                      <GlassHome under={under} dock={wide && shown ? way : null} />
                    ) : r === 'markets' ? (
                      <Markets {...props} />
                    ) : r === 'money' ? (
                      <MoneyRoom {...props} />
                    ) : r === 'account' ? (
                      <AccountRoom {...props} />
                    ) : r === 'replay' ? (
                      shown ? (
                        <main>
                          <ReplayRoom
                            plug={plug}
                            back={() => visit('home')}
                            toTrades={() => visit('activity')}
                            phone={false}
                            onDeskOpen={setReplayDeskOpen}
                            leave={(to) => {
                              if (
                                to.room === 'home' ||
                                to.room === 'markets' ||
                                to.room === 'money' ||
                                to.room === 'activity' ||
                                to.room === 'account' ||
                                to.room === 'replay'
                              ) {
                                visit(to.room);
                                return;
                              }
                              leave?.(to);
                            }}
                          />
                        </main>
                      ) : null
                    ) : r === 'follow' ? (
                      <FollowRoom key={scope} plug={plug} door={() => leave?.({ room: 'door' })} />
                    ) : r === 'lab' ? (
                      <LabRoom key={scope} plug={plug} door={() => leave?.({ room: 'door' })} />
                    ) : r === 'more' ? (
                      <MoreRooms
                        key={scope}
                        plug={plug}
                        at={shown ? (part ?? '') : null}
                        to={(p) => visit('more', p)}
                        door={() => leave?.({ room: 'door' })}
                      />
                    ) : (
                      <ActivityRoom {...props} />
                    )}
                  </Guard>
                </Activity>
              );
            })}
            {((room === 'home' && !wide) || ALONE.has(room)) && trail.length ? <Stage {...way} /> : null}
            {tuner ? <Tuner shut={() => tune(false)} /> : null}
          </div>
        </Pool>
      </WouldIs.Provider>
    </HouseIs.Provider>
  );
}
/** The page around it draws itself again at every step; Home only when something it was given changed. */
export default memo(Glass);
function Who({
  plug,
  leave,
  out,
  account,
  nearAccount,
}: {
  plug: Plug;
  leave: ProductProps['leave'];
  out: ProductProps['out'];
  account: (() => void) | null;
  nearAccount?: (() => void) | undefined;
}): JSX.Element {
  const open = useOpen(),
    who = known(useLive(plug.who)),
    p = usePrices(useLive(plug.quotes), useUnsure(plug));
  return (
    <div className="who">
      <span className={p.live ? 'live' : p.quiet ? '' : 'warn'}>
        <i />
        {p.live ? 'Live' : p.say}
      </span>
      {who?.as === 'visitor' ? (
        <button
          type="button"
          className="to-door"
          onClick={() =>
            who.next
              ? void who.next.start()
              : leave
                ? leave({ room: 'door' })
                : open('', {
                    k: 'told',
                    words: 'You are looking around, and nothing you do here is real. Signing in opens in the app itself.',
                    good: true,
                  })
          }
        >
          Sign in
        </button>
      ) : (
        <Me
          name={who?.name ?? null}
          known={!!who}
          leave={leave}
          out={out}
          account={account}
          {...(nearAccount ? { near: nearAccount } : {})}
        />
      )}
    </div>
  );
}
