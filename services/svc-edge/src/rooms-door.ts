import type { FastifyInstance } from 'fastify';
import type { ModuleId } from '@intafaced/config';
import { UPSTREAMS, resolveUpstreamBase } from './routes.js';

/**
 * Which rooms beside the app run now. A screen offers a room only while it stands in this list. `away` names the services set up here that don't answer or
 * are switched off: somebody's money can lie there, and a total without it has to say so.
 */
export const ROOMS_PATH = '/api/rooms' as const;

/** A room with a page of its own, `page`, for people. `asks` is where this door hears whether it runs, and leaves this machine never. */
interface PageRoom {
  readonly name: string;
  readonly page: string;
  readonly asks: string;
}

/** The stack gives the app origin once, then named local readiness probes. Older installations give explicit page and probe pairs. */
export function pageRooms(text: string | undefined): readonly PageRoom[] | null {
  const rooms: PageRoom[] = [];
  const parts = (text ?? '').split(',').map((part) => part.trim());
  const origin = parts[0];
  if (origin?.startsWith('https://')) {
    if (
      !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(origin) ||
      !URL.canParse(origin) ||
      new URL(origin).origin !== origin ||
      parts.length < 2
    )
      return null;
    const zone = origin.slice(origin.indexOf('.'));
    for (const part of parts.slice(1)) {
      const [, name, asks] = /^([a-z][a-z-]*)=(http:\/\/127\.0\.0\.1:[1-9]\d{0,4})$/.exec(part) ?? [];
      if (!name || !asks || !URL.canParse(asks) || rooms.some((room) => room.name === name)) return null;
      const page = `https://${name}${zone}`;
      if (!URL.canParse(page) || new URL(page).origin !== page) return null;
      rooms.push({ name, page, asks });
    }
    return rooms;
  }
  for (const one of parts) {
    if (one === '') continue;
    const [, name, page, asks] = /^([a-z][a-z-]*)=([^|]+)\|([^|]+)$/.exec(one) ?? [];
    if (!name || !page || !asks || rooms.some((room) => room.name === name)) return null;
    // Somebody is sent to `page`: over a safe line, and to a name alone.
    if (!URL.canParse(page) || new URL(page).protocol !== 'https:' || new URL(page).origin !== page) return null;
    if (!URL.canParse(asks) || new URL(asks).origin !== asks) return null;
    rooms.push({ name, page, asks });
  }
  return rooms;
}

/** A code such as `personal_pay.names_unavailable`. */
const OWN_CODE = /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/;

/**
 * Whether a room says no in words of its own: with a code of its own, at the top or as its `error`. A server's or a proxy's own page has none, a
 * code of this door isn't the room's, and `<name>.internal` is how a room says that something broke, not what happened before it did.
 */
export function refusesItself(text: string): boolean {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return false;
  }
  if (typeof body !== 'object' || body === null) return false;
  const code = 'code' in body ? body.code : 'error' in body ? body.error : undefined;
  return typeof code === 'string' && OWN_CODE.test(code) && !code.startsWith('edge.') && !code.endsWith('.internal');
}

const ANSWERS_WITHIN_MS = 1500;
/** However many look, a room is asked this often at most. */
const KEPT_MS = 10_000;

export interface RoomsDoorDeps {
  readonly pages: readonly PageRoom[];
  readonly envLookup: (name: string) => string | undefined;
  readonly appEnv: string;
  readonly isKilled: (module: ModuleId) => boolean;
}

export function registerRoomsDoor(app: FastifyInstance, { pages, envLookup, appEnv, isKilled }: RoomsDoorDeps): void {
  const runs = (base: string): Promise<boolean> =>
    fetch(`${base}/ready`, { signal: AbortSignal.timeout(ANSWERS_WITHIN_MS), redirect: 'error' }).then(
      async (response) => {
        await response.body?.cancel();
        return response.ok;
      },
      () => false,
    );
  const kept = new Map<string, { readonly at: number; readonly runs: Promise<boolean> }>();
  const running = (base: string): Promise<boolean> => {
    const last = kept.get(base);
    if (last && performance.now() - last.at < KEPT_MS) return last.runs;
    const now = { at: performance.now(), runs: runs(base) };
    kept.set(base, now);
    return now.runs;
  };

  app.get(ROOMS_PATH, async (_req, reply) => {
    const all: { name: string; page?: string; module?: ModuleId; asks: string }[] = [...pages];
    for (const upstream of UPSTREAMS) {
      // Bank-backed screens also ask whether their existing service stands.
      // Keep the bank's usual account and service routes and their guards.
      if (!upstream.room && !(upstream.prefix === '/api/bank' && envLookup('BANK_URL'))) continue;
      const at = resolveUpstreamBase(upstream, envLookup, appEnv);
      if ('base' in at) all.push({ name: upstream.prefix.slice('/api/'.length), module: upstream.module, asks: at.base });
    }
    const up = await Promise.all(all.map((room) => running(room.asks)));
    const isOpen = (room: (typeof all)[number], i: number) => up[i] && !(room.module && isKilled(room.module));
    const rooms = all.filter(isOpen).map(({ name, page }) => (page ? { name, page } : { name }));
    const away = all.filter((room, i) => !room.page && !isOpen(room, i)).map(({ name }) => name);
    return reply.header('cache-control', 'no-store').send({ rooms, away });
  });
}
