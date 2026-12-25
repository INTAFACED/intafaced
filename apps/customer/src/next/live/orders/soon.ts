import type { ApiResult } from '../../../shared/api';
import { readNoAnswer } from './words';

/** An answer takes a fifth of a second. After this long without one, the question is asked once more beside the first. */
const LATE_MS = 2_500;
/** After no answer at all, the same question once more. */
const AGAIN_MS = 400;

type Answer = ApiResult<unknown>;
/** The service gave no answer that says anything. A refusal says something, and asking again would only hear it again. */
const silent = (answer: Answer): boolean => readNoAnswer(answer) || (!answer.ok && answer.reason === 'invalid_response');

/**
 * Asks at most twice, and the first answer that says something counts. While a new version of a service starts, a question to the old one hangs until its
 * time is up, though the next one is answered at once. Only for reads: nothing may go through here that changes something.
 */
export function soon<T extends Answer>(ask: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let [open, again] = [1, false];
    const settle = (last: () => void) => {
      open -= 1;
      if (open === 0 && again) last();
    };
    const second = (inMs: number) => {
      if (again) return;
      again = true;
      open += 1;
      clearTimeout(late);
      setTimeout(go, inMs);
    };
    const go = () =>
      void ask().then(
        (answer) => {
          if (!silent(answer)) {
            clearTimeout(late);
            again = true;
            return resolve(answer);
          }
          second(AGAIN_MS);
          settle(() => resolve(answer));
        },
        (error: unknown) => {
          second(AGAIN_MS);
          settle(() => reject(error instanceof Error ? error : new Error('no answer')));
        },
      );
    const late = setTimeout(() => second(0), LATE_MS);
    go();
  });
}

/** The same reads, each asked like that. */
export const soonFrom = <T extends object>(from: T): T =>
  new Proxy(from, {
    get(target, name) {
      const ask = Reflect.get(target, name) as unknown;
      return typeof ask === 'function'
        ? (...asked: unknown[]) => soon(() => Promise.resolve(Reflect.apply(ask, target, asked) as Promise<Answer>))
        : ask;
    },
  });
