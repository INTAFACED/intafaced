import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { Pane, Stats, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { defaultDeskPair, doorLabel, markMenuSpotNavigation, roomTitle } from '../../../app/navigation';
import { usePreferences } from '../../../shared/preferences';
import { useSession } from '../../session';
import { InboxDigest, useAlerts, useUnreadCount } from '../../notifications';
import { moreCopy } from './copy';
import { moreDeskCopy } from './desk-copy';
import { allServices, sectionId, visibleSections, web3TileBlockers, type ServiceGroupId, type Tile } from './tiles';
import type { RoomState } from './room-state';

const DEFAULT_SPOT_HREF = `/trade/spot/${defaultDeskPair}`;
const DAY_MS = 86_400_000;

function stepTiles(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(target instanceof HTMLElement)) return;
  if (!target.matches('a[data-tile]') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
  const tiles = Array.from(currentTarget.querySelectorAll<HTMLElement>('a[data-tile]')).filter((tile) => tile.offsetParent !== null);
  const at = tiles.indexOf(target);
  const next = key === 'Home' ? 0 : key === 'End' ? tiles.length - 1 : at + (key === 'ArrowUp' ? -1 : 1);
  event.preventDefault();
  tiles[Math.max(0, Math.min(tiles.length - 1, next))]?.focus();
}

const matches = (words: string, query: string) => query === '' || words.toLocaleLowerCase().includes(query);

export function MoreDesk({ states }: { states: Record<string, RoomState> }) {
  const { t } = moreCopy.useCopy();
  const { t: d } = moreDeskCopy.useCopy();
  const { language } = usePreferences();
  const { userId } = useSession();
  const filterId = useId();
  const [typed, setTyped] = useState('');
  const query = typed.trim().toLocaleLowerCase();
  const unread = useUnreadCount();
  const sections = visibleSections();
  const services = allServices();
  const groupLabel = (id: ServiceGroupId) => (id === 'Account' || id === 'Web3' || id === 'Information' ? t(id) : doorLabel(id, language));
  const tileWords = (tile: Tile) => `${t(tile.title)} ${tile.line ? t(tile.line) : ''} ${tile.href}`;
  const shownTiles = sections.flatMap(({ tiles }) => tiles).filter((tile) => matches(tileWords(tile), query));
  const pages = services.reduce((sum, group) => sum + group.rooms.length, 0);
  const shownPages = services.flatMap(({ rooms }) => rooms).filter((room) => matches(`${roomTitle(room, language)} ${room.path}`, query));
  const waiting = Object.values(states).filter((state) => state.kind === 'parked' || state.state === 'not_answering').length;
  const attention: Record<string, string> = unread ? { notifications: d('Unread count', { count: unread }) } : {};
  return (
    <div data-system="app" className="app-shell app-scope ln-room">
      <Workspace
        testId="more-desk"
        label={t('More')}
        side={userId ? <ForYou states={states} unread={unread} /> : <Keys />}
        sideLabel={d('For you')}
      >
        <Pane
          level={1}
          title={t('More')}
          sub={d('Directory lead')}
          tools={
            <label className="ln-filter" htmlFor={filterId}>
              <span className="ln-sr">{d('Find a room')}</span>
              <input
                id={filterId}
                type="search"
                autoComplete="off"
                spellCheck={false}
                placeholder={d('Find a room')}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
            </label>
          }
        >
          <Stats
            label={d('Directory figures')}
            items={[
              {
                key: 'rooms',
                label: d('Rooms'),
                value: query
                  ? `${shownTiles.length} / ${sections.flatMap((s) => s.tiles).length}`
                  : sections.flatMap((s) => s.tiles).length,
              },
              { key: 'areas', label: d('Areas'), value: sections.length },
              { key: 'pages', label: d('Pages'), value: query ? `${shownPages.length} / ${pages}` : pages },
              { key: 'waiting', label: d('Rooms waiting'), value: waiting, sub: d('Rooms waiting sub') },
              ...(userId
                ? [{ key: 'unread', label: d('Unread'), value: unread ?? '—', sub: unread === null ? d('Unknown yet') : undefined }]
                : []),
            ]}
          />
        </Pane>
        <section className="ln-more-grid" aria-label={d('Rooms by area')} onKeyDown={stepTiles} data-query={query || undefined}>
          {sections.map(({ section, tiles }) => {
            const shown = tiles.filter((tile) => matches(tileWords(tile), query));
            return (
              <section
                key={section}
                className="ln-more-area"
                aria-labelledby={sectionId(section)}
                data-empty={shown.length === 0 || undefined}
              >
                <h2 data-testid="more-h2" className="ln-more-areahead" id={sectionId(section)}>
                  {t(section)}
                </h2>
                <ul>
                  {tiles.map((tile) => {
                    const { id, href, icon: Icon, title, line, web3 } = tile;
                    return (
                      <li key={id} hidden={!shown.includes(tile) || undefined}>
                        <a
                          data-testid="more-tile"
                          className="ln-more-tile"
                          href={href}
                          data-tile={id}
                          onClick={href === DEFAULT_SPOT_HREF ? () => markMenuSpotNavigation() : undefined}
                        >
                          <span data-testid="more-tile__icon" className="ln-more-icon" aria-hidden="true">
                            <Icon size={15} strokeWidth={1.75} />
                          </span>
                          <span className="ln-more-words">
                            <span data-testid="more-tile__title" className="ln-more-title">
                              {t(title)}
                            </span>
                            <span data-testid="more-tile__line" className="ln-more-line">
                              {web3
                                ? t('Blocked by', {
                                    blockers: web3TileBlockers(web3)
                                      .map((key) => t(key))
                                      .join(' · '),
                                  })
                                : line && t(line)}
                            </span>
                            {states[id] && <StateLine state={states[id]} />}
                          </span>
                          {attention[id] ? <span className="ln-more-count">{attention[id]}</span> : null}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {shownTiles.length === 0 && shownPages.length === 0 ? (
            <p className="ln-more-none" role="status">
              {d('Nothing matches', { query: typed.trim() })}
            </p>
          ) : null}
        </section>
        <section className="ln-more-index" aria-labelledby="more-all-services">
          <header className="ln-more-indexhead">
            <h2 data-testid="more-h2" className="ln-more-areahead" id="more-all-services">
              {t('All services')}
            </h2>
            <span className="ws-sub">{t('Every page in the app, by area')}</span>
          </header>
          <div className="ln-more-indexgroups">
            {services.map(({ id, rooms }) => (
              <section key={id} aria-labelledby={`more-index-${id}`}>
                <h3 id={`more-index-${id}`}>
                  {groupLabel(id)} <small>{rooms.length}</small>
                </h3>
                <ul>
                  {rooms.map((room) => (
                    <li key={room.path} hidden={!shownPages.includes(room) || undefined}>
                      <a href={room.path} data-service={room.path}>
                        {roomTitle(room, language)}
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </section>
      </Workspace>
    </div>
  );
}

function StateLine({ state }: { state: RoomState }) {
  const { t } = moreCopy.useCopy();
  return state.kind === 'live' ? (
    <span data-testid="more-tile__state" className="ln-more-state" data-state={state.state}>
      {t(`Room ${state.state}`)}
    </span>
  ) : (
    <span data-testid="more-tile__state" className="ln-more-state" data-state="parked" data-blocker={state.blocker}>
      {t(`Room parked ${state.blocker}`)}
    </span>
  );
}

function ForYou({ states, unread }: { states: Record<string, RoomState>; unread: number | null }) {
  const { t } = moreCopy.useCopy();
  const { t: d } = moreDeskCopy.useCopy();
  const alerts = useAlerts().state;
  const now = Date.now();
  const ready = alerts.status === 'ready' ? alerts.items : null;
  const active = ready?.filter((alert) => alert.status === 'active').length ?? null;
  const paused = ready?.filter((alert) => alert.status === 'stopped').length ?? null;
  const fired = ready?.filter((alert) => alert.firedAt !== null && now - Date.parse(alert.firedAt) < DAY_MS).length ?? null;
  const known = (value: number | null) => (value === null ? (alerts.status === 'failed' ? d('Not read') : '—') : value);
  const parked = useMemo(
    () => Object.entries(states).filter(([, state]) => state.kind === 'parked' || state.state === 'not_answering'),
    [states],
  );
  return (
    <>
      <Pane
        title={d('Needs you')}
        count={unread ?? undefined}
        tools={
          <a className="ln-link" href="/notifications">
            {d('Open inbox')}
          </a>
        }
        flush
      >
        <InboxDigest limit={5} />
      </Pane>
      <Pane
        title={d('Price alerts')}
        tools={
          <a className="ln-link" href="/notifications?view=alerts">
            {d('Manage alerts')}
          </a>
        }
      >
        <Stats
          label={d('Price alerts')}
          items={[
            { key: 'active', label: d('Active'), value: known(active) },
            { key: 'fired', label: d('Fired today'), value: known(fired) },
            { key: 'paused', label: d('Paused'), value: known(paused) },
          ]}
        />
      </Pane>
      <Pane title={d('Rooms waiting')} count={parked.length} flush>
        <ul className="ln-more-waiting">
          {parked.map(([id, state]) => (
            <li key={id}>
              <span>{t(tileTitle(id))}</span>
              <small>{state.kind === 'parked' ? t(`Room parked ${state.blocker}`) : t('Room not_answering')}</small>
            </li>
          ))}
        </ul>
      </Pane>
      <Keys />
    </>
  );
}

const TITLES = {
  predict: 'Predict tile',
  mining: 'Mining tile',
  blueprint: 'Blueprint tile',
  market: 'Market tile',
  launch: 'Launch tile',
  token: 'Token tile',
} as const;
const tileTitle = (id: string) => Object.entries(TITLES).find(([key]) => key === id)?.[1] ?? 'More';

function Keys() {
  const { t: d } = moreDeskCopy.useCopy();
  const keys = [
    ['⌘ K', d('Key search')],
    ['↑ ↓', d('Key move')],
    ['Home End', d('Key ends')],
    ['Enter', d('Key open')],
  ] as const;
  return (
    <Pane title={d('Keyboard')}>
      <dl className="ln-keys">
        {keys.map(([key, words]) => (
          <div key={key}>
            <dt>
              <kbd>{key}</kbd>
            </dt>
            <dd>{words}</dd>
          </div>
        ))}
      </dl>
    </Pane>
  );
}
