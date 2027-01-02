// One quiet line over the positions: what happened while nobody looked, or how the last trade really ended.
import { createElement, useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { isTold, urgencyOf } from '../../../base/one-line';
import { stopNoun } from '../../../base/stop-words.ts';
import type { Line } from '../../../plug/lines';
import { base, price, useFeed, usePlug, useShell, val } from '../core';
import { runDeskLinePress, useDeskOneLine } from '../one-line';
import { useBench, useDesk } from '../boxes/Boxes';
import { groups } from '../boxes/layout';
import { coverage } from '../protection';
import { memory, type Bare } from './memory';
import { Ready, useReady } from '../waits';
import { extra, later } from '../../columns/later.tsx';
import { NO_STOP, useSent } from '../../sent/sent.ts';

export function useMemory() {
  const m = memory(usePlug());
  useEffect(() => m.listen(), [m]);
  return m;
}
/** Without `done` it leaves by itself, and no key takes it away before. */
export function Strip({
  children,
  done,
  label,
  head,
  oneLine,
}: {
  children: ReactNode;
  done?: () => void;
  label: string;
  head?: boolean | undefined;
  oneLine?: boolean | undefined;
}) {
  useEffect(() => {
    if (!done) return;
    const key = (e: KeyboardEvent) => {
      if (
        e.key !== 'Escape' ||
        e.defaultPrevented ||
        e.repeat ||
        document.querySelector('.summit dialog[open], .summit .workArea[data-shut], .summit :popover-open')
      )
        return;
      if (e.target instanceof Element && e.target.closest('input,select,textarea,canvas')) return;
      e.preventDefault();
      done();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [done]);
  return (
    <div className={head ? 'after inHead' : oneLine ? 'after oneLine' : 'after'} role="status" aria-label={label}>
      <div className="afterWords">{children}</div>
      {done && (
        <button className="afterDone" aria-label={'Dismiss: ' + label} onClick={done}>
          <kbd>Esc</kbd>
        </button>
      )}
    </div>
  );
}
const LEDGERS = ['positions', 'orders', 'history', 'funding'],
  IN_HEAD = ['positions', 'orders'];
/**
 * Belongs under the head of each of the four lists; it stands once, in the one that is on top where the positions are. What happened
 * while nobody looked stands in the head itself (`head`), where there is room already: it comes late, and nothing may move for it.
 */
export function AfterLine({ kind, head }: { kind: string; head?: boolean }) {
  const p = usePlug(),
    m = useMemory(),
    gap = val(useFeed(m.gap)),
    bare = useBare(),
    ready = useReady(),
    oneLine = useDeskOneLine('positions'),
    { store } = useBench(),
    { desk } = useDesk();
  const all = groups(desk.tree),
    of = (id: string) => desk.boxes[id]?.kind ?? '';
  const place = LEDGERS.map((k) => all.find((g) => g.tabs.some((id) => of(id) === k))).find((g) => g && LEDGERS.includes(of(g.on)));
  const open = useCallback(
    (what: string) => {
      const id = Object.keys(store.read().desk.boxes).find((k) => store.read().desk.boxes[k]!.kind === what);
      if (id) store.show(id);
      else store.add(what);
    },
    [store],
  );
  if (p.mode === 'watching' || !place || of(place.on) !== kind) return null;
  const win = oneLine?.moment === 'win' ? oneLine : null;
  // Whatever else this line has to say comes first.
  const sold = oneLine && isTold(oneLine) ? oneLine : null;
  const otherLine = oneLine && !win && !sold ? oneLine : null;
  const away = gap?.to ? <Gone key={gap.to} from={gap.from} to={gap.to} open={open} head={head} win={win} sold={sold} /> : null;
  if (head) return otherLine ? null : away;
  if (bare) return <NoStop {...bare} />;
  if (otherLine && (urgencyOf(otherLine) === 'forced' || urgencyOf(otherLine) === 'unprotected'))
    return <OneLineAfter key={otherLine.id} line={otherLine} />;
  if (ready.first) return <Ready key={ready.first.id} wait={ready.first} more={ready.more} />;
  if (otherLine) return <OneLineAfter key={otherLine.id} line={otherLine} />;
  return away && !IN_HEAD.includes(kind) ? away : <LastTrade open={open} win={win} sold={sold} />;
}
export function OneLineAfter({ line }: { line: Line }) {
  const p = usePlug();
  const shell = useShell();
  const positions = val(useFeed(p.positions));
  const [dismissedId, setDismissedId] = useState<string | null>(null);
  if (dismissedId === line.id) return null;
  const tier = urgencyOf(line);
  return (
    <Strip
      oneLine
      label={line.words}
      done={
        tier === 'forced'
          ? undefined
          : () => {
              setDismissedId(line.id);
              p.lines?.ignore(line);
            }
      }
    >
      <span className="oneLineText">{line.words}</span>
      {line.button && (
        <button type="button" className="impactCut" onClick={() => runDeskLinePress(line, p, shell, positions)}>
          {line.button}
        </button>
      )}
    </Strip>
  );
}
/** The stop that was asked for and isn't there: it stays over everything else until it stands or somebody says to leave it so. */
function useBare() {
  const p = usePlug(),
    m = memory(p),
    bare = val(useFeed(m.bare)) ?? null,
    s = useFeed(p.positions);
  const pos = s.is === 'known' ? s.value.find((x) => x.market === bare?.market) : undefined;
  const solved = !!bare && s.is === 'known' && (!pos || coverage(pos).full || coverage(pos).all);
  useEffect(() => {
    if (solved) m.bare.set(null);
  }, [solved, m]);
  // The line at the foot of the desk says it already, for as long as this page stands.
  const said = useSent(p).bad.some(
    ({ line }) =>
      line.rank === NO_STOP && line.next && 'draft' in line.next && 'market' in line.next.draft && line.next.draft.market === bare?.market,
  );
  return bare && !solved && !said ? bare : null;
}
function NoStop({ market, stop }: Bare) {
  const p = usePlug(),
    m = memory(p),
    positions = val(useFeed(p.positions)),
    side = positions?.find((x) => x.market === market)?.side,
    guard = stopNoun(side),
    { review } = useShell();
  return (
    <Strip label={`${base(market)} has no ${guard}`}>
      <b className="warn">
        Your {base(market)} has no {guard}
      </b>
      <button onClick={() => review({ do: 'protect', market, stop, target: 'keep' })}>Set {price(stop)} again</button>
      <button className="muted" onClick={() => m.bare.set(null)}>
        Leave it so
      </button>
    </Strip>
  );
}
const Told = later<ComponentProps<typeof import('./Away').WhileAway>>(() => import('./Away').then((m) => m.WhileAway));
/** Most visits have no absence to tell of, so its words come only with one. Until they are here this line says what it says without them. */
function Gone(props: ComponentProps<typeof Told>) {
  const way = Told.useWay(true),
    { head, open, win = null, sold = null } = props;
  if (way.is) return createElement(way.is, props);
  if (way.failed)
    return (
      <Strip head={head} label="While you were away">
        <button onClick={way.again}>What happened while you were away didn’t load. Try again</button>
      </Strip>
    );
  return head ? null : <LastTrade open={open} win={win} sold={sold} />;
}
const Last = extra<ComponentProps<typeof import('./LastTrade').LastTrade>>(() => import('./LastTrade').then((it) => it.LastTrade));
/** Loaded ahead, so that it is here when a trade closes (`base/way-out.ts`). */
export const closedHere = Last.prefetch;
/** The moment a trade closes: what we said, and what it was. `since`: one that closes while its files are still on their way is news as well. */
export function LastTrade(props: Omit<ComponentProps<typeof Last>, 'since'>) {
  const [since] = useState(() => Date.now() - 2_000);
  return <Last {...props} since={since} />;
}
