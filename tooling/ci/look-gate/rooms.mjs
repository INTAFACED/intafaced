import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { require as tsRequire } from 'tsx/cjs/api';

const ROOMS = fileURLToPath(new URL('../../../apps/customer/src/app/rooms/', import.meta.url));

function roomTable() {
  return readdirSync(ROOMS)
    .filter((f) => f.endsWith('.ts') && !f.includes('.test.') && f !== 'room.ts')
    .sort()
    .flatMap((f) => tsRequire(ROOMS + f, import.meta.url)[`${f.replace(/\.ts$/, '')}Rooms`] ?? []);
}

const SAMPLES = ['/trade/spot/BTC-USDT', '/coin/BTC', '/support/tickets/7a2e4821-0000-4000-8000-000000000001'];

export function sweepRoutes() {
  const fixed = roomTable()
    .map((room) => room.path)
    .filter((path) => !/[:*]/.test(path));
  return [...new Set([...fixed, ...SAMPLES])].sort();
}
