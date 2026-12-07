/**
 * Every room the look gate opens, for the gate and for a reader that draws them as the gate does
 * (apps/customer/src/app/render-record). Node only: the list is read from the app's room table.
 */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { require as tsRequire } from 'tsx/cjs/api';

const ROOMS = fileURLToPath(new URL('../../../apps/customer/src/app/rooms/', import.meta.url));

/**
 * The room table `rooms` in apps/customer/src/app/navigation.ts, read row for row: navigation.ts only joins each area file's
 * `<area>Rooms` list (apps/customer/src/app/rooms/<area>.ts; held by rooms/rooms.test.ts). The area files are read
 * directly because the app's navigation.ts also pulls in the app's preferences, which need the built packages.
 */
function roomTable() {
  return readdirSync(ROOMS)
    .filter((f) => f.endsWith('.ts') && !f.includes('.test.') && f !== 'room.ts')
    .sort()
    .flatMap((f) => tsRequire(ROOMS + f, import.meta.url)[`${f.replace(/\.ts$/, '')}Rooms`] ?? []);
}

/** Rooms reached only by a parameter, opened on one sample value. */
const SAMPLES = ['/trade/spot/BTC-USDT', '/coin/BTC'];

/**
 * Every room in the app's room table with a fixed address (no `:param` or `*`), plus a sample of rooms reached only by
 * a parameter. The look gate opens this list, so it judges every room; a room built from a slug array
 * is a row like any other.
 */
export function sweepRoutes() {
  const fixed = roomTable()
    .map((room) => room.path)
    .filter((path) => !/[:*]/.test(path));
  return [...new Set([...fixed, ...SAMPLES])].sort();
}
