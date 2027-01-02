/**
 * The phone, a product of its own. A dark liquid scrolls with the page and quiet glass lies in it; one dock floats under the thumb; whatever is
 * touched comes up as a sheet of glass from below and is thrown down again. It shares its material with the desktop, never its pages.
 */
import {
  Activity,
  startTransition,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type JSX,
} from 'react';
import type { ProductProps, Visit } from '../../base/house.ts';
import { manual } from '../../base/manual.ts';
import { askMoney } from '../../base/ask-ahead.ts';
import { phoneAround } from '../../base/phone-around.ts';
import { buildNext, thinLine } from '../../base/free.ts';
import { AGAIN, useWentOn } from '../../base/go-on.ts';
import { staysFor } from '../../base/renews.ts';
import { bringWayOut } from '../../base/way-out.ts';
import { timedHere } from '../columns/spread.tsx';
import { ProForm } from './pro-way.ts';
import { useShutBehind } from '../../base/shut.ts';
import { recordedAt, recordedOnPhone } from '../../base/recorded.ts';
import { isOwn } from '../../places.ts';
import { useAppSpeaks } from '../../speech/app/follow.ts';
import type { MarketId, Plug } from '../../plug.ts';
import { askChart } from '../columns/ask-chart.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Guard } from '../columns/guard.tsx';
import { EndedIdeas } from '../columns/ended-way.ts';
import { ToEntry } from '../columns/to-entry-way.ts';
import { later, useIntent, Waits } from '../columns/later.tsx';
import { Times } from '../columns/times.tsx';
import { idOf, known, houseRoom, opensAgain, pageAt, type Page } from '../columns/trail.ts';
import { useArrives } from '../columns/arrives.ts';
import { useCollects } from '../pay/here.ts';
import { useOnLayout } from '../columns/kept.ts';
import { EndsReplay } from '../replay/ends.ts';
import { useStageKeys } from '../glass/stage-keys.ts';
import { useTuner } from '../glass/tuner-state.ts';
import { dealOfPage, pressedIn } from '../columns/landed.ts';
import { Would } from '../glass/would-here.ts';
import { WouldIs } from '../glass/would-is.ts';
import { useCompared } from './compared.ts';
import { Dock } from './dock.tsx';
import type { Room } from './dock-rooms.ts';
import { PhoneHome } from './home.tsx';
import { Opens, afterPicture, applyOpen, tellOpen, type Any, type Open } from './opens.ts';
import { Pin } from './pin.tsx';
import { Pool } from './pool.tsx';
import type { Sheet, SheetProps } from './sheet.tsx';
import { depthOf, rest } from './slide.ts';
import { askStudy, readChoice, Study } from './study-way.ts';
import { TenRoom, type TenPart } from './ten/way.ts';
import { PastRoom } from './past/way.ts';
import { backToNow, pastAsked } from '../desk/past/now.ts';
import { byFinger, light, pressed, staysLit } from './touch.ts';
import type { FollowPhoneProps } from '../follow/phone.tsx';
import type { LabPhoneProps } from '../lab/phone.tsx';
import type { RoomsProps } from '../rooms/screen.ts';
import { followLook } from '../../base/follow-of.ts';
import { labLeads } from '../../base/lab-of.ts';
import './phone.css';
// Under a name of its own: one file for the Mac and the phone would be loaded before the styles of both, and their resets would take every button away.
import './press.css';
import './feel.css';
import './study.css';
import './narrow.css';

const MarketsRoom = later<object>(() => import('./room-markets.tsx').then((m) => m.MarketsRoom));
const MoneyRoom = later<object>(() => import('./room-money.tsx').then((m) => m.MoneyRoom));
const ActivityRoom = later<object>(() => import('./room-activity.tsx').then((m) => m.ActivityRoom));
const ReplayRoom = later<{ plug: Plug; back: () => void; toTrades?: () => void; phone: boolean; leave?: ProductProps['leave'] }>(() =>
  import('../replay/asked.tsx').then((m) => m.AskedReplayRoom),
);
const FollowRoom = later<FollowPhoneProps>(() => import('../follow/phone.tsx').then((m) => m.FollowPhone));
const LabRoom = later<LabPhoneProps>(() => import('../lab/phone.tsx').then((m) => m.LabPhone));
/** Every room that came later is one part, so a new one adds nothing here. */
const MoreRooms = later<RoomsProps>(() => import('../rooms/phone.tsx').then((m) => m.Rooms));
const SentLater = later<ComponentProps<typeof import('./sent.tsx').PhoneSent>>(() => import('./sent.tsx').then((m) => m.PhoneSent));
const Sheets = later<SheetProps>(() => import('./sheet.tsx').then((m) => m.SheetIs));
const moreSheetsHere = (): Promise<void> => import('./sheet.tsx').then((m) => m.moreSheetsHere?.());
/** For whoever arrives on a sheet: it is drawn together with the page. */
export const sheetsHere = Sheets.prefetch;
if (typeof location !== 'undefined' && /^\/(?:trade\/(?:futures|perps|spot)|coin\/)/.test(location.pathname)) {
  void Sheets.prefetch();
  if (/[?&]stop=1(?:&|$)/.test(location.search)) void moreSheetsHere().catch(() => undefined);
}
const Tuner = later<{ shut(): void }>(
  () => import('../glass/tuner.tsx').then((m) => m.Tuner),
  (p) => p.shut,
);
/** The sheet holds every form, review and receipt of a trade here. Two more lead to one: the denser form and the large chart (`base/way-out.ts`). */
const WAY_OUT = [
  Sheets.prefetch,
  moreSheetsHere,
  ProForm.prefetch,
  Study.prefetch,
  timedHere,
  EndedIdeas.prefetch,
  ToEntry.prefetch,
  SentLater.prefetch,
];
/** `ten`: the recorded trade somebody took over. */
type PhoneRoom = Room | 'replay' | 'ten' | 'past' | 'lab' | 'follow' | 'more';
const LATER = {
  markets: MarketsRoom,
  money: MoneyRoom,
  activity: ActivityRoom,
  replay: ReplayRoom,
  ten: TenRoom,
  past: PastRoom,
  lab: LabRoom,
  follow: FollowRoom,
  more: MoreRooms,
};
/** The rooms of the dock, in the order they are built. */
const BESIDE = ['markets', 'money', 'activity'] as const;
type Beside = (typeof BESIDE)[number];
/** These have no dock: whoever is in one is in the middle of something. */
const bare = (r: PhoneRoom): r is Exclude<PhoneRoom, Room> =>
  r === 'replay' || r === 'ten' || r === 'past' || r === 'lab' || r === 'follow' || r === 'more';
/** What opens a sheet: a press in a room. Signing in leads to the door. */
const OPENS = '.ph .room :is(button, [role=button]):not([type=submit], .to-door)';
const nearRoom = (r: PhoneRoom): void => (r === 'home' ? undefined : LATER[r].near());

/** A review is asked, or an answer is being read: nothing stands beside those, and nothing moves under the thumb. */
const QUIET: ReadonlySet<Any['k']> = new Set(['sure', 'suremoney', 'suresell', 'surepay', 'surewallet', 'done', 'pay', 'paid', 'collect']);
let ids = 1;
/** Pages that are rooms here: they are walked to, not laid over the one you are in. */
const roomOf = (p: Any): Room | null =>
  p.k === 'home' || p.k === 'money' || p.k === 'activity' ? p.k : p.k === 'markets' && !p.buy ? 'markets' : null;

/** One step of the browser's history: how many steps it lies over the first, the room that stands there, and the coin or the account laid over it. */
interface Step {
  phone: number;
  first: PhoneRoom;
  room: PhoneRoom;
  over: Over | null;
  /** How far they are in the recorded trade. */ part?: TenPart;
  /** The way through `more`, also when it lies under a room opened from there. */ way?: Way;
}
/** Where they came into `more`, and each part they went on to. Empty: none of it lies under where they are. */
type Way = readonly string[];
/** What is laid over a room and has an address of its own. */
type Over = Extract<Page, { k: 'coin' | 'account' | 'deal' }>;
const stepAt = (state: unknown): Step | null => {
  const s = state as Step | null;
  return typeof s?.phone === 'number' && s.first ? s : null;
};
/** Where the page opens: where this step of the browser's history stood, or else what the address asks for. */
function begin(
  at: Visit | undefined,
  plug: Plug,
): { room: PhoneRoom; page: Page | null; first: PhoneRoom; have: number; part?: TenPart | undefined; way?: Way | undefined } {
  const kept = stepAt(history.state);
  // A press that was on its way leads to its trade, which says what became of it.
  if (kept) {
    const [pressed, over] = [pressedIn(history.state), kept.over ?? null],
      there = over?.k === 'deal' && over.market === pressed?.market;
    return {
      // A replay stands in this page alone. Loaded anew there is none.
      room: kept.room === 'past' ? 'home' : kept.room,
      page: pressed && !there ? pressed : over,
      first: kept.first,
      have: kept.phone,
      part: kept.part,
      way: kept.way,
    };
  }
  // The address of a recorded trade is the desk's own, so a link opens the same one on both.
  if (at?.room === 'desk' && recordedOnPhone() && recordedAt()) return { room: 'ten', page: null, first: 'ten', have: 0 };
  if (at?.room === 'lab') labLeads(at);
  if (at?.room === 'follow') followLook.set(at.part);
  const room: PhoneRoom =
    at?.room === 'markets' ||
    at?.room === 'money' ||
    at?.room === 'activity' ||
    at?.room === 'replay' ||
    at?.room === 'lab' ||
    at?.room === 'follow' ||
    at?.room === 'more'
      ? at.room
      : 'home';
  // The desk needs a big screen: a link to a market of it, as notices carry, opens that coin's page here, or its stop sheet when `stop=1`.
  const page =
    at?.room === 'desk' && at.market
      ? at.part === 'stop'
        ? ({ k: 'exit', id: idOf(plug, at.market), market: at.market, what: 'stop' } as const)
        : ({ k: 'coin', id: at.market } as const)
      : pageAt(at);
  return { room, page, first: room, have: 0, way: room === 'more' ? [at?.part ?? ''] : undefined };
}

export default function Phone({ plug, at, leave, out, href, elsewhere, under = false, scope = 0 }: ProductProps): JSX.Element {
  // A room that changes the language by itself leaves the bars around it to be said again here.
  useAppSpeaks();
  const [begun] = useState(() => begin(at, plug)),
    [stack, setStack] = useState<readonly Sheet[]>(() => (begun.page ? [{ id: ids++, page: begun.page, out: false } as Sheet] : [])),
    [room, walk] = useState<PhoneRoom>(begun.room),
    [part, turn] = useState<TenPart>(begun.part ?? ''),
    [walked, lead] = useState<Way>(begun.way ?? []),
    /** Which recorded trade. */ hour = useRef(recordedOnPhone() ? recordedAt() : null),
    box = useRef<HTMLDivElement>(null),
    scene = useRef<HTMLDivElement>(null);
  const live = stack.filter((x) => !x.out);
  const all = useRef(stack);
  all.current = stack;
  /** A page a finger opened, which comes after the picture in which its press is lit. Whatever else happens to the sheets happens after it. */
  const due = useRef<{ off(): void; come(): void } | null>(null);
  const settle = useCallback((): void => due.current?.come(), []);
  useEffect(() => () => due.current?.off(), []);
  /** Everything from the `from`th sheet on goes. Each says itself when it is out of sight, and is taken away then. */
  const shut = useCallback(
    (from: number): void => {
      settle();
      setStack((s) => {
        const gone = new Set(
          s
            .filter((x) => !x.out)
            .slice(from)
            .map((x) => x.id),
        );
        return gone.size ? s.map((x) => (gone.has(x.id) ? { ...x, out: true } : x)) : s;
      });
    },
    [settle],
  );
  const shutId = useCallback(
    (id: number): void => {
      settle();
      setStack((s) => {
        const keep = s.filter((x) => !x.out),
          i = keep.findIndex((x) => x.id === id);
        if (i < 0) return s;
        const gone = new Set(keep.slice(i).map((x) => x.id));
        return s.map((x) => (gone.has(x.id) ? { ...x, out: true } : x));
      });
    },
    [settle],
  );
  const shutAbove = useCallback(
    (id: number): void => {
      settle();
      setStack((s) => {
        const keep = s.filter((x) => !x.out),
          i = keep.findIndex((x) => x.id === id);
        if (i < 0) return s;
        const gone = new Set(keep.slice(i + 1).map((x) => x.id));
        return gone.size ? s.map((x) => (gone.has(x.id) ? { ...x, out: true } : x)) : s;
      });
    },
    [settle],
  );
  const gone = useCallback((id: number): void => setStack((s) => s.filter((x) => x.id !== id || !x.out)), []);
  /** Taken out of the air and put back, unless another has come up meanwhile. */
  const stay = useCallback((id: number): boolean => {
    const s = all.current,
      i = s.findIndex((x) => x.id === id);
    if (i < 0 || s.slice(i + 1).some((x) => !x.out)) return false;
    setStack((t) => t.map((x) => (x.id === id ? { ...x, out: false } : x)));
    return true;
  }, []);
  // ---- the way back: one step in the browser's history for every sheet, and one for a room that isn't the one it opened with. The phone's own back, a button or a swipe, goes one step.
  // Each step says in the address what stands there, so that a reload and a link open the same.
  const top = live.findLast((x) => x.page.k === 'coin' || x.page.k === 'account' || dealOfPage(x.page))?.page,
    laid: Over | null = !top ? null : top.k === 'coin' || top.k === 'account' ? top : dealOfPage(top),
    which = JSON.stringify(laid),
    first = begun.first,
    deep =
      live.length +
      (room === first ? 0 : 1) +
      (room === 'ten' && part ? 1 : 0) +
      Math.max(0, walked.length - (room === 'more' || first === 'more' ? 1 : 0)),
    steps = useRef({ have: begun.have, want: deep, busy: false, begun: false, under }),
    stands = useRef({ room, over: laid, part, walked });
  stands.current = { room, over: laid, part, walked };
  const even = useCallback((): void => {
    const h = steps.current;
    if (h.busy) return;
    const { room, over, part, walked } = stands.current;
    const put = (phone: number, room: PhoneRoom, over: Over | null, on: boolean, part: TenPart = ''): void => {
      // The step they came in by has only the beginning of the way, and each one after it a part more.
      const all = walked.length || room !== 'more' ? walked : (begun.way ?? ['']),
        been = room === 'more' ? all.slice(0, Math.max(1, phone + (first === 'more' ? 1 : 0))) : phone ? all : [],
        step: Step = { phone, first, room, over, ...(room === 'ten' && part ? { part } : {}), ...(been.length ? { way: been } : {}) },
        url = href?.(
          over?.k === 'coin'
            ? { room: 'coin', part: over.id }
            : over?.k === 'deal'
              ? { room: 'deal', market: over.market, ...(over.id ? { part: over.id } : {}) }
              : over
                ? { room: 'account' }
                : room === 'ten'
                  ? { room: 'desk', ...(hour.current ? { part: hour.current } : {}) }
                  : room === 'past'
                    ? { room: 'home' }
                    : { room, ...(room === 'more' && been.at(-1) ? { part: been.at(-1)! } : {}) },
        );
      if (on) history.pushState(step, '', url);
      else history.replaceState(step, '', url);
    };
    if (h.want < h.have) {
      h.busy = true;
      // The browser goes back a moment later. Whoever loads the page again until then finds the trade that was answered, not what lay under its form.
      if (over?.k === 'deal') put(h.have, room, over, false, part);
      history.go(h.want - h.have);
      return;
    }
    if (!h.have && h.want) put(0, first, null, false);
    while (h.have < h.want) {
      h.have++;
      put(h.have, room, h.have === h.want ? over : null, true, h.have === h.want ? part : '');
    }
    put(h.have, room, over, false, part);
  }, [first, begun, href]);
  useEffect(() => {
    const h = steps.current,
      through = h.under && !under;
    h.under = under;
    // While the door lies over this page the address is its own.
    if (under) return;
    // They came through it: the step it stood on is one more over the one they opened it from, and is gone back at once.
    if (through && h.begun && !stepAt(history.state)) h.have++;
    h.begun = true;
    h.want = deep;
    even();
  }, [deep, room, part, walked, which, even, under]);
  useEffect(() => {
    const pop = (e: PopStateEvent): void => {
      const to = stepAt(e.state),
        h = steps.current;
      // A step that isn't this page's: whatever it was on its way to, it isn't any more.
      if (!to) {
        h.busy = false;
        return;
      }
      const at = to.phone,
        ours = h.busy;
      h.busy = false;
      h.have = at;
      // Forward again into the recorded trade, or to what was decided in it: that much is known without anything else on the page.
      if (!ours && at > h.want && to.room === 'ten' && !all.current.some((x) => !x.out)) {
        h.want = at;
        walk('ten');
        turn(to.part ?? '');
        lead(to.way ?? []);
        return;
      }
      if (ours || at >= h.want) {
        even();
        return;
      }
      // The phone went back by itself. Where it has shown that already, nothing moves a second time.
      const s = all.current.filter((x) => !x.out),
        keep = Math.max(0, s.length - (h.want - at));
      h.want = at;
      if (s.length) {
        if ((e as { hasUAVisualTransition?: boolean }).hasUAVisualTransition) {
          setStack(s.slice(0, keep));
          // No sheet flies away then, so nothing else brings what had stepped back behind it to its place.
          const front = keep ? box.current?.querySelector<HTMLElement>(`.sh[data-id="${s[keep - 1]!.id}"]`) : scene.current;
          if (front) {
            depthOf(front).set(1000);
            rest(front);
          }
        } else shut(keep);
      }
      if (h.have === 0 || !s.length) {
        walk(to.room);
        turn(to.part ?? '');
        lead(to.way ?? []);
      }
    };
    addEventListener('popstate', pop);
    return () => removeEventListener('popstate', pop);
  }, [even, shut]);
  useEffect(() => light(box.current!), []);
  useLayoutEffect(() => {
    if (room !== 'home') box.current!.dataset['met'] = '';
  }, [room]);

  const now = useRef(room);
  now.current = room;
  const { again, leaves, asksIn } = useCompared(live, `${scope}:${room}`, under);
  const visit = useCallback(
    (r: PhoneRoom, to = ''): void => {
      if (r !== 'ten' && r !== 'past' && leave && elsewhere?.({ room: r })) {
        leave({ room: r });
        return;
      }
      tellOpen();
      leaves();
      shut(0);
      turn('');
      // Where they have been already on this way, they go back to. A room opened from there without a dock lies on it, so the phone's own back leads there again.
      if (r === 'more') lead((was) => (was.includes(to) ? was.slice(0, was.indexOf(to) + 1) : now.current === r ? [...was, to] : [to]));
      else if (!bare(r) || r === first) lead([]);
      if (now.current === r) toTop();
      else {
        nearRoom(r);
        walk(r);
      }
    },
    [shut, leaves, elsewhere, leave, first],
  );
  const near = useCallback(
    (r: PhoneRoom): void => {
      nearRoom(r);
      if (r === 'money' && now.current !== r) askMoney(plug);
    },
    [plug],
  );
  const home = useCallback(() => visit('home'), [visit]);
  /** Opens a page from the sheet at `at` (−1 is the room), identified by stable `fromId` when opened from a sheet. */
  const open = useCallback<Open>(
    (page, at = -1, fromId, asked) => {
      // The page they pressed for is on its way, and once it stands nothing under it can be pressed.
      if (due.current && byFinger()) return;
      // A link that came is read by everybody: sent to the door here, whoever just closed the door would stand at it again.
      const place = page && page.k !== 'collect' && houseRoom(page);
      if (place && leave && elsewhere?.(place)) {
        leave(place);
        return;
      }
      if (page) tellOpen();
      if (!page) {
        if (fromId !== undefined) shutAbove(fromId);
        else shut(at + 1);
        return;
      }
      const to = roomOf(page);
      if (to) {
        visit(to);
        return;
      }
      if (page.k === 'done' && page.quiet) {
        settle();
        setStack((s) => applyOpen(s, page, at, fromId, null as ((p: Any) => Sheet) | null));
        return;
      }
      Sheets.near();
      if (page.k !== 'coin') void moreSheetsHere().catch(() => undefined);
      if (page.k === 'coin') {
        const main = known(plug.daily?.asset(page.id).read())?.main;
        if (!askStudy(plug, main)) askChart(plug, main, readChoice(plug).span);
      }
      // A coin rises out of the line that was pressed.
      const line = page.k === 'coin' ? pressed() : null,
        // Read here: once the page under it rests, nothing on it has the focus any more.
        back = document.activeElement as HTMLElement | null,
        from = asked === undefined ? undefined : { words: asked, place: asksIn.current };
      const come = (): void =>
        setStack((s): readonly Sheet[] =>
          applyOpen(s, page, at, fromId, (p) => ({ id: ids++, page: p, out: false, line, back, asked: from }) as Sheet),
        );
      settle();
      if (!byFinger()) return come();
      const dark = staysLit(),
        next = {
          off: () => {
            wait();
            dark();
            due.current = null;
          },
          come: () => {
            wait();
            due.current = null;
            come();
            // It goes out in the picture in which the page begins to come, and not before.
            afterPicture(dark);
          },
        },
        wait = afterPicture(next.come);
      due.current = next;
    },
    [plug, asksIn, visit, shut, shutAbove, settle, elsewhere, leave],
  );
  useArrives(
    plug,
    live.some((x) => x.page.k === 'taken'),
    () => open({ k: 'taken' }),
  );
  useCollects(
    plug,
    live.some((x) => x.page.k === 'collect'),
    !!under,
    () => open({ k: 'collect' }),
  );
  // One line runs through the page: the total, every trade and every coin stand at the moment the thumb is on.
  const times = useMemo(() => new Times(plug, false), [plug]);
  useEffect(() => {
    times.open();
    times.line.reach('week');
    return () => times.close();
  }, [times]);
  const would = useMemo(() => new Would(), []),
    asks = useSyncExternalStore(would.watch, () => !!would.read());
  const house = useMemo<House>(
    () => ({
      plug,
      times,
      open: (_lane, at, _id, page) => open(page, at),
      desk: () => {},
      home: () => visit('home'),
      leave: (to) => {
        if (to.room === 'replay' || to.room === 'lab' || to.room === 'follow' || to.room === 'more') {
          if (to.room === 'lab') labLeads(to);
          if (to.room === 'follow') followLook.set(to.part);
          return visit(to.room, to.part);
        }
        // What this page holds itself: the house would only change the address, and nothing here would move.
        const page = elsewhere?.(to) ? null : pageAt(to);
        if (page) return open(page, all.current.filter((x) => !x.out).length - 1);
        if (to.room === 'home' || to.room === 'markets' || to.room === 'money' || to.room === 'activity') return visit(to.room);
        if (to.room !== 'desk' || !to.part || !recordedOnPhone()) return leave?.(to);
        hour.current = to.part;
        visit('ten');
      },
      ...(out ? { out } : {}),
      ...(href ? { href } : {}),
      finds: { use: () => ({}) as never, pick: () => {}, say: () => {} },
    }),
    [plug, open, times, leave, elsewhere, out, href, visit],
  );
  // A candle was tapped: the replay stands in a room of its own, and the sheets over it are about that moment. Back to now leads to the coin again.
  const asked = useSyncExternalStore(pastAsked.watch, pastAsked.read, () => null),
    [pastPlug, lend] = useState<Plug | null>(null),
    cameFrom = useRef<{ room: PhoneRoom; id: string } | null>(null);
  useEffect(() => {
    const was = cameFrom.current;
    if (asked?.open && !was) {
      cameFrom.current = { room: now.current, id: idOf(plug, asked.from.market) };
      visit('past');
    } else if (!asked?.open && was) {
      cameFrom.current = null;
      if (now.current === 'past') visit(was.room);
      else if (now.current !== was.room) return;
      open({ k: 'coin', id: was.id });
    }
  }, [asked, visit, open, plug]);
  // The phone's own way back leaves it too.
  const wasIn = useRef(room);
  useEffect(() => {
    if (wasIn.current === 'past' && room !== 'past') backToNow();
    wasIn.current = room;
  }, [room]);
  const sheetsIn = useMemo(() => (room === 'past' && pastPlug ? { ...house, plug: pastPlug } : house), [room, pastPlug, house]);
  // "Open Money" on a page of the manual that lies over this room.
  useEffect(() => (under ? undefined : manual.leads((to) => house.leave?.(to))), [house, under]);

  // ---- the dock draws together when the page is pushed up, and opens when it comes down. No page is drawn again for it.
  const was = useRef({ top: 0, run: 0 });
  const over = useCallback((top: number, most: number): void => {
    const b = box.current,
      w = was.current;
    if (!b) return;
    const y = Math.max(0, Math.min(most, top)),
      by = y - w.top;
    w.top = y;
    w.run = Math.sign(by) === Math.sign(w.run) ? w.run + by : by;
    if (y < 40 || w.run < -26) delete b.dataset['small'];
    else if (w.run > 30 && y > 90) b.dataset['small'] = '';
    if (y > 118) b.dataset['pin'] = '';
    else delete b.dataset['pin'];
  }, []);
  const [tuner, tune] = useTuner();
  // Until it is here every answer opens its whole page.
  const SentIs = SentLater.useWay(plug.mode !== 'watching' && live.length > 0).is;
  const holdsOn = useEffectEvent(() => tuner || asks || bare(room) || !live.every((x) => opensAgain(x.page)));
  useEffect(() => staysFor(() => holdsOn()), []);
  useIntent(Sheets, OPENS);
  const way = Sheets.useWay(live.length > 0),
    SheetIs = way.is;
  // What is put away before they are here has nothing to fly out of sight.
  useEffect(() => {
    if (!SheetIs && stack.some((x) => x.out)) setStack((s) => s.filter((x) => !x.out));
  }, [SheetIs, stack]);
  useStageKeys(!under && (tuner || live.length > 0), () => (tuner ? tune(false) : shut(live.length - 1)));
  // The page steps back under the door as under every sheet, and comes forward when that goes.
  const lay = useRef<boolean | null>(null);
  useOnLayout([under], () => {
    const page = scene.current!,
      way = depthOf(page),
      was = lay.current;
    lay.current = under;
    if (live.length || under === (was ?? false)) return;
    if (!under) way.go(1000, 0, 0, () => rest(page));
    else if (was === null) way.set(0);
    else way.go(0, 0, 0);
  });
  /** What stands behind a sheet: the sheet below it that stays, or the page. Null while another sheet above it still holds that back. */
  const behind = (id: number): HTMLElement | null => {
    const s = all.current,
      i = s.findIndex((x) => x.id === id);
    if (i < 0 || s.slice(i + 1).some((x) => !x.out)) return null;
    const low = s.slice(0, i).findLast((x) => !x.out);
    return low ? (box.current?.querySelector<HTMLElement>(`.sh[data-id="${low.id}"]`) ?? null) : scene.current;
  };

  // Keep visited rooms alive in hidden <Activity>.
  // Drop hidden rooms synchronously on sign-out or account switch (`scope` bump).
  const [visited, setVisited] = useState<{ scope: number; rooms: readonly PhoneRoom[] }>(() => ({ scope, rooms: [room] }));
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
  useWentOn(plug, under, (draft) => open({ k: 'done', draft, out: AGAIN, words: '' }, live.length - 1));
  // The sheet and the rooms beside this one are made ready before anybody presses, as on the desktop. A hidden room asks for nothing and hears of nothing.
  useEffect(() => {
    if (bare(room) || under) return;
    const rooms = visited.scope === scope ? visited.rooms : [room];
    const beside = (): Beside[] => {
      const read = plug.who.read(),
        who = 'value' in read ? read.value : null;
      // Whoever only looks around finds the door before every room of somebody's own.
      return BESIDE.filter((r) => !rooms.includes(r) && !(who?.as === 'visitor' && !who.next && isOwn({ room: r })));
    };
    // On a thin line Home brings only itself along.
    if (!beside().length || (room === 'home' && thinLine())) return;
    return buildNext(cameAt.current, beside, {
      files: (r) => Promise.all([LATER[r].prefetch(), Sheets.prefetch()]),
      // Then this begins anew, with the next one.
      build: (r) =>
        startTransition(() =>
          setVisited((was) => (was.scope !== scope || was.rooms.includes(r) ? was : { scope, rooms: [...was.rooms, r] })),
        ),
    });
  }, [room, under, scope, visited, plug]);

  // How it looks, for the first moment of their next visit.
  useEffect(() => {
    if (room !== 'home' || under || plug.mode === 'watching') return;
    return plug.lastPicture?.('home', () => import('../columns/last-home').then((one) => one.take(() => times.line.moment.is === 'now')));
  }, [plug, room, under, times]);

  const covered = live.length > 0 || under,
    /** It has stepped back for what lies over it. */ back = !!(SheetIs && live.length) || under,
    /** The way around lies over all of it, so the liquid rests. */ around = useSyncExternalStore(phoneAround.watch, phoneAround.lies);
  useShutBehind(covered);

  return (
    <HouseIs.Provider value={house}>
      <Opens.Provider value={open}>
        <WouldIs.Provider value={would}>
          <div
            className={`ph surfaceControls${asks ? ' asks' : ''}`}
            ref={box}
            inert={under}
            data-covered={back ? '' : undefined}
            data-tunes={tuner ? '' : undefined}
            data-past={room === 'past' ? '' : undefined}
          >
            <div
              className={`scene${back ? ' back' : ''}`}
              ref={scene}
              data-shut={covered ? '' : undefined}
              data-bare={bare(room) ? '' : undefined}
              aria-hidden={covered || undefined}
            >
              <Pool held={covered || around} name={room} over={over}>
                {mounted.map((r) => (
                  <Activity key={r} mode={r === room ? 'visible' : 'hidden'}>
                    {r === 'replay' ? <EndsReplay /> : null}
                    <Guard>
                      {r === 'home' ? (
                        <PhoneHome under={under} />
                      ) : r === 'markets' ? (
                        <MarketsRoom />
                      ) : r === 'money' ? (
                        <MoneyRoom />
                      ) : r === 'replay' ? (
                        <ReplayRoom plug={plug} back={() => visit('home')} toTrades={() => visit('activity')} phone leave={leave} />
                      ) : r === 'follow' ? (
                        <FollowRoom key={scope} plug={plug} back={() => visit('home')} door={() => leave?.({ room: 'door' })} />
                      ) : r === 'lab' ? (
                        <LabRoom key={scope} plug={plug} back={() => visit('home')} door={() => leave?.({ room: 'door' })} />
                      ) : r === 'more' ? (
                        <MoreRooms
                          key={scope}
                          plug={plug}
                          at={r === room ? (walked.at(-1) ?? '') : null}
                          to={(p) => visit('more', p)}
                          back={() => (walked.length > 1 ? visit('more', walked.at(-2)) : visit('home'))}
                          door={() => leave?.({ room: 'door' })}
                        />
                      ) : r === 'past' ? (
                        <PastRoom plug={plug} lend={lend} back={backToNow} />
                      ) : r === 'ten' ? (
                        <TenRoom plug={plug} id={hour.current} part={part} turn={turn} back={home} />
                      ) : (
                        <ActivityRoom />
                      )}
                    </Guard>
                  </Activity>
                ))}
              </Pool>
              {SentIs && !live.length ? <SentIs part="line" plug={plug} at={-1} offers={room === 'home' || room === 'markets'} /> : null}
              {!bare(room) ? (
                <>
                  <Pin room={room} up={() => visit(room)} />
                  <Dock
                    plug={plug}
                    open={open}
                    under={under}
                    covered={covered || asks}
                    here={hereOf(live.at(-1)?.page, plug)}
                    room={room}
                    again={again}
                    visit={visit}
                    near={near}
                    box={box}
                  />
                </>
              ) : null}
            </div>
            <HouseIs.Provider value={sheetsIn}>
              {SheetIs ? (
                stack.map((x, i) => {
                  const at = x.out ? stack.slice(0, i).filter((y) => !y.out).length : live.indexOf(x);
                  return (
                    <SheetIs
                      key={x.id}
                      sheet={x}
                      at={at}
                      z={i}
                      next={(live[at + 1]?.page as Page | undefined) ?? null}
                      from={(live[at - 1]?.page.k as Page['k'] | undefined) ?? null}
                      close={() => shutId(x.id)}
                      stay={() => stay(x.id)}
                      gone={() => gone(x.id)}
                      top={!under && (x.out || x.id === live.at(-1)?.id)}
                      under={() => behind(x.id)}
                      said={
                        SentIs && room !== 'past' && !x.out && x.id === live.at(-1)?.id && !QUIET.has(x.page.k) ? (
                          <SentIs part="line" plug={plug} at={at} />
                        ) : null
                      }
                    />
                  );
                })
              ) : live.length ? (
                <Waits way={way} shut={() => shut(live.length - 1)} from={live.at(-1)?.back} />
              ) : null}
              {SentIs ? <SentIs part="judges" plug={plug} /> : null}
            </HouseIs.Provider>
            {tuner ? <Tuner shut={() => tune(false)} /> : null}
          </div>
        </WouldIs.Provider>
      </Opens.Provider>
    </HouseIs.Provider>
  );
}
/** Back to the first line: a long way is mostly jumped over, so that it never takes longer than a short one. */
const toTop = (): void => {
  const el = document.querySelector('.ph .room');
  if (!el) return;
  if (el.scrollTop > 900) el.scrollTop = 900;
  el.scrollTo({ top: 0, behavior: 'smooth' });
};
const hereOf = (p: Any | undefined, plug: Plug): MarketId | null =>
  p && p.k === 'coin' ? (known(plug.daily?.asset(p.id).read())?.main ?? null) : p && 'market' in p ? (p.market as MarketId) : null;
