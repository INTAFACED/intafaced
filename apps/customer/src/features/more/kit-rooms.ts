/**
 * The More rooms drawn wholly on the desk's kit that `app/LegacyRoom.tsx` renders straight into the app's `main`, with
 * no older wrapper (`.legacy-room`) around them (#13988: the Blueprint crew). Every other More address keeps the wrapper
 * until its own room is moved onto the kit; a room moved there is added here. `path` is the old route path, with or
 * without its query.
 */
export function moreRoomOnKit(path: string): boolean {
  const pathname = (path.split(/[?#]/)[0] ?? '').replace(/\/+$/, '');
  return pathname === '/blueprint/crew';
}
