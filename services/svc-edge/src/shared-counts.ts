import cluster, { type Worker } from 'node:cluster';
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
interface Counting {
  address(address: string, windowMs: number): ReturnType<AddressCounts['count']>;
  take(...given: Parameters<KeyBuckets['take']>): ReturnType<KeyBuckets['take']>;
  usage(...given: Parameters<KeyBuckets['usage']>): ReturnType<KeyBuckets['usage']>;
  accountUsage(...given: Parameters<KeyBuckets['accountUsage']>): ReturnType<KeyBuckets['accountUsage']>;
}
type Asked = keyof Counting | 'figures';
type Question = { readonly id: number; readonly what: Asked; readonly given: readonly unknown[] };
type Answer = { readonly id: number; readonly said?: unknown; readonly error?: string };

/** The process that starts the others answers them. */
export function answerDoors(): void {
  const addresses = new AddressCounts();
  const keys = new KeyBuckets();
  const counting: Counting = {
    address: (address, windowMs) => addresses.count(address, windowMs, Date.now()),
    take: (...given) => keys.take(...given),
    usage: (...given) => keys.usage(...given),
    accountUsage: (...given) => keys.accountUsage(...given),
  };
  const asking = questions();
  const everywhere = async (): Promise<Figures> => {
    const all = await Promise.allSettled(
      Object.values(cluster.workers ?? {}).flatMap((door) => (door?.isConnected() ? [asking.ask((m) => door.send(m), 'figures')] : [])),
    );
    const total = new Metrics();
    for (const one of all) if (one.status === 'fulfilled') total.add(one.value as Figures);
    return total.figures();
  };
  cluster.on('message', (door: Worker, message: Question | Answer) => {
    if (!('what' in message)) return asking.answered(message);
    const { id, what, given } = message;
    const reply = (answer: Omit<Answer, 'id'>) => void (door.isConnected() && door.send({ id, ...answer }));
    void (async () => (what === 'figures' ? everywhere() : (counting[what] as (...all: readonly unknown[]) => unknown)(...given)))().then(
      (said) => reply({ said }),
      (error: unknown) => reply({ error: String(error) }),
    );
  });
}

function questions() {
  let last = 0;
  const open = new Map<number, (answer: Answer) => void>();
  return {
    ask: (send: (question: Question) => void, what: Asked, ...given: readonly unknown[]) =>
      new Promise<unknown>((yes, no) => {
        const id = (last += 1);
        const timer = setTimeout(() => (open.delete(id), no(new Error(`the door's counter did not answer (${what})`))), ANSWER_MS);
        open.set(id, ({ said, error }) => (clearTimeout(timer), error === undefined ? yes(said) : no(new Error(error))));
        send({ id, what, given });
      }),
    answered: (answer: Answer) => {
      open.get(answer.id)?.(answer);
      open.delete(answer.id);
    },
  };
}

export interface SharedCounts {
  readonly keys: KeyCounts;
  /** The limiter's store (@fastify/rate-limit's `store`). */
  readonly Addresses: new () => {
    incr(address: string, done: (error: Error | null, said?: { current: number; ttl: number }) => void, windowMs: number): void;
    child(): unknown;
  };
  /** The figures of every door together. */
  readonly figures: () => Promise<Figures>;
}

/** One of several doors: what it counts, it asks for. Null in a process that is alone. `mine`: this door's own figures. */
export function sharedCounts(mine: () => Figures): SharedCounts | null {
  if (!cluster.isWorker) return null;
  const asking = questions();
  const send = (message: Question | Answer) => void process.send?.(message);
  process.on('message', (message: Question | Answer) =>
    'what' in message ? send({ id: message.id, said: mine() }) : asking.answered(message),
  );
  const ask = <W extends keyof Counting>(what: W, ...given: Parameters<Counting[W]>) =>
    asking.ask(send, what, ...given) as Promise<ReturnType<Counting[W]>>;
  return {
    keys: {
      take: (...given) => ask('take', ...given),
      usage: (...given) => ask('usage', ...given),
      accountUsage: (...given) => ask('accountUsage', ...given),
    },
    Addresses: class {
      incr(address: string, done: (error: Error | null, said?: { current: number; ttl: number }) => void, windowMs: number): void {
        ask('address', address, windowMs).then(
          (said) => done(null, said),
          (error: Error) => done(error),
        );
      }
      child(): unknown {
        return this;
      }
    },
    figures: () => asking.ask(send, 'figures') as Promise<Figures>,
  };
}
