import { useId } from 'react';
import {
  Column,
  Icon,
  Key,
  Mono,
  Pane,
  PaneEmpty,
  PaneRow,
  PaneStack,
  Row,
  Rows,
  StateCard,
  ToolsPage,
  OnlyOn,
  useAppProduct,
  Workspace,
} from '@intafaced/ui/app';
import { AppScope } from '../shared/app-system';
import { notFoundCopy } from './not-found-copy';
import { APP_LINKS } from './app-links';
import { DESK_PATH } from './way-in';
import { openSearch } from '../shared/search-entry';
import { roomDescription, roomTitle, searchRooms } from './navigation';
import { listedRoom, RoomDirectory } from './products/desktop/room-directory';
import { directoryCopy } from './products/desktop/directory-copy';

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);
const CLOSEST = 8;

export default function NotFound({ path }: { path: string }) {
  const { t } = notFoundCopy.useCopy();
  const titleId = useId();
  if (useAppProduct() === 'desktop') return <DesktopNotFound path={path} />;
  return (
    <AppScope>
      <ToolsPage label={t('Not found')}>
        <Column span="centre">
          <section className="app-panel" aria-labelledby={titleId} data-testid="not-found">
            <StateCard
              icon="compass"
              titleId={titleId}
              title={t('Not found')}
              line={t('Nothing lives at this address.')}
              detail={<Mono>{path}</Mono>}
              keys={
                <Key variant="lime" href={APP_LINKS.home}>
                  <Icon name="home" small />
                  {t('Go home')}
                </Key>
              }
            />
            <WaysOn />
          </section>
        </Column>
      </ToolsPage>
    </AppScope>
  );
}

function WaysOn() {
  const { t } = notFoundCopy.useCopy();
  return (
    <Rows label={t('Ways on')}>
      <li>
        <Row
          size="one"
          lead={<Icon name="search" small />}
          name={t('Search for it')}
          onPress={() => openSearch()}
          trailing={
            <OnlyOn on="desktop">
              <span className="app-label app-t3">{isMac ? '⌘K' : 'Ctrl K'}</span>
            </OnlyOn>
          }
          chevron
        />
      </li>
      <li>
        <Row size="one" lead={<Icon name="agent" small />} name={t('Agents')} href="/agents" chevron />
      </li>
      <li>
        <Row size="one" lead={<Icon name="money" small />} name={t('Money')} href={APP_LINKS.money} chevron />
      </li>
      <li>
        <Row size="one" lead={<Icon name="desk" small />} name={t('Trade on the desk')} href={DESK_PATH} chevron />
      </li>
    </Rows>
  );
}

function closestRooms(path: string, locale: Parameters<typeof roomTitle>[1]) {
  const words = path
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2);
  const found = words.flatMap((word) => searchRooms(word, 'Personal', locale)).filter(listedRoom);
  return [...new Map(found.map((room) => [room.path, room])).values()].slice(0, CLOSEST);
}

function DesktopNotFound({ path }: { path: string }) {
  const { t } = notFoundCopy.useCopy();
  const words = directoryCopy.useCopy();
  const closest = closestRooms(path, words.requestedLocale);
  return (
    <AppScope>
      <Workspace>
        <PaneRow cols="minmax(0, 0.95fr) minmax(0, 2.05fr)" fill>
          <PaneStack>
            <Pane level={1} title={t('Not found')} testId="not-found">
              <div className="wy-state">
                <p>{t('Nothing lives at this address.')}</p>
                <Mono>{path}</Mono>
                <div className="wy-keys">
                  <Key variant="lime" href={APP_LINKS.home}>
                    <Icon name="home" small />
                    {t('Go home')}
                  </Key>
                  <Key variant="line" onClick={() => openSearch()}>
                    <Icon name="search" small />
                    {t('Search for it')}
                    <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
                  </Key>
                </div>
              </div>
            </Pane>
            <Pane title={words.t('Closest to this address')} count={closest.length} flush>
              {closest.length === 0 ? (
                <PaneEmpty>{words.t('No room has a name like this address.')}</PaneEmpty>
              ) : (
                <ul className="wy-closest">
                  {closest.map((room) => (
                    <li key={room.path}>
                      <a href={room.path}>{roomTitle(room, words.requestedLocale)}</a>
                      <span>{roomDescription(room, words.requestedLocale)}</span>
                      <Mono>{room.path}</Mono>
                    </li>
                  ))}
                </ul>
              )}
            </Pane>
            <Pane title={t('Ways on')} flush>
              <WaysOn />
            </Pane>
          </PaneStack>
          <RoomDirectory />
        </PaneRow>
      </Workspace>
    </AppScope>
  );
}
