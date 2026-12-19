import { describe, expect, it } from 'vitest';
import { formatAmount } from '../money.js';
import type { MemoryLedger } from '../memory-ledger.js';
import { fakeLedgerDoor, type DoorCall, type DoorVerify } from './ledger-door.js';

export interface MoneyDoorScenario {
  readonly name: string;
  readonly secret: string;
  readonly verify: DoorVerify;
  setup(ledger: MemoryLedger): Promise<void>;
  run(fetchImpl: typeof fetch): Promise<unknown>;
  invariant?(ledger: MemoryLedger): void | Promise<void>;
  readonly timeoutMs?: number;
}

export interface SagaFailure {
  readonly replay: string;
  readonly message: string;
}

const POST_PATHS: readonly string[] = ['/trpc/post', '/trpc/postRecipe'];
const isPost = (input: string | URL | Request): boolean => POST_PATHS.includes(new URL(String(input)).pathname);

function shape(ledger: MemoryLedger): string[] {
  return ledger
    .journal()
    .map((tx) => {
      const entries = (tx.entries ?? [])
        .map((e) => `${e.assetId}:${e.direction}:${formatAmount(e.amount)}`)
        .sort()
        .join(',');
      return `${tx.idempotencyKey} ${entries}`;
    })
    .sort();
}

function loseAckOnPost(inner: typeof fetch, n: number): typeof fetch {
  let seen = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const res = await inner(input, init);
    if (isPost(input) && ++seen === n) throw new TypeError('fetch failed');
    return res;
  }) as typeof fetch;
}

function crashAfterPosts(inner: typeof fetch, n: number): typeof fetch {
  let booked = 0;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    if (booked >= n) throw new TypeError('process crashed');
    const res = await inner(input, init);
    if (isPost(input)) booked += 1;
    return res;
  }) as typeof fetch;
}

async function freshBook(scenario: MoneyDoorScenario, newLedger: () => MemoryLedger) {
  const ledger = newLedger();
  await scenario.setup(ledger);
  const calls: DoorCall[] = [];
  const healthy = fakeLedgerDoor(ledger, scenario.secret, scenario.verify, calls);
  return { ledger, calls, healthy };
}

export async function replayMoneyDoor(scenario: MoneyDoorScenario, newLedger: () => MemoryLedger): Promise<SagaFailure[]> {
  const failures: SagaFailure[] = [];
  const check = async (replay: string, ledger: MemoryLedger, expected: string[]) => {
    const got = shape(ledger);
    if (JSON.stringify(got) !== JSON.stringify(expected)) {
      failures.push({
        replay,
        message: `book differs from one clean run:\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(got)}`,
      });
    }
    try {
      await scenario.invariant?.(ledger);
    } catch (err) {
      failures.push({ replay, message: `invariant: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  const clean = await freshBook(scenario, newLedger);
  await scenario.run(clean.healthy);
  const expected = shape(clean.ledger);
  const posts = clean.calls.filter((c) => POST_PATHS.includes(c.path)).length;
  if (posts === 0) return [{ replay: 'clean run', message: 'the door posted nothing to the ledger, so there is nothing to replay' }];
  await check('clean run', clean.ledger, expected);

  const dup = await freshBook(scenario, newLedger);
  await scenario.run(dup.healthy);
  await scenario.run(dup.healthy);
  await check('duplicate request', dup.ledger, expected);

  for (let n = 1; n <= posts; n += 1) {
    const lost = await freshBook(scenario, newLedger);
    await scenario.run(loseAckOnPost(lost.healthy, n)).catch(() => undefined);
    await scenario.run(lost.healthy);
    await check(`lost ack on post ${n} of ${posts}, then retry`, lost.ledger, expected);
  }

  for (let n = 0; n < posts; n += 1) {
    const crashed = await freshBook(scenario, newLedger);
    await scenario.run(crashAfterPosts(crashed.healthy, n)).catch(() => undefined);
    await scenario.run(crashed.healthy);
    await check(`crash after ${n} of ${posts} posts, then a fresh run`, crashed.ledger, expected);
  }
  return failures;
}

export function describeMoneyDoor(scenario: MoneyDoorScenario, newLedger: () => MemoryLedger): void {
  describe(`money door survives lost replies and retries — ${scenario.name}`, () => {
    it(
      'ends every replay with the book of one clean run',
      async () => {
        const failures = await replayMoneyDoor(scenario, newLedger);
        expect(failures.map((f) => `${f.replay}: ${f.message}`)).toEqual([]);
      },
      scenario.timeoutMs,
    );
  });
}
