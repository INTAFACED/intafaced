/**
 * Follow a trader, as our own service answers it (`/api/follow`). Asking begins a reading of public data and nothing else: no call here sends an
 * order. Whom somebody looks at is their private matter, so every answer belongs to one person and leaves with them.
 */
import { DRAWN_LIST, LOOK_CREATE, LOOK_FORGET, LOOK_READ, LOOKS_LIST, type Look } from '@intafaced/follow-contract';
import { DRAWN, DRAWN_FROM } from '@intafaced/follow-contract/drawn';
import { EXAMPLES } from '@intafaced/follow-contract/examples';
import type { z, ZodType } from 'zod';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { still } from '../../base/known';
import type { Live } from '../../plug';
import type { FollowExample, FollowLook, FollowNo, FollowPart } from '../../plug/follow';
import type { FollowCopies } from '../../plug/follow-copy';
import type { Reading } from '../services';
import { has, live, map, perKey, type Answer, type Get, type Store } from '../store';
import { createCopies, type CopiesDeps } from './copies';
import { DOOR, noOf, OTHER, readable } from './said';
import { askedOf, drawnOf, lookOf, rowOf } from './shape';

export interface FollowDeps {
  readonly api: () => Pick<ApiClient, 'call' | 'scopedRest'>;
  readonly userId: Store<string | null>;
  readonly read: <T>(
    key: string,
    load: (signal: AbortSignal) => Promise<ApiResult<T>>,
    everyMs: number,
    retryMs: number,
  ) => Store<Reading<T>>;
  readonly answered: <T>(one: Reading<{ value: T }>, why?: string) => Answer<T>;
  /** Reads these keys again, now. */
  readonly again: (...keys: string[]) => void;
  /** What following one with practice money needs besides. */
  readonly copying: Omit<CopiesDeps, 'api' | 'userId' | 'read' | 'again'>;
}

type Call = { readonly method: 'GET' | 'POST'; readonly path: string; readonly output: ZodType };
type Out<R extends Call> = R['output'] extends ZodType<infer T> ? T : never;

/** Something in the list may be on its way while they look at another one. */
const LIST_MS = 12_000;
/** It takes minutes, and somebody watches how far it is. */
const READING_MS = 1_500;
const RETRY_MS = 3_000;
/** They are read once a week. */
const DRAWN_MS = 10 * 60_000;
const MOST_OVER = 40;
const SIGN_IN = { missing: 'unread', why: DOOR } as const;
/** Who was drawn is known without asking anybody. What was read about them comes as soon as the service says it. */
const NAMES: Answer<z.infer<(typeof DRAWN_LIST)['output']>> = { value: { from: DRAWN_FROM, of: DRAWN.length, looks: [] }, at: 0 };
const NOT_SIGNED_IN: FollowNo = { ok: false, words: DOOR, door: true };

export function createFollow({ api, userId, read, answered, again, copying }: FollowDeps): FollowPart & { readonly copies: FollowCopies } {
  const once = <R extends Call>(record: R, how: { readonly id?: string; readonly body?: unknown; readonly signal?: AbortSignal } = {}) =>
    api().scopedRest('follow', record.path.replace(':id', encodeURIComponent(how.id ?? '')), record.output as ZodType<Out<R>>, {
      method: record.method,
      ...(how.body === undefined ? {} : { body: how.body }),
      ...(how.signal ? { signal: how.signal } : {}),
    }) as Promise<ApiResult<Out<R>>>;
  const keyOf = (user: string, what: string): string => `follow:${user}:${what}`;

  /** Looks that are over. They never change again, so they are asked for once. */
  const over = new Map<string, Look>();
  const came = (user: string, look: Look): void => {
    // An answer that comes after they went stays nowhere.
    if (look.state === 'reading' || userId.read() !== user) return;
    const key = `${user} ${look.id}`;
    over.delete(key);
    over.set(key, look);
    if (over.size > MOST_OVER) over.delete(over.keys().next().value!);
  };
  const list = perKey((user) =>
    read(keyOf(user, 'list'), async (signal) => readable(await once(LOOKS_LIST, { signal })), LIST_MS, RETRY_MS),
  );
  const drawn = perKey((user) =>
    read(keyOf(user, 'drawn'), async (signal) => readable(await once(DRAWN_LIST, { signal })), DRAWN_MS, RETRY_MS),
  );
  const running = perKey((key) => {
    const [user = '', id = ''] = key.split(' ');
    return read(
      keyOf(user, id),
      async (signal) => {
        const answer = await once(LOOK_READ, { id, signal });
        if (answer.ok && answer.data.state !== 'reading' && !over.has(key)) {
          came(user, answer.data);
          again(keyOf(user, 'list'));
        }
        return readable(answer);
      },
      READING_MS,
      RETRY_MS,
    );
  });
  const lookNow = (get: Get, id: string): Answer<Look> => {
    const user = get(userId);
    if (user === null) return SIGN_IN;
    const done = over.get(`${user} ${id}`);
    return done ? { value: done, at: Date.now() } : answered(get(running(`${user} ${id}`)));
  };
  const whose = (get: Get): string => get(userId) ?? '';
  const looksOf = () =>
    perKey((id) =>
      live(
        (get) => `${whose(get)} ${id}`,
        (get) => map(lookNow(get, id), lookOf),
      ),
    );
  let look = looksOf(),
    was = userId.read();
  // What is kept here goes with whoever it belongs to.
  userId.watch(() => {
    const now = userId.read();
    if (now === was) return;
    was = now;
    over.clear();
    look = looksOf();
  });
  const made = (look: Look) => still<FollowLook>({ is: 'known', value: lookOf(look), at: Date.parse(look.askedAt) });
  const examples: Readonly<Record<FollowExample, Live<FollowLook>>> = {
    holder: made(EXAMPLES.holder),
    scalper: made(EXAMPLES.scalper),
    machine: made(EXAMPLES.machine),
  };

  return {
    copies: createCopies({ ...copying, api, userId, read, again }),
    whose: live(whose, (get) => ({ value: whose(get), at: 0 })),
    looks: live(whose, (get) => {
      const user = get(userId);
      return user === null ? SIGN_IN : map(answered(get(list(user))), ({ looks }) => looks.map(rowOf));
    }),
    look: (id) => look(id),
    drawn: live(whose, (get) => {
      const user = get(userId),
        now = user === null ? SIGN_IN : answered(get(drawn(user)));
      return map(has(now) ? now : NAMES, drawnOf);
    }),
    example: (one) => examples[one],
    async ask(address, terms, anew) {
      const user = userId.read();
      if (user === null) return NOT_SIGNED_IN;
      const made = await once(LOOK_CREATE, { body: { address, terms: askedOf(terms), ...(anew ? { again: true } : {}) } });
      if (userId.read() !== user) return OTHER;
      if (!made.ok) return noOf(made);
      came(user, made.data);
      again(keyOf(user, 'list'));
      return { ok: true, value: made.data.id };
    },
    async forget(id) {
      const user = userId.read();
      if (user === null) return NOT_SIGNED_IN;
      const gone = await once(LOOK_FORGET, { id });
      if (userId.read() !== user) return OTHER;
      if (!gone.ok) return noOf(gone);
      // Every look at this trader went, so none of them may be shown from here.
      for (const key of over.keys()) if (key.startsWith(`${user} `)) over.delete(key);
      again(keyOf(user, 'list'));
      return { ok: true, value: gone.data.forgotten };
    },
  };
}
