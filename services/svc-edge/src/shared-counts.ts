import cluster, { type Worker } from 'node:cluster';
import type { FastifyRateLimitStore, FastifyRateLimitStoreCtor } from '@fastify/rate-limit';
import { Metrics } from '@intafaced/telemetry';
import { KeyBuckets, type KeyCounts } from './rate-bucket.js';

/**
 * What the public door counts once, however many processes it runs in (doors.ts): the calls of each address, the calls of each API key,
 * and the figures an operator watches. The process that starts the others keeps them, and each of the others asks it for every call. A
 * counter that doesn't answer refuses the call, as `hardening.ts` says of a shared budget.
 */
const ANSWER_MS = 1_000;
const MOST_ADDRESSES = 200_000;

/** The calls of one address since its window began, as the limiter's own store counts them (@fastify/rate-limit, LocalStore). */
export class AddressCounts {
  /** The window that began longest ago comes first. */
  private readonly windows = new Map<string, { calls: number; readonly since: number }>();

  count(address: string, windowMs: number, now: number): { current: number; ttl: number } {
    let one = this.windows.get(address);
    if (!one || one.since + windowMs <= now) {
      one = { calls: 0, since: now };
      this.windows.delete(address);
      this.windows.set(address, one);
    }
    one.calls += 1;
    for (const [other, { since }] of this.windows) {
      if (since + windowMs > now && this.windows.size <= MOST_ADDRESSES) break;
      this.windows.delete(other);
    }
    return { current: one.calls, ttl: one.since + windowMs - now };
  }
}

type Figures = ReturnType<Metrics['figures']>;
interface Given {
  readonly address: readonly [address: string, windowMs: number];
  readonly take: Parameters<KeyBuckets['take']>;
  readonly usage: Parameters<KeyBuckets['usage']>;
  readonly accountUsage: Parameters<KeyBuckets['accountUsage']>;
  readonly figures: readonly [];
}
interface Said {
  readonly address: ReturnType<AddressCounts['count']>;
  readonly take: ReturnType<KeyBuckets['take']>;
  readonly usage: ReturnType<KeyBuckets['usage']>;
  readonly accountUsage: ReturnType<KeyBuckets['accountUsage']>;
  readonly figures: Figures;
}
type Asked = keyof Given;
type Question = { [W in Asked]: { readonly id: number; readonly what: W; readonly given: Given[W] } }[Asked];
type Answer = { readonly id: number; readonly of: Asked; readonly said: Said[Asked] } | { readonly id: number; readonly error: string };

const saidTo = <W extends Asked>(what: W, answer: object): answer is { readonly said: Said[W] } => 'of' in answer && answer.of === what;

/** Questions on their way from here to another process, over the line that the two were started with. */
function questions(send: (question: Question) => void) {
  let last = 0;
  const open = new Map<number, (answer: Answer) => void>();
  return {
    ask: <W extends Asked>(what: W, make: (id: number) => Question) =>
      new Promise<Said[W]>((yes, no) => {
        const id = (last += 1);
        const timer = setTimeout(() => {
          open.delete(id);
          no(new Error(`the counter of the doors did not answer (${what})`));
        }, ANSWER_MS);
        open.set(id, (answer) => {
          clearTimeout(timer);
          if (saidTo(what, answer)) yes(answer.said);
          else no(new Error('error' in answer ? answer.error : `another answer than to ${what}`));
        });
        send(make(id));
      }),
    answered: (answer: Answer) => {
      open.get(answer.id)?.(answer);
      open.delete(answer.id);
    },
  };
}

/** The process that starts the others answers them. */
export function answerDoors(): void {
  const addresses = new AddressCounts();
  const keys = new KeyBuckets();
  const lines = new Map<number, ReturnType<typeof questions>>();
  const lineTo = (door: Worker) => {
    const line = lines.get(door.id) ?? questions((question) => void (door.isConnected() && door.send(question)));
    lines.set(door.id, line);
    return line;
  };
  cluster.on('exit', (door) => lines.delete(door.id));
  const everywhere = async (): Promise<Figures> => {
    const doors = Object.values(cluster.workers ?? {}).filter((door) => door !== undefined);
    const all = await Promise.allSettled(doors.map((door) => lineTo(door).ask('figures', (id) => ({ id, what: 'figures', given: [] }))));
    const total = new Metrics();
    for (const one of all) if (one.status === 'fulfilled') total.add(one.value);
    return total.figures();
  };
  const answer = (question: Question): Said[Asked] | Promise<Said[Asked]> => {
    switch (question.what) {
      case 'address':
        return addresses.count(...question.given, Date.now());
      case 'take':
        return keys.take(...question.given);
      case 'usage':
        return keys.usage(...question.given);
      case 'accountUsage':
        return keys.accountUsage(...question.given);
      case 'figures':
        return everywhere();
    }
  };
  cluster.on('message', (door: Worker, message: Question | Answer) => {
    if (!('what' in message)) return lineTo(door).answered(message);
    const { id, what } = message;
    const reply = (said: Answer) => void (door.isConnected() && door.send(said));
    void (async () => answer(message))().then(
      (said) => reply({ id, of: what, said }),
      (error: unknown) => reply({ id, error: String(error) }),
    );
  });
}

export interface SharedCounts {
  readonly keys: KeyCounts;
  /** The limiter's store (@fastify/rate-limit's `store`). */
  readonly Addresses: FastifyRateLimitStoreCtor;
  /** The figures of every door together. */
  readonly figures: () => Promise<Figures>;
}

/** One of several doors: what it counts, it asks for. Null in a process that is alone. `mine`: this door's own figures. */
export function sharedCounts(mine: () => Figures): SharedCounts | null {
  if (!cluster.isWorker) return null;
  const send = (message: Question | Answer) => void process.send?.(message);
  const { ask, answered } = questions(send);
  process.on('message', (message: Question | Answer) =>
    'what' in message ? send({ id: message.id, of: 'figures', said: mine() }) : answered(message),
  );
  class Addresses implements FastifyRateLimitStore {
    incr(address: string, done: Parameters<FastifyRateLimitStore['incr']>[1], windowMs: number): void {
      ask('address', (id) => ({ id, what: 'address', given: [address, windowMs] })).then(
        (said) => done(null, said),
        (error: Error) => done(error),
      );
    }
    child(): FastifyRateLimitStore {
      return this;
    }
  }
  return {
    keys: {
      take: (...given) => ask('take', (id) => ({ id, what: 'take', given })),
      usage: (...given) => ask('usage', (id) => ({ id, what: 'usage', given })),
      accountUsage: (...given) => ask('accountUsage', (id) => ({ id, what: 'accountUsage', given })),
    },
    Addresses,
    figures: () => ask('figures', (id) => ({ id, what: 'figures', given: [] })),
  };
}
