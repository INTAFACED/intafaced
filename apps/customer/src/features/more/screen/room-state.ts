type ParkedBlocker = 'after.launch';
export type RoomState = { kind: 'parked'; blocker: ParkedBlocker };

export const ROOM_STATES: Readonly<Record<string, RoomState>> = { mining: { kind: 'parked', blocker: 'after.launch' } };
