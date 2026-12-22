import { useId } from 'react';
import { Pane } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/directory.css';
import { doorLabel, findRoom, roomDescription, rooms, roomTitle, type Door, type Room } from '../../navigation';
import { isHiddenPath } from '../../feature-registry';
import { directoryCopy } from './directory-copy';

const DOORS = ['Home', 'Money', 'Trade', 'Pay', 'More'] as const satisfies readonly Door[];
const OPEN_TO_ALL = ['/help', '/status', '/fees', '/notice', '/developers', '/rulebook', '/security'];

export function listedRoom(room: Room): boolean {
  return (
    !room.hidden &&
    !room.alias &&
    !room.business &&
    !room.path.includes(':') &&
    room.area !== 'team' &&
    room.area !== 'public' &&
    !isHiddenPath(room.path)
  );
}

function unique(list: readonly Room[]): Room[] {
  const seen = new Set<string>();
  return list.filter((room) => !seen.has(room.path) && seen.add(room.path));
}

function directoryGroups(locale?: Parameters<typeof doorLabel>[1]): { key: string; label: string; rooms: Room[] }[] {
  const doors = DOORS.map((door) => ({
    key: door,
    label: doorLabel(door, locale),
    rooms: unique(rooms.filter((room) => room.door === door && listedRoom(room))),
  }));
  const open = unique(
    OPEN_TO_ALL.flatMap((path) => {
      const room = findRoom(path);
      return room && !isHiddenPath(path) ? [room] : [];
    }),
  );
  return [...doors, { key: 'open', label: '', rooms: open }].filter((group) => group.rooms.length > 0);
}

export function RoomDirectory() {
  const { t, requestedLocale } = directoryCopy.useCopy();
  const groups = directoryGroups(requestedLocale);
  const total = groups.reduce((sum, group) => sum + group.rooms.length, 0);
  return (
    <Pane title={t('Every room')} count={total} sub={t('Every room in this app')} fill flush testId="room-directory">
      <div className="wy-dir">
        {groups.map((group) => (
          <DirectoryGroup key={group.key} label={group.key === 'open' ? t('Open to everyone') : group.label} list={group.rooms} />
        ))}
      </div>
    </Pane>
  );
}

function DirectoryGroup({ label, list }: { label: string; list: readonly Room[] }) {
  const { requestedLocale } = directoryCopy.useCopy();
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading}>
        {label} <small>{list.length}</small>
      </h3>
      <ul>
        {list.map((room) => (
          <li key={room.path}>
            <a href={room.path}>{roomTitle(room, requestedLocale)}</a>
            <span>{roomDescription(room, requestedLocale)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
