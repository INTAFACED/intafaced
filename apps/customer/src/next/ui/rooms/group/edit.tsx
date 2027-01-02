/** What a leader sees of their own group: the link that brings people in, how many are there, and every part of its page, changed where it stands. */
import { GROUP_MARKETS_MAX, GROUP_SCANS_MAX, GROUP_SESSIONS_MAX } from '@intafaced/contracts/trade-group-page';
import { useContext, useMemo, useState, type JSX } from 'react';
import { NEXT_JOIN } from '../../../../app/next-paths';
import { fits as meant, namesOf, typedOf, EXACT } from '../../../base/command/match.ts';
import { NOT_YET } from '../../../base/known.ts';
import { placesNextDoor } from '../../../base/next-door.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Known, MarketId } from '../../../plug.ts';
import type { GroupDesk, GroupPage, GroupPart, HowTheyTrade, LedGroup } from '../../../plug/rooms/group.ts';
import { Face, useKnown, usePlug } from '../../columns/kit.tsx';
import { pressedEnter } from '../../columns/meant.ts';
import { known } from '../../columns/trail.ts';
import { kinds, read, type SetUp } from '../../desk/boxes/desks.ts';
import { sharedOf } from '../../desk/boxes/shared-desk.ts';
import { asksFor, scansOf, STARTS, type Scan } from '../../desk/parts/scans.ts';
import { Copy } from '../get-paid/kit.tsx';
import { ownScan, scanGiven, sessionOf } from './copies.ts';
import { AroundIs, isLong, Markets, No, Picture, Results, Scans, Sessions, landAfter, useOwn, type Editing } from './page.tsx';

export interface Edits {
  readonly page: GroupPage;
  readonly edit: Editing;
}
/** Who leads, how many follow, and the link. */
export function Leads({ page }: { page: GroupPage }): JSX.Element {
  const plug = usePlug(),
    link = `${location.origin}${NEXT_JOIN}${page.code}`;
  // Read again when it changes, for `placesNextDoor`.
  useLive(plug.nextDoor ?? NOT_YET);
  const desk = placesNextDoor(plug.nextDoor).find((one) => one.id === 'next-door-desks' && !one.off);
  return (
    <>
      <header className="gi-asks">
        <p>You lead</p>
        <h2>{page.name}</h2>
        <p className="gi-lead">
          {page.members === null
            ? 'How many are in it can’t be read right now.'
            : `${page.members === 0 ? 'No members' : page.members === 1 ? '1 member' : `${page.members} members`}, counted each full hour.`}
        </p>
      </header>
      <div className="gp-link">
        <span className="gp-url">{link.replace(/^https?:\/\//, '')}</span>
        <Copy of={link} words="Copy link" />
      </div>
      <p className="rk-note">Whoever joins through it sees this page. You never see a member’s name, trades, balance or address.</p>
      {desk ? (
        <button type="button" className="gi-out" onClick={desk.go}>
          Earnings and terms on Partner desk
        </button>
      ) : null}
    </>
  );
}

const SHOWN = 6;
export function EditMarkets({ page, edit }: Edits): JSX.Element {
  const { Box } = useContext(AroundIs),
    plug = usePlug(),
    [typed, type] = useState(''),
    all = useKnown(plug.markets),
    quotes = useKnown(plug.quotes),
    names = useMemo(() => (all ?? []).filter((m) => m.open).map((m) => ({ m, names: namesOf([m.base, m.name]) })), [all]),
    full = page.markets.length >= GROUP_MARKETS_MAX,
    asked = typedOf(typed),
    found = names
      .flatMap(({ m, names: n }) => {
        const tier = meant(asked, n);
        return tier === null || page.markets.includes(m.id) ? [] : [{ m, tier, volume: Number(quotes?.[m.id]?.volume24h ?? 0) }];
      })
      .sort((a, b) => Number(b.tier === EXACT) - Number(a.tier === EXACT) || a.tier - b.tier || b.volume - a.volume)
      .slice(0, SHOWN);
  const add = (id: MarketId, from: HTMLElement): void =>
    landAfter(
      from,
      edit.change('markets', { markets: [...page.markets, id] }).then((stands) => {
        if (stands) type('');
      }),
    );
  return (
    <Box
      title="Markets"
      more={<small className="gp-dim">{page.markets.length ? `${page.markets.length} of ${GROUP_MARKETS_MAX}` : ''}</small>}
    >
      {page.markets.length ? (
        <Markets page={page} off={(id) => edit.change('markets', { markets: page.markets.filter((one) => one !== id) })} />
      ) : (
        <p className="gp-none">Pick what your group is watching. Members open each market on their own desk.</p>
      )}
      {full ? (
        <p className="rk-note">Remove one to add another.</p>
      ) : (
        <div className="gp-add">
          <label className="rk-field">
            <input
              value={typed}
              data-next
              placeholder="Add a market"
              aria-label="Add a market"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => type(e.target.value)}
              onKeyDown={(e) => {
                if (pressedEnter(e) && found[0]) add(found[0].m.id, e.currentTarget);
              }}
            />
          </label>
          {found.length ? (
            <div className="gp-found" role="group" aria-label="Markets to add">
              {found.map(({ m }) => (
                <button key={m.id} type="button" disabled={edit.busy !== null} onClick={(e) => add(m.id, e.currentTarget)}>
                  <Face of={m.base} />
                  <b>{m.base}</b>
                  <small>
                    {m.name}
                    {m.kind === 'spot' ? ', spot' : ''}
                  </small>
                </button>
              ))}
            </div>
          ) : asked.all && all ? (
            <p className="rk-note">No other market by this name.</p>
          ) : null}
        </div>
      )}
      <No of={edit} at="markets" />
    </Box>
  );
}

export function EditScans({ page, edit }: Edits): JSX.Element {
  const { Box } = useContext(AroundIs),
    own = useOwn(usePlug(), 'desk:scans', []),
    mine = scansOf(own.is).filter((one) => !one.set.unsupported),
    left = (all: readonly Scan[]): readonly Scan[] => all.filter((one) => !page.scans.some((shared) => ownScan([one], shared))),
    ready = STARTS.map((one): Scan => ({ id: one.name, name: one.name, set: one.set })),
    // Whoever saved none begins with the ones that lie ready in the scanner.
    more = left(mine.length ? mine : ready);
  return (
    <Box title="Scans">
      {page.scans.length ? (
        <Scans page={page} off={(id) => edit.change('scans', { scans: page.scans.filter((one) => one.id !== id) })} />
      ) : null}
      {page.scans.length >= GROUP_SCANS_MAX ? (
        <p className="rk-note">Remove one to add another.</p>
      ) : more.length ? (
        <>
          <h3>{mine.length ? 'Your scans' : 'Ready-made. Scans you save on your desk stand here too.'}</h3>
          <ul className="gp-list" data-beside={isLong(more)}>
            {more.map((one) => (
              <li key={one.id} className="gp-scan">
                <div>
                  <b>{one.name}</b>
                  <small>{asksFor(one.set).join(' · ')}</small>
                </div>
                <button
                  type="button"
                  className="m-copy"
                  aria-label={`Share ${one.name}`}
                  data-share
                  disabled={edit.busy !== null}
                  onClick={(e) =>
                    landAfter(e.currentTarget, edit.change('scans', { scans: [...page.scans, scanGiven(one)] }), '[data-share]')
                  }
                >
                  Share
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <No of={edit} at="scans" />
    </Box>
  );
}

export function EditDesk({ page, edit }: Edits): JSX.Element {
  const { Box } = useContext(AroundIs),
    plug = usePlug(),
    own = useOwn(plug, 'desk:boxes', null),
    older = useOwn(plug, 'desk:my-layouts', null),
    desks = useMemo(() => read(own.is, kinds, { layouts: older.is }).desks, [own.is, older.is]),
    [id, pick] = useState(''),
    one = desks.all.find((x) => x.id === id),
    shared = useMemo<GroupDesk | null>(() => (one ? sharedOf(desks, one, kinds) : null), [desks, one]),
    mine = desks.all.filter((x) => !x.made),
    ready = desks.all.filter((x) => x.made),
    options = (name: string, all: readonly SetUp[]): JSX.Element | null =>
      all.length ? (
        <optgroup label={name}>
          {all.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </optgroup>
      ) : null;
  const share = (from: HTMLElement): void => {
    if (shared)
      landAfter(
        from,
        edit.change('desk', { desk: shared }).then((stands) => {
          if (stands) pick('');
        }),
      );
  };
  return (
    <Box title={page.desk && !one ? `Desk: ${page.desk.name}` : 'Desk'}>
      {one ? null : page.desk ? (
        <Picture of={page.desk} />
      ) : (
        <p className="gp-none">Share one of your desks. Members look at it first and copy it beside their own.</p>
      )}
      <div className="gp-pick">
        <select value={id} aria-label="Your desks" data-next onChange={(e) => pick(e.target.value)}>
          <option value="">{page.desk ? 'Share another desk' : 'Choose a desk'}</option>
          {options('Your desks', mine)}
          {options('Ready-made', ready)}
        </select>
        {page.desk && !one ? (
          <button
            type="button"
            className="m-copy"
            aria-label={`Stop sharing ${page.desk.name}`}
            disabled={edit.busy !== null}
            onClick={(e) => landAfter(e.currentTarget, edit.change('desk', { desk: null }))}
          >
            Stop sharing
          </button>
        ) : null}
      </div>
      {one && shared ? (
        <>
          <Picture of={shared} />
          <p className="rk-note">
            The layout, the markets you picked and how the charts look. No order, position, size or line of your own.
          </p>
          <button type="button" className="press" disabled={edit.busy !== null} onClick={(e) => share(e.currentTarget)}>
            {edit.busy === 'desk' ? 'Sharing…' : `Share “${one.name}”`}
          </button>
        </>
      ) : one ? (
        <p className="rk-warn" role="alert">
          This desk is too large to share.
        </p>
      ) : null}
      <No of={edit} at="desk" />
    </Box>
  );
}

const EMPTY = { title: '', at: '', link: '' };
export function EditSessions({ page, edit }: Edits): JSX.Element {
  const { Box } = useContext(AroundIs),
    [typed, type] = useState<typeof EMPTY | null>(null),
    [no, refuse] = useState<string | null>(null),
    field = (name: keyof typeof EMPTY, label: string, kind = 'text'): JSX.Element => (
      <label className="rk-field">
        <span>{label}</span>
        <input
          type={kind}
          value={typed![name]}
          data-next={name === 'title' || undefined}
          autoComplete="off"
          onChange={(e) => type({ ...typed!, [name]: e.target.value })}
        />
      </label>
    );
  const add = (from: HTMLElement): void => {
    const one = sessionOf(typed!);
    if ('no' in one) return refuse(one.no);
    refuse(null);
    landAfter(
      from,
      edit.change('sessions', { sessions: [...page.sessions, one] }).then((stands) => {
        if (stands) type(null);
      }),
    );
  };
  return (
    <Box
      title="Live sessions and lessons"
      more={
        typed || page.sessions.length >= GROUP_SESSIONS_MAX ? null : (
          <button
            type="button"
            className="m-copy"
            aria-label="Add a session"
            data-next
            onClick={(e) => landAfter(e.currentTarget, type(EMPTY))}
          >
            Add
          </button>
        )
      }
    >
      {page.sessions.length ? (
        <Sessions page={page} off={(id) => edit.change('sessions', { sessions: page.sessions.filter((one) => one.id !== id) })} />
      ) : typed ? null : (
        <p className="gp-none">A title, a time and a link. Everybody reads the time in their own time zone.</p>
      )}
      {typed ? (
        <form
          className="gp-form"
          onSubmit={(e) => {
            e.preventDefault();
            add((document.activeElement as HTMLElement | null) ?? e.currentTarget);
          }}
        >
          {field('title', 'Title')}
          {field('at', 'Your time', 'datetime-local')}
          {field('link', 'Link')}
          <p className={no ? 'rk-warn' : 'rk-note'} role={no ? 'alert' : undefined}>
            {no ?? 'Leave the time empty for a lesson to open at any time.'}
          </p>
          <div className="gp-two">
            <button type="submit" className="press" disabled={edit.busy !== null}>
              {edit.busy === 'sessions' ? 'Adding…' : 'Add'}
            </button>
            <button type="button" className="gi-out" onClick={(e) => landAfter(e.currentTarget, (type(null), refuse(null)))}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      <No of={edit} at="sessions" />
    </Box>
  );
}

export function EditResults({ page, edit, how }: Edits & { how: Known<HowTheyTrade> }): JSX.Element {
  const { Box } = useContext(AroundIs),
    now = known(how);
  return (
    <Box
      title="Your results"
      is="results"
      more={
        <button
          type="button"
          className="m-copy"
          role="switch"
          aria-label={page.results ? 'Members see this: your results' : 'Show to members: your results'}
          aria-checked={page.results}
          disabled={edit.busy !== null}
          onClick={(e) => landAfter(e.currentTarget, edit.change('results', { results: !page.results }))}
        >
          {page.results ? 'Members see this' : 'Show to members'}
        </button>
      }
    >
      <p className="rk-note">
        {page.results
          ? 'Your members see exactly this, losses included. Press again to stop.'
          : 'Only you see this. Shown, it goes to your members whole, losses included. You can’t leave a trade out.'}
      </p>
      <No of={edit} at="results" />
      {now?.results ? (
        <Results of={now.results} />
      ) : (
        <p className="gp-none">{now ? 'Your results can’t be read right now.' : how.is === 'unknown' ? how.why : 'Loading…'}</p>
      )}
    </Box>
  );
}

/** A group of their own. Whoever has no account gets one first. */
export function Start({
  named = false,
  part,
  visitor,
  door,
  opens,
}: {
  /** What it stands under says already what it is. */
  named?: boolean;
  part: GroupPart;
  visitor: boolean;
  door: () => void;
  opens: (led: LedGroup) => void;
}): JSX.Element {
  const [name, call] = useState(''),
    [by, sign] = useState(''),
    [busy, wait] = useState(false),
    [no, refuse] = useState<string | null>(null);
  const start = async (): Promise<void> => {
    const asked = name.replace(/\s+/g, ' ').trim();
    if (visitor) return door();
    if (busy) return;
    if (!asked) return refuse('Give your group a name.');
    wait(true);
    refuse(null);
    try {
      const led = await (await part.pages()).start(asked, by.replace(/\s+/g, ' ').trim() || null);
      if ('refused' in led) refuse(led.words);
      else opens(led);
    } catch {
      refuse('No answer yet. Look again before you start another.');
    } finally {
      wait(false);
    }
  };
  return (
    <form
      className="gp-form"
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
    >
      {named ? null : <h3>Lead a group of your own</h3>}
      <p className="rk-note">Share your markets, scans, desk and sessions by one link. You earn a part of our fee when members trade.</p>
      {visitor ? null : (
        <>
          <label className="rk-field">
            <span>Group name</span>
            <input value={name} maxLength={60} autoComplete="off" onChange={(e) => call(e.target.value)} />
          </label>
          <label className="rk-field">
            <span>Your name there</span>
            <input value={by} maxLength={40} autoComplete="off" placeholder="Optional" onChange={(e) => sign(e.target.value)} />
          </label>
        </>
      )}
      <button type="submit" className="press" disabled={busy}>
        {visitor ? 'Create an account to start one' : busy ? 'Starting…' : 'Start group'}
      </button>
      {no ? (
        <p className="rk-warn" role="alert">
          {no}
        </p>
      ) : null}
    </form>
  );
}
