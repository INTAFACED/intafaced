export interface SharedRecordSeat<T> {
  readsForAll(): boolean;
  tellThisTab(version: number, value: T): void;
  tellOtherTabs(version: number): void;
  leave(): void;
}

interface Member {
  hear(version: number, value: unknown): void;
  lookAgain(): void;
}

interface Room {
  readonly members: Set<Member>;
  readonly otherTabs: BroadcastChannel | null;
}

const rooms = new Map<string, Room>();

function roomOf(key: string): Room {
  const held = rooms.get(key);
  if (held) return held;
  const otherTabs =
    typeof window === 'undefined' || typeof window.BroadcastChannel !== 'function'
      ? null
      : new window.BroadcastChannel(`account-record:${key}`);
  const room: Room = { members: new Set(), otherTabs };
  if (otherTabs) otherTabs.onmessage = () => firstOf(room)?.lookAgain();
  rooms.set(key, room);
  return room;
}

const firstOf = (room: Room): Member | undefined => room.members.values().next().value;

export function joinSharedRecord<T>(key: string, hear: (version: number, value: T) => void, lookAgain: () => void): SharedRecordSeat<T> {
  const room = roomOf(key);
  const member: Member = { hear: (version, value) => hear(version, value as T), lookAgain };
  room.members.add(member);
  return {
    readsForAll: () => firstOf(room) === member,
    tellThisTab: (version, value) => {
      for (const other of room.members) if (other !== member) other.hear(version, value);
    },
    tellOtherTabs: (version) => room.otherTabs?.postMessage(version),
    leave: () => {
      room.members.delete(member);
      if (room.members.size > 0) return;
      room.otherTabs?.close();
      rooms.delete(key);
    },
  };
}
