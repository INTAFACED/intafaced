/**
 * What stands on a group's page: its markets, scans, a desk, its sessions and how its leader trades. A member looks, opens and copies; whoever leads it
 * changes each part where it stands. The laptop and the phone lay these pieces out in glass of their own.
 */
import { groupPageChangeSchema } from '@intafaced/contracts/trade-group-page';
import { createContext, useContext, useEffect, useRef, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { usd } from '../../../base/cents.ts';
import { short } from '../../../base/format.ts';
import { keptOnce, type Stored } from '../../../base/kept.ts';
import { dateWords, hour } from '../../../base/locale.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import { want } from '../../../base/wanted.ts';
import type { Known, MarketId, Plug } from '../../../plug.ts';
import type {
  GroupDesk,
  GroupPage,
  GroupPageChange,
  GroupPages,
  GroupPart,
  GroupResults,
  GroupSession,
  HowTheyTrade,
} from '../../../plug/rooms/group.ts';
import { cash, tone } from '../../columns/figure.ts';
import { day, Face, leftWords, long, marketsBy, Moved, NEVER, Price, useKnown, useMarket, usePlug } from '../../columns/kit.tsx';
import { useSimulated } from '../../columns/simulated.tsx';
import { known } from '../../columns/trail.ts';
import { kinds } from '../../desk/boxes/desks.ts';
import { marketsIn, pictureOf, roomHere, taken } from '../../desk/boxes/shared-desk.ts';
import { asksFor } from '../../desk/parts/scans.ts';
import { listed, ownScan, scanTaken, setOf } from './copies.ts';
import './page.css';

export interface BoxProps {
  /** Absent: what is in it has a head of its own. */
  readonly title?: string;
  readonly more?: ReactNode;
  /** The widest screen puts the trades of this one beside its sums. */
  readonly is?: 'results';
  readonly children: ReactNode;
}
/** What the screen around these pieces brings. */
export interface Around {
  readonly Box: ComponentType<BoxProps>;
  /** Opens a market: on their desk, or as the page of the coin where there is no room for a desk. */
  readonly market: (id: MarketId) => void;
  /** To their desk. Null on a phone. */
  readonly desk: (() => void) | null;
}
export const AroundIs = createContext<Around>(null as never);

let landing = 0;
/**
 * What was pressed goes away with its row, or rests while it is sent, and the focus goes with it. Once it is done the focus stands on the same button again, else
 * on the next one of its kind (`like`), the one before it, or what its box goes on with (`data-next`). Whoever went elsewhere meanwhile stays there.
 */
export function landAfter(pressed: HTMLElement, done: unknown, like = ''): void {
  const box = pressed.closest('.gp-box'),
    alike = (): HTMLElement[] => (like ? [...(box?.querySelectorAll<HTMLElement>(like) ?? [])] : []),
    at = alike().indexOf(pressed),
    mine = ++landing;
  // The page is drawn anew a moment after it is done, and until then a button still rests: so it is looked at over a few pictures.
  const look = (left: number): void => {
    // Another press since has the say.
    if (mine !== landing) return;
    const on = document.activeElement ?? document.body;
    if (box && (on === document.body || on.matches(':disabled'))) {
      const all = alike(),
        to = pressed.isConnected
          ? pressed
          : (all[at] ??
            all[at - 1] ??
            box.querySelector<HTMLElement>('[data-next]') ??
            [...box.querySelectorAll<HTMLElement>('.gp-off')].at(-1) ??
            box.querySelector<HTMLElement>('button'));
      // On a phone a field would bring the keyboard up over what was just done.
      if (!(to instanceof HTMLInputElement && matchMedia('(pointer: coarse)').matches)) to?.focus();
    }
    if (left) requestAnimationFrame(() => look(left - 1));
  };
  void Promise.resolve(done).then(() => requestAnimationFrame(() => look(8)));
}
/** For who listens: that a copy is done. It stands there before there is anything to say, or nobody would hear it. */
const Said = ({ children }: { children: string | null }): JSX.Element => (
  <span className="gp-heard" role="status">
    {children}
  </span>
);

// ---- reading and changing it
const REFRESH_MS = 60_000;
export interface PageNow {
  readonly pages: GroupPages | null;
  readonly page: Known<GroupPage | null>;
  readonly how: Known<HowTheyTrade>;
  again(): void;
}
export function usePage(part: GroupPart, code: string | null): PageNow {
  const [pages, set] = useState<GroupPages | null>(null),
    [failed, fail] = useState(false),
    [turn, again] = useState(0);
  useEffect(() => {
    if (!code) return;
    let gone = false;
    part.pages().then(
      (is) => gone || (set(is), fail(false)),
      () => gone || fail(true),
    );
    return () => {
      gone = true;
    };
  }, [part, code, turn]);
  useEffect(() => {
    if (!pages || !code) return;
    const look = (): void => {
      if (!document.hidden) pages.look(code);
    };
    look();
    const timer = setInterval(look, REFRESH_MS);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [pages, code]);
  const page = useLive<GroupPage | null>(pages && code ? pages.page(code) : NEVER),
    how = useLive<HowTheyTrade>(pages && code ? pages.results(code) : NEVER);
  return {
    pages,
    page: failed && !pages ? { is: 'unknown', why: 'This page didn’t load.' } : page,
    how,
    again: () => (pages && code ? pages.again(code) : again(turn + 1)),
  };
}
export interface Editing {
  /** The part that is being written now. */
  readonly busy: string | null;
  readonly no: { readonly at: string; readonly words: string } | null;
  /** True: it stands there. */
  change(at: string, change: GroupPageChange): Promise<boolean>;
}
export function useEditing(pages: GroupPages, page: GroupPage): Editing {
  const [busy, wait] = useState<string | null>(null),
    [no, refuse] = useState<Editing['no']>(null);
  return {
    busy,
    no,
    async change(at, change) {
      if (busy) return false;
      if (!groupPageChangeSchema.safeParse(change).success) {
        refuse({ at, words: 'This can’t be shared as it is. Nothing was changed.' });
        return false;
      }
      wait(at);
      refuse(null);
      try {
        const refused = await pages.change(page, change);
        if (refused) refuse({ at, words: refused.words });
        return !refused;
      } catch {
        refuse({ at, words: 'No answer yet. Look at what stands here before you press again.' });
        return false;
      } finally {
        wait(null);
      }
    },
  };
}
export const No = ({ of, at }: { of: Editing; at: string }): JSX.Element | null =>
  of.no?.at === at ? (
    <p className="rk-warn" role="alert">
      {of.no.words}
    </p>
  ) : null;
/** One of their own settings, the same one the desk reads. */
export function useOwn(plug: Plug, name: string, first: unknown): { readonly is: unknown; newest(): unknown; set(next: unknown): boolean } {
  const [one] = useState(() =>
      plug.kept ? (keptOnce(plug, name, () => plug.kept!<unknown>(name, first)) as Stored<unknown> & { look?(): void }) : null,
    ),
    now = useLive<unknown>(one ?? NEVER),
    read = (): unknown => {
      one?.look?.();
      const is = one?.read();
      return is && 'value' in is ? is.value : first;
    };
  return { is: 'value' in now ? now.value : first, newest: read, set: (next) => !!one && one.set(next) !== false };
}
/** So many lines that the widest screen stands them in two columns. */
export const isLong = (all: readonly unknown[]): true | undefined => all.length > 4 || undefined;
export const leaderIs = (page: Pick<GroupPage, 'ledBy'>): string => page.ledBy ?? 'the leader';
const capital = (words: string): string => words.slice(0, 1).toUpperCase() + words.slice(1);

// ---- the markets
function MarketRow({ id, off }: { id: MarketId; off?: (() => unknown) | undefined }): JSX.Element {
  const { market: open, desk } = useContext(AroundIs),
    m = useMarket(id),
    volume = useVolume(id),
    name = (
      <>
        <Face of={m?.base ?? id.replace(/^.*:/, '').split(/[-/]/)[0]!} />
        <b>{m?.base ?? id}</b>
        <small>{m ? [m.name, m.kind === 'spot' ? 'spot' : null].filter(Boolean).join(', ') : 'Not listed here now'}</small>
      </>
    );
  return (
    <li className="gp-market">
      {m ? (
        <button type="button" title={desk ? 'Open on your desk' : undefined} onClick={() => open(id)}>
          <span>{name}</span>
          <span className="gp-n">
            <bdi>
              <Price id={id} />
            </bdi>
          </span>
          <span className="gp-n">
            <bdi>
              <Moved id={id} />
            </bdi>
          </span>
          <span className="gp-n gp-dim">{volume}</span>
        </button>
      ) : (
        <div>
          <span>{name}</span>
        </div>
      )}
      {off ? <Off what={m?.base ?? id} press={off} /> : null}
    </li>
  );
}
function useVolume(id: MarketId): string {
  const volume = useKnown(usePlug().quotes)?.[id]?.volume24h;
  return volume ? `$${short(volume)}` : '–';
}
/** `press` answers once it is done. */
export const Off = ({ what, press }: { what: string; press: () => unknown }): JSX.Element => (
  <button
    type="button"
    className="gp-off"
    aria-label={`Remove ${what}`}
    title={`Remove ${what}`}
    onClick={(e) => landAfter(e.currentTarget, press(), '.gp-off')}
  >
    <svg viewBox="0 0 12 12" aria-hidden>
      <path d="M3 3l6 6M9 3l-6 6" />
    </svg>
  </button>
);
export function Markets({ page, off }: { page: GroupPage; off?: (id: MarketId) => unknown }): JSX.Element {
  return (
    <div className="gp-markets">
      <div className="gp-tops" aria-hidden>
        {[1, 2].map((one) => (
          <div key={one} className="gp-heads">
            <span>Market</span>
            <span>Price</span>
            <span>24h</span>
            <span>Volume</span>
          </div>
        ))}
      </div>
      <ul className={`gp-list${off ? ' edits' : ''}`} data-beside={isLong(page.markets)}>
        {page.markets.map((id) => (
          <MarketRow key={id} id={id} off={off && (() => off(id))} />
        ))}
      </ul>
    </div>
  );
}
/** All of them onto their own watchlist, at its end. */
export function Watch({ page }: { page: GroupPage }): JSX.Element | null {
  const plug = usePlug(),
    mine = useKnown(plug.watchlist),
    here = marketsBy(plug),
    more = mine && page.markets.filter((id) => here.has(id) && !mine.includes(id)),
    [pressed, press] = useState(false);
  if (!more || !page.markets.length) return null;
  return (
    <>
      {more.length ? (
        <button
          type="button"
          className="m-copy"
          onClick={(e) => {
            press(true);
            landAfter(e.currentTarget, plug.watchlist.set([...mine, ...more]));
          }}
        >
          Add to watchlist
        </button>
      ) : (
        <small className="gp-dim">On your watchlist</small>
      )}
      <Said>{pressed && !more.length ? 'These markets are on your watchlist' : null}</Said>
    </>
  );
}

// ---- the scans
export function Scans({ page, off }: { page: GroupPage; off?: (id: string) => unknown }): JSX.Element {
  const plug = usePlug(),
    { desk } = useContext(AroundIs),
    own = useOwn(plug, 'desk:scans', []),
    [no, refuse] = useState<{ at: string; words: string } | null>(null),
    [copied, say] = useState<string | null>(null);
  const copy = (one: GroupPage['scans'][number]): void => {
    const got = scanTaken(own.newest(), one);
    say(null);
    if ('no' in got) return refuse({ at: one.id, words: got.no });
    if (got.next !== null && !own.set(got.next))
      return refuse({ at: one.id, words: 'This browser didn’t keep it. Free some space and try again.' });
    refuse(null);
    say(`${one.name} is in your scans`);
  };
  return (
    <>
      <ul className="gp-list" data-beside={isLong(page.scans)}>
        {page.scans.map((one) => {
          const has = ownScan(own.is, one),
            broken = setOf(one).unsupported;
          return (
            <li key={one.id} className="gp-scan">
              <div>
                <b>{one.name}</b>
                <small>{broken ? 'This version of the app can’t open this scan.' : asksFor(setOf(one)).join(' · ')}</small>
                {no?.at === one.id ? (
                  <small className="rk-warn" role="alert">
                    {no.words}
                  </small>
                ) : null}
              </div>
              {off ? (
                <Off what={one.name} press={() => off(one.id)} />
              ) : broken ? null : !has ? (
                <button
                  type="button"
                  className="m-copy"
                  aria-label={`Copy ${one.name}`}
                  data-copy
                  onClick={(e) => landAfter(e.currentTarget, copy(one), '[data-copy]')}
                >
                  Copy
                </button>
              ) : desk ? (
                <button
                  type="button"
                  className="m-copy"
                  aria-label={`Open ${has.name}`}
                  onClick={() => {
                    want({ is: 'scan', id: has.id });
                    desk();
                  }}
                >
                  Open
                </button>
              ) : (
                <small className="gp-dim">In your scans</small>
              )}
            </li>
          );
        })}
      </ul>
      <Said>{copied}</Said>
    </>
  );
}

// ---- the desk
const coin = (id: string): string => id.replace(/^[a-z0-9]+:/, '').split(/[-/]/)[0]!;
/** A name too long for its narrow panel is written upwards, whole. Only where that has no room either does it break. */
function fit(picture: HTMLElement): void {
  for (const name of picture.querySelectorAll<HTMLElement>('i > span')) {
    const over = (): boolean => name.scrollWidth > name.clientWidth || name.scrollHeight > name.clientHeight;
    delete name.dataset['fit'];
    if (name.scrollWidth <= name.clientWidth) continue;
    name.dataset['fit'] = 'up';
    if (over()) name.dataset['fit'] = 'cut';
  }
}
export function Picture({ of }: { of: GroupDesk }): JSX.Element {
  const [room] = useState(roomHere),
    picture = useRef<HTMLDivElement>(null),
    markets = marketsIn(of);
  // After every drawing, since another desk or another language has other names. It also looks once by itself, before anything is painted.
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const o = new ResizeObserver(([e]) => fit(e!.target as HTMLElement));
    o.observe(picture.current!);
    return () => o.disconnect();
  });
  return (
    <>
      <div
        ref={picture}
        className="gp-desk"
        role="img"
        aria-label={`How the desk ${of.name} looks`}
        style={{ aspectRatio: `${room.w} / ${room.h}` }}
      >
        {pictureOf(of, room, kinds).map(({ key, x, y, w, h, name, more }) => (
          <i key={key} style={{ insetInlineStart: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${h}%` }}>
            <span>{h < 4 ? null : [name, more ? <b key="more"> +{more}</b> : null]}</span>
          </i>
        ))}
      </div>
      <p className="rk-note">
        {markets.length ? `Markets on it: ${[...new Set(markets.map(coin))].join(', ')}. ` : ''}
        {of.at.ultra && Object.keys(of.at).length > 1 ? 'Laid out for a laptop and a wide screen.' : ''}
      </p>
    </>
  );
}
export function CopyDesk({ of }: { of: GroupDesk }): JSX.Element {
  const plug = usePlug(),
    { desk } = useContext(AroundIs),
    own = useOwn(plug, 'desk:boxes', null),
    older = useOwn(plug, 'desk:my-layouts', null),
    [done, say] = useState<{ of: GroupDesk; id: string; name: string } | { no: string } | null>(null);
  const copy = (): void => {
    const got = taken(own.newest(), of, kinds, older.newest());
    if ('no' in got) return say(got);
    say(
      got.next !== null && !own.set(got.next)
        ? { no: 'This browser didn’t keep it. Free some space and try again.' }
        : { of, id: got.id, name: got.name },
    );
  };
  const has = done && 'id' in done && done.of === of ? done : null;
  return (
    <div className="gp-copy">
      {has && desk ? (
        <button
          type="button"
          className="press"
          onClick={() => {
            want({ is: 'desk', id: has.id });
            desk();
          }}
        >
          Open “{has.name}”
        </button>
      ) : has ? null : (
        <button type="button" className="press" onClick={(e) => landAfter(e.currentTarget, copy())}>
          Copy desk
        </button>
      )}
      <p className={done && 'no' in done ? 'rk-warn' : 'rk-note'} role="status" tabIndex={-1} data-next>
        {done && 'no' in done
          ? done.no
          : has
            ? `It is in your desks as “${has.name}”.${desk ? '' : ' It opens on a computer.'}`
            : 'It comes as one more desk. Yours stay as they are.'}
      </p>
    </div>
  );
}

// ---- sessions and lessons
const zone = (): string => {
  const off = -new Date().getTimezoneOffset(),
    left = Math.abs(off) % 60;
  return `UTC${off < 0 ? '−' : '+'}${Math.floor(Math.abs(off) / 60)}${left ? `:${String(left).padStart(2, '0')}` : ''}`;
};
export const whenIs = (at: number): string => `${dateWords(at, { weekday: 'short', day: 'numeric', month: 'short' })}, ${hour(at)}`;
const hostOf = (link: string): string => new URL(link).hostname.replace(/^www\./, '');
function Session({ one, now, off }: { one: GroupSession; now: number; off?: ((id: string) => unknown) | undefined }): JSX.Element {
  const at = one.at === null ? null : Date.parse(one.at);
  return (
    <li className="gp-session">
      <a href={one.link} target="_blank" rel="noopener noreferrer">
        <b>{one.title}</b>
        <small>
          {at === null ? null : <time dateTime={one.at!}>{whenIs(at)}</time>}
          {at === null || at + 7_200_000 <= now ? null : (
            <span className="gp-until">{at > now ? leftWords(at - now) : `started ${long(now - at)} ago`}</span>
          )}
          <span>{hostOf(one.link)} ↗</span>
        </small>
      </a>
      {off ? <Off what={one.title} press={() => off(one.id)} /> : null}
    </li>
  );
}
export function Sessions({ page, off }: { page: GroupPage; off?: (id: string) => unknown }): JSX.Element {
  const now = useNow(30_000),
    { next, lessons, past } = listed(page.sessions, now),
    part = (name: string, all: readonly GroupSession[]): JSX.Element | null =>
      all.length ? (
        <>
          <h3>{name}</h3>
          <ul className="gp-list">
            {all.map((one) => (
              <Session key={one.id} one={one} now={now} off={off} />
            ))}
          </ul>
        </>
      ) : null;
  return (
    <>
      {part(`Live, in your time (${zone()})`, next)}
      {part('Any time', lessons)}
      {part('Past', past)}
    </>
  );
}

// ---- how the leader trades
/** Where it stands alone it lies in a `bdi`: its sign stays before it, also where the page reads from the right. */
const signed = (of: string): string => usd(of, { plus: true, places: 2 });
const DAY = 86_400_000;
/** One bar for each day on which something closed, up or down from the same line and in the same measure. */
function Days({ of: { days, from, asOf } }: { of: GroupResults }): JSX.Element | null {
  const begin = Math.floor(Date.parse(from) / DAY),
    count = Math.max(1, Math.floor(Date.parse(asOf) / DAY) - begin + 1),
    most = Math.max(...days.map((one) => Math.abs(Number(one.net))), 0);
  if (!most) return null;
  return (
    <svg className="gp-days" viewBox={`0 0 ${count} 40`} preserveAspectRatio="none" aria-hidden>
      <path d={`M0 20H${count}`} vectorEffect="non-scaling-stroke" />
      {days.map((one) => {
        const net = Number(one.net),
          high = net === 0 ? 0 : Math.max(0.8, (Math.abs(net) / most) * 19);
        return (
          <rect
            key={one.day}
            className={net < 0 ? 'down' : 'up'}
            x={Math.floor(Date.parse(one.day) / DAY) - begin + 0.12}
            width={0.76}
            y={net < 0 ? 20 : 20 - high}
            height={high}
          />
        );
      })}
    </svg>
  );
}
const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** What isn't in the sum, so that nobody takes it for everything. */
export function leftOut({ unknown, rest }: GroupResults): string[] {
  const out: string[] = [];
  if (unknown) out.push(`${counted(unknown, 'closed trade')} can’t be worked out and ${unknown === 1 ? 'is' : 'are'} in no sum.`);
  if (rest.open)
    out.push(
      `${counted(rest.open, 'trade')} still open, not counted: ${rest.running === null ? 'result unknown' : `${signed(rest.running)} now`}.`,
    );
  if (rest.earlier) out.push(`${counted(rest.earlier, 'trade')} opened before this time, not counted.`);
  if (rest.open || rest.earlier)
    out.push(
      rest.taken === null
        ? 'What those cost or brought so far isn’t known.'
        : `Fees, funding and part closes on those so far: ${signed(rest.taken)}.`,
    );
  return out;
}
export function Results({ of }: { of: GroupResults }): JSX.Element {
  const { closed, won, lost, even, net, gains, losses, best, worst, trades } = of,
    span = `${day(Date.parse(of.from))} to ${day(Date.parse(of.asOf))}`,
    sure = closed - of.unknown,
    simulated = useSimulated(usePlug());
  return (
    <div className="gp-results">
      <p className="rk-note">
        {simulated ? `Every futures trade closed, ${span}, with simulated funds.` : `Every futures trade closed on ${of.venue}, ${span}.`}{' '}
        After fees and funding.
      </p>
      {closed ? (
        <>
          <p className="gi-sum">
            <b className={sure ? tone(net) : undefined}>{sure ? <bdi>{signed(net)}</bdi> : 'Unknown'}</b>
            <span>{counted(closed, 'closed trade')}</span>
          </p>
          <Days of={of} />
          <dl className="gp-facts">
            <div>
              <dt>Won</dt>
              <dd>{won}</dd>
              <dd className={tone(gains)}>
                <bdi>{signed(gains)}</bdi>
              </dd>
            </div>
            <div>
              <dt>Lost</dt>
              <dd>{lost}</dd>
              <dd className={tone(losses)}>
                <bdi>{signed(losses)}</bdi>
              </dd>
            </div>
            {even ? (
              <div>
                <dt>Even</dt>
                <dd>{even}</dd>
                <dd>{cash('0')}</dd>
              </div>
            ) : null}
            <div>
              <dt>Best trade</dt>
              <dd className={tone(best)}>{best === null ? '–' : <bdi>{signed(best)}</bdi>}</dd>
            </div>
            <div>
              <dt>Worst trade</dt>
              <dd className={tone(worst)}>{worst === null ? '–' : <bdi>{signed(worst)}</bdi>}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="gp-none">No trade was opened and closed in this time.</p>
      )}
      {leftOut(of).map((words) => (
        <p key={words} className="rk-note">
          {words}
        </p>
      ))}
      {trades.length ? (
        <div className="gp-each">
          <h3>{trades.length < closed ? `Last ${trades.length} of ${closed}` : 'Each trade'}</h3>
          <ul className="gp-list gp-trades">
            {trades.map((one) => (
              <li key={`${one.market}${one.openedAt}${one.closedAt}`}>
                <b>{coin(one.market)}</b>
                <small>
                  {capital(one.side)},{' '}
                  <time dateTime={one.closedAt}>{`${day(Date.parse(one.closedAt))}, ${hour(Date.parse(one.closedAt))}`}</time>
                </small>
                <span className={tone(one.net)}>{one.net === null ? 'Unknown' : <bdi>{signed(one.net)}</bdi>}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
/** What a member reads there, also where there is nothing to read. */
export function TheirResults({ page, how }: { page: GroupPage; how: Known<HowTheyTrade> }): JSX.Element {
  const now = known(how);
  if (!now) return <p className="gp-none">{how.is === 'unknown' ? how.why : 'Loading…'}</p>;
  if (!now.shown) return <p className="gp-none">{capital(leaderIs(page))} doesn’t show their results.</p>;
  return now.results ? <Results of={now.results} /> : <p className="gp-none">The results can’t be read right now.</p>;
}

// ---- a member's page
export const isBare = ({ markets, scans, sessions, desk }: GroupPage): boolean =>
  !markets.length && !scans.length && !sessions.length && !desk;
export function MemberMiddle({ page }: { page: GroupPage }): JSX.Element {
  const { Box } = useContext(AroundIs);
  if (isBare(page))
    return (
      <Box title="Markets, scans and sessions">
        <p className="gp-none">Nothing here yet. {capital(leaderIs(page))} hasn’t shared anything.</p>
      </Box>
    );
  return (
    <>
      {page.markets.length ? (
        <Box title="Markets" more={<Watch page={page} />}>
          <Markets page={page} />
        </Box>
      ) : null}
      {page.scans.length || page.desk ? (
        <div className="gp-side">
          {page.scans.length ? (
            <Box title="Scans">
              <Scans page={page} />
            </Box>
          ) : null}
          {page.desk ? (
            <Box title={`Desk: ${page.desk.name}`}>
              <Picture of={page.desk} />
              <CopyDesk of={page.desk} />
            </Box>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
