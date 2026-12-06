/**
 * The More rooms drawn wholly on the desk's kit that `app/LegacyRoom.tsx` draws in a plain `.desk-room`, not
 * the older wrapper (`.legacy-room`): the Blueprint crew. Every other More address keeps the wrapper
 * until its own room is moved onto the kit; a room moved there is added here. `path` is the old route path, with or
 * without its query.
 */
export function moreRoomOnKit(path: string): boolean {
  const pathname = (path.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  return pathname === '/blueprint/crew';
}
