/**
 * A service that takes a new version is away for its own stop and start, a few seconds. What is asked of it meanwhile waits here and goes out once,
 * when it is back. Only what provably never reached it waits: after that nobody can say what it did, and the same words again might do it twice.
 */
import { sleep } from './sleep.js';

/** Away for longer than this, it isn't changing over but down, and whoever asks is told so at once. */
const AWAY_MS = 15_000;
const EVERY_MS = 100;

/** What Fastify itself says, before any code of the service, on a line that was open already when the service began to stop. */
const STOPPING = '{"error":"Service Unavailable","message":"Service Unavailable","statusCode":503}';

/** The service's door was shut: nothing of the request left this program. */
export const neverSent = (err: unknown): boolean =>
  err instanceof Error && err.cause instanceof Error && 'code' in err.cause && err.cause.code === 'ECONNREFUSED';
const turnedAway = async (answer: Response): Promise<boolean> =>
  answer.status === 503 &&
  (await answer
    .clone()
    .text()
    .catch(() => '')) === STOPPING;

export interface ShortAwayTimes {
  /** The longest that one question waits. Whoever asked has to be there still, with time left for the answer. */
  readonly heldMs: number;
  readonly awayMs?: number;
  /** Another clock and another way to wait, for a test. */
  readonly now?: () => number;
  readonly rest?: (ms: number) => Promise<void>;
}

export class ShortAway {
  /** Since when each service, by its address, hasn't taken anything. */
  private readonly away = new Map<string, number>();
  constructor(private readonly times: ShortAwayTimes) {}

  /** `isGone`: whoever asked has left. Then it isn't sent any more. */
  async ask(service: string, once: () => Promise<Response>, isGone: () => boolean = () => false): Promise<Response> {
    const { heldMs, awayMs = AWAY_MS, now = () => performance.now(), rest = sleep } = this.times;
    const began = now();
    for (;;) {
      let end: () => Response;
      try {
        const answer = await once();
        if (!(await turnedAway(answer))) {
          this.away.delete(service);
          return answer;
        }
        end = () => answer;
      } catch (err) {
        if (!neverSent(err)) throw err;
        end = () => {
          throw err;
        };
      }
      const at = now();
      const since = this.away.get(service) ?? at;
      this.away.set(service, since);
      if (isGone() || at - began >= heldMs || at - since >= awayMs) return end();
      await rest(EVERY_MS);
      if (isGone()) return end();
    }
  }
}
