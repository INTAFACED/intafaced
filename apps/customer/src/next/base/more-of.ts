/** The way to the rooms that came later, and to the page that has all of the app in one list. */
import { someRead } from './known';
import type { More } from '../plug/more.ts';
import type { Place } from './command/rows.ts';
import type { Visit } from './house.ts';

export const EVERYTHING_TITLE = 'Everything you can do';
const EVERYTHING_CALLED = ['everything', 'all features', 'features', 'what can i do', 'what can i do here', 'menu', 'rooms'];

/** What Search offers of them. A room whose service doesn't run isn't there, nor one that is closed. */
export function morePlaces(more: More, visit: (to: Visit) => void): Place[] {
  const now = more.rooms.read(),
    holds = more.holds.read(),
    open = 'value' in now ? now.value.filter((room) => !room.closed) : [];
  return [
    ...open.map(({ name, title, called, also, tells }) => ({
      id: `my-${name}`,
      title,
      called,
      whole: called,
      also,
      now: () => tells,
      kind: 'room' as const,
      go: () => visit({ room: 'more', part: name }),
    })),
    ...[...open.flatMap((room) => room.parts ?? []), ...someRead(holds)].map(({ id, title, called, tells, part }) => ({
      id: `my-${id}`,
      title,
      called,
      whole: called,
      now: () => tells,
      kind: 'room' as const,
      go: () => visit({ room: 'more', part }),
    })),
    {
      id: 'my',
      title: EVERYTHING_TITLE,
      called: EVERYTHING_CALLED,
      whole: EVERYTHING_CALLED,
      now: () => 'Every part of the app, and what it does for you.',
      kind: 'room',
      go: () => visit({ room: 'more' }),
    },
  ];
}
