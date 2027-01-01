// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { EVERYTHING_TITLE, morePlaces } from '../../base/more-of';
import type { Known, Live } from '../../plug';
import type { NextDoor } from '../../plug/next-door';
import { createRooms, roomOf, type RoomDeps, type RoomOf } from './index';

const partial = <T>(some: Partial<T>): T => some as T;
function told<T>(first: Known<T>): Live<T> & { set(next: Known<T>): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => void all.delete(tell)),
    set(next) {
      now = next;
      for (const tell of all) tell();
    },
  };
}
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const words = { called: [], also: '', tells: 'What it does.', sign: 'card', under: 'pay' } as const;
function roomsWith(
  list: readonly RoomOf[],
  { running = known<readonly NextDoor[]>([{ name: 'bank' }]), user = 'one' as string | null } = {},
) {
  const door = told(running);
  let who = user;
  const heard = new Set<() => void>(),
    userId = { read: () => who, watch: (tell: () => void) => (heard.add(tell), () => void heard.delete(tell)) },
    rooms = createRooms(partial<RoomDeps>({ running: door, userId }), list);
  return { rooms, door, signOut: () => ((who = null), heard.forEach((tell) => tell())) };
}

// Catches: a room offered while its service is off, one that needs two and has one, and an engine fetched for somebody who only opens Search.
it('offers a room only while every service it needs runs, and fetches no engine for that', () => {
  const engine = vi.fn(() => Promise.resolve({}));
  const { rooms, door } = roomsWith([
    { ...words, name: 'card', title: 'Card', needs: ['bank'], engine },
    { ...words, name: 'shop', title: 'Get paid', needs: ['bank', 'get-paid'], engine },
  ]);
  const names = () => {
    const now = rooms.rooms.read();
    return 'value' in now ? now.value.map(({ name }) => name) : now.is;
  };
  const off = rooms.rooms.watch(() => undefined);
  expect(names()).toEqual(['card']);
  door.set(known([{ name: 'bank' }, { name: 'get-paid' }]));
  expect(names()).toEqual(['card', 'shop']);
  door.set(known([]));
  expect(names()).toEqual([]);
  off();
  expect(engine).not.toHaveBeenCalled();
});

// Catches: a dead end in the list, a line that comes and goes away again, and a room whose own address stops opening because no list offers it.
it('marks a room that has nothing for this person, and leaves it in for its own address', () => {
  const empty = told<boolean>({ is: 'loading' }),
    { rooms } = roomsWith([
      { ...words, name: 'card', title: 'Card', needs: ['bank'], emptyFor: () => empty, engine: () => Promise.resolve({}) },
      { ...words, name: 'pay', title: 'Pay', needs: ['bank'], engine: () => Promise.resolve({}) },
    ]),
    off = rooms.rooms.watch(() => undefined),
    now = () => {
      const all = rooms.rooms.read();
      return 'value' in all ? all.value.map(({ name, closed }) => (closed ? `${name} closed` : name)) : all.is;
    },
    offered = () => morePlaces(rooms, () => undefined).map(({ title }) => title);
  expect(now()).toEqual(['card closed', 'pay']);
  empty.set(known(true));
  expect(now()).toEqual(['card closed', 'pay']);
  expect(offered()).toEqual(['Pay', EVERYTHING_TITLE]);
  empty.set(known(false));
  expect(now()).toEqual(['card', 'pay']);
  expect(offered()).toEqual(['Card', 'Pay', EVERYTHING_TITLE]);
  empty.set({ is: 'unknown', why: 'No answer.' });
  expect(now()).toEqual(['card', 'pay']);
  off();
});

// Catches: Home that waits for good on one room, what went on for the last person shown to the next, and a room asked on Home that says nothing there.
it('says where something goes on, in no more than a few seconds, and nothing of it after they leave', async () => {
  vi.useFakeTimers();
  try {
    const quiet = vi.fn(() => Promise.resolve({})),
      says = told<string | null>(known('$42.10 left today.'));
    const { rooms, signOut } = roomsWith([
      roomOf({
        ...words,
        name: 'card',
        title: 'Card',
        needs: ['bank'],
        engine: () => Promise.resolve({ left: says }),
        goes: ({ left }) => left,
      }),
      roomOf({
        ...words,
        name: 'slow',
        title: 'Slow',
        needs: ['bank'],
        engine: () => new Promise<{ now: Live<string> }>(() => undefined),
        goes: ({ now }) => now,
      }),
      { ...words, name: 'pay', title: 'Pay', needs: ['bank'], engine: quiet },
    ]);
    const heard = vi.fn(),
      off = rooms.goes.watch(heard),
      now = () => {
        const it = rooms.goes.read();
        return 'value' in it ? it.value.map(({ room, now }) => [room.name, now]) : it.is;
      };
    await vi.advanceTimersByTimeAsync(3_900);
    expect(now()).toBe('loading');
    await vi.advanceTimersByTimeAsync(200);
    expect(heard).toHaveBeenCalled();
    expect(now()).toEqual([['card', '$42.10 left today.']]);
    says.set(known(null));
    expect(now()).toEqual([]);
    expect(quiet).not.toHaveBeenCalled();
    says.set(known('$1.00 left today.'));
    signOut();
    expect(now()).toEqual([]);
    off();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: two engines of one room, one for Home and one for its page, that say different things. A file that didn't come is asked for again.
it('makes one engine for a room, and tries again after a failure', async () => {
  let fails = true;
  const engine = vi.fn(() => (fails ? Promise.reject(new Error('no line')) : Promise.resolve({})));
  const { rooms } = roomsWith([{ ...words, name: 'card', title: 'Card', needs: [], engine }]);
  await expect(rooms.part('card')).rejects.toThrow('no line');
  fails = false;
  const [one, two] = await Promise.all([rooms.part('card'), rooms.part('card')]);
  expect(one).toBe(two);
  expect(engine).toHaveBeenCalledTimes(2);
  await expect(rooms.part('nobody')).rejects.toThrow('nobody');
});

// Catches: a pass that only its own room finds, and one that stays in Search for whoever signs in next.
it('lets Search find single things of theirs, and none once they left', async () => {
  const one = { id: 'pass-1', title: 'Grocer One pass', called: ['Grocer One'], tells: '$1.53 left.', part: 'passes/1' },
    quiet = vi.fn(() => Promise.resolve({})),
    { rooms, signOut } = roomsWith([
      roomOf({
        ...words,
        name: 'passes',
        title: 'Shop passes',
        needs: ['bank'],
        engine: () => Promise.resolve({ held: told(known([one])) }),
        holds: ({ held }) => held,
      }),
      { ...words, name: 'pay', title: 'Pay', needs: ['bank'], engine: quiet },
    ]),
    off = rooms.holds!.watch(() => undefined),
    went = vi.fn(),
    found = () => morePlaces(rooms, went).find(({ title }) => title === one.title);
  await vi.waitFor(() => expect(found()).toMatchObject({ called: ['Grocer One'] }));
  found()!.go();
  expect(went).toHaveBeenCalledWith({ room: 'more', part: 'passes/1' });
  expect(quiet).not.toHaveBeenCalled();
  signOut();
  expect(found()).toBeUndefined();
  off();
});
