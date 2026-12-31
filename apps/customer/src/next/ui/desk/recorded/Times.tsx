/**
 * One desk, two times. The desk of now and the desk of the recorded hour stand on each other, in the same boxes at the same size. One of them is
 * drawn and hears the keys; the other one is hidden and at rest. Nothing of the recorded hour can reach an account: it has a plug of its own.
 */
import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { backToNow, recordedAt, recordedOffered, recordedSession, watchRecordedAt } from '../../../base/recorded';
import type { ProductProps } from '../../../base/house';
import type { Live, Plug } from '../../../plug';
import type { ReplayScenarioPublic } from '../../../plug/replay';
import { useFeed, val } from '../core';
import { calm } from './calm';
import type { Sweep } from './sweep';
import './times.css';

type Parts = typeof import('./Hour');
let came: Parts | null = null;
const bring = (): Promise<Parts> => import('./Hour').then((m) => (came = m));

const NOTHING: Live<ReplayScenarioPublic> = { read: () => UNREAD, watch: () => () => {} },
  UNREAD = { is: 'loading' } as const;
type Stands = 'now' | 'both' | 'then';
type Leave = ProductProps['leave'];
type Ahead = ProductProps['ahead'];
/** Within this time of its first picture the desk only settles. */
const JUST_CAME = 250;

export function Times({
  plug,
  leave,
  ahead: near,
  recorded,
  children,
}: {
  plug: Plug;
  leave: Leave;
  ahead: Ahead;
  /** The same desk, on another plug. */
  recorded: (plug: Plug, market: string) => ReactNode;
  children: ReactNode;
}) {
  const asked = useSyncExternalStore(watchRecordedAt, recordedAt, () => null),
    // Whoever isn't offered it, as everybody with an account, loads nothing of it until they ask.
    visitor = val(useFeed(plug.who))?.as === 'visitor',
    wants = (visitor && recordedOffered()) || asked !== null,
    source = wants ? recordedSession(plug.replay!, asked ?? undefined) : NOTHING,
    session = useFeed(source),
    scenario = val(session) ?? null,
    [parts, take] = useState<Parts | null>(() => came),
    open = asked !== null && scenario !== null && parts !== null;
  // Its files come while they read the invitation, so the press finds everything here.
  useEffect(() => {
    if (parts || !scenario) return;
    let gone = false;
    bring().then(
      (it) => void (gone || take(() => it)),
      () => undefined,
    );
    return () => void (gone = true);
  }, [parts, scenario]);
  const [stands, stand] = useState<Stands>(open ? 'then' : 'now'),
    // Another number is another visit: a desk that was left starts again from the first minute.
    [visit, again] = useState(0),
    [ahead, build] = useState(open);
  // The recorded desk is built at rest, once the desk of now has had its time.
  useEffect(() => {
    if (ahead || !scenario || !parts) return;
    const t = setTimeout(() => build(true), 700);
    return () => clearTimeout(t);
  }, [ahead, scenario, parts, visit]);
  const outer = useRef<HTMLDivElement>(null),
    inner = useRef<HTMLDivElement>(null),
    live = useRef<HTMLDivElement>(null),
    way = useRef<Sweep | null>(null),
    wanted = useRef(open);
  wanted.current = open;
  const settle = useCallback((there: boolean): void => {
    way.current = null;
    stand(there ? 'then' : 'now');
    if (!there) {
      again((n) => n + 1);
      build(false);
    }
  }, []);
  // Somebody who comes to the desk from another room finds the time they asked for, and no line runs over it.
  const since = useRef(0);
  useLayoutEffect(() => void (since.current = performance.now()), []);
  useLayoutEffect(() => {
    if (stands === 'both') return way.current?.to(open);
    if (open === (stands === 'then')) return;
    if (open) build(true);
    if (calm() || performance.now() - since.current < JUST_CAME) settle(open);
    else stand('both');
  }, [open, stands, settle]);
  // Both stand: the one that comes has to be drawn before the line moves, or it would uncover an empty desk.
  useLayoutEffect(() => {
    if (stands !== 'both') return;
    const from = wanted.current,
      over = outer.current,
      still = inner.current,
      comes = from ? over : live.current;
    if (!over || !still || !comes || !parts) return settle(from);
    if (from) over.style.transform = 'translateX(100%)';
    let gone = false,
      runs: Sweep | null = null;
    void parts.drawn(comes).then(() => {
      if (gone) return;
      way.current = runs = parts.sweep(over, still, from, settle);
      over.style.transform = '';
      runs.to(wanted.current);
    });
    return () => {
      gone = true;
      runs?.end();
      way.current = null;
      over.style.transform = '';
    };
  }, [stands, settle, parts]);
  // Every way out of the recorded hour leads through Home, so its files come while somebody makes up their mind.
  useEffect(() => {
    if (stands !== 'then') return;
    const soon = setTimeout(() => {
      near?.('home');
      void import('../../replay/asked').catch(() => undefined);
    }, 300);
    return () => clearTimeout(soon);
  }, [stands, near]);
  // Whoever came by the keyboard goes on from there, and a screen reader says where they are: at the choices, and back at the button that led to them.
  const was = useRef<Stands>(stands);
  useEffect(() => {
    if (stands === 'both') return;
    const moved = was.current !== stands;
    was.current = stands;
    if (!moved || (document.activeElement && document.activeElement !== document.body)) return;
    const at =
      stands === 'then'
        ? outer.current?.querySelector<HTMLElement>('.decide')
        : live.current?.querySelector<HTMLElement>('.takeOver button.primary, .guestOwn');
    at?.focus({ preventScroll: true });
  }, [stands]);
  // While the line runs nobody can press what they can't see yet, and Escape turns it round.
  useEffect(() => {
    if (stands === 'now') return;
    const key = (e: KeyboardEvent): void => {
      if (stands === 'both') {
        if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'Escape' && !e.repeat && wanted.current) backToNow();
      }
    };
    const escape = (e: KeyboardEvent): void => {
      if (stands !== 'then' || e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (outer.current?.querySelector('dialog[open], :popover-open, [role=menu], .later.over')) return;
      if (e.target instanceof HTMLElement && e.target.matches('input, textarea, select')) return e.target.blur();
      e.preventDefault();
      backToNow();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keydown', escape);
    };
  }, [stands]);
  const waits = asked !== null && !open;
  return (
    <>
      {scenario && parts && (ahead || open || stands !== 'now') && (
        <Activity key={`then:${visit}`} mode={stands === 'now' ? 'hidden' : 'visible'}>
          <div className="otherTime" ref={outer} inert={stands === 'both'}>
            <div className="otherTimeIn" ref={inner}>
              <parts.Hour plug={plug} scenario={scenario} leave={leave}>
                {recorded}
              </parts.Hour>
            </div>
          </div>
        </Activity>
      )}
      <Activity key="now" mode={stands === 'then' || waits ? 'hidden' : 'visible'}>
        <div className="thisTime" ref={live} inert={stands === 'both'}>
          {children}
        </div>
      </Activity>
      {waits && (
        <div className="timeWaits summit">
          <p role="status">
            {session.is === 'unknown' ? session.why || 'The recorded trade did not load.' : 'Opening the recorded trade…'}
          </p>
          <div>
            {session.is === 'unknown' && (
              <button type="button" className="primary" onClick={() => recordedSession(plug.replay!, asked).again()}>
                Try again
              </button>
            )}
            <button type="button" className="minor" onClick={backToNow}>
              Back to live
            </button>
          </div>
        </div>
      )}
    </>
  );
}
