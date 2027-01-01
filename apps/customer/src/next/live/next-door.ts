/** Which rooms beside the app run now, as the front door says it (`services/svc-edge/src/rooms-door.ts`). Read only while somebody looks. */
import type { ApiResult } from '../../shared/api';
import { isLineSilent } from '../../shared/silent-line';
import type { NextDoor } from '../plug/next-door';
import { answered, read } from './services';
import { derive, live, type Store } from './store';

const WHY = 'What else is open can’t be read right now.';
const EVERY_MS = 30_000;
/** The links stay closed until we hear back. One lost answer should not cost the full refresh interval. */
const RETRY_MS = 1_500;
/** The front door answers within two seconds. Whoever waits longer is told that it can't be read. */
const ANSWERS_WITHIN_MS = 5_000;

/** Whoever chooses one is sent to its page, so only a safe address is one. */
function roomIn(one: unknown): NextDoor | null {
  const { name, page } = (one ?? {}) as { name?: unknown; page?: unknown };
  if (typeof name !== 'string') return null;
  if (page === undefined) return { name };
  return typeof page === 'string' && URL.canParse(page) && new URL(page).protocol === 'https:' ? { name, page } : null;
}

type Dated = { value: readonly NextDoor[]; away: readonly string[]; asOf: string };
async function load(signal: AbortSignal): Promise<ApiResult<Dated>> {
  if (isLineSilent()) return { ok: false, reason: 'error', message: WHY };
  const late = AbortSignal.timeout(ANSWERS_WITHIN_MS);
  try {
    const answer = await fetch('/api/rooms', {
      signal: typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, late]) : late,
    });
    const { rooms, away } = (await answer.json()) as { rooms?: unknown; away?: unknown };
    if (answer.ok && Array.isArray(rooms)) {
      const value = rooms.map(roomIn).filter((one) => one !== null);
      const names = Array.isArray(away) ? away.filter((one) => typeof one === 'string') : [];
      return { ok: true, data: { value, away: names, asOf: new Date().toISOString() } };
    }
  } catch {
    // It is asked again.
  }
  return { ok: false, reason: 'error', message: WHY };
}

const list = () => read<Dated>('next-next-door', load, EVERY_MS, undefined, RETRY_MS);
export const nextDoor = live<readonly NextDoor[]>(
  () => 'everybody',
  (get) => answered(get(list()), WHY),
);
/**
 * The rooms that belong here and don't answer. After a look that got lost these are all that belonged here before it, because nobody can say which of them
 * answer now. Null: the list couldn't be read yet, so nobody can say what belongs here.
 */
export const awayNextDoor: Store<readonly string[] | null> = derive((get) => {
  const { data, failure } = get(list());
  if (!data) return null;
  return failure ? [...data.value.map(({ name }) => name), ...data.away] : data.away;
});
