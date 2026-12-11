import { useState } from 'react';
import { useTimeout } from '../../shared/outside';
import type { useResource } from '../../shared/resource';

type Resource<T> = ReturnType<typeof useResource<T>>;

/** The gateway's answer when the service did not reply: a crash, a restart or a service that is not running. */
export const NO_ANSWER_CODE = 'edge.upstream_unavailable';
/**
 * The retry window: the room asks again on its own, and a person may ask again too. After this many no-answer replies in a
 * row, a second attempt is no longer worth offering, so the room says the service is not running here and hides Try again.
 */
const NO_ANSWER_ATTEMPTS = 3;
const NO_ANSWER_RETRY_MS = 4000;

/** True once the retry window has run out of attempts. Any other answer starts the count again. */
export function useNoAnswerWindow<T>({ resource, reload }: Resource<T>): boolean {
  const noAnswer = resource.status === 'failed' && resource.failure.code === NO_ANSWER_CODE;
  const [count, setCount] = useState<{ seen: unknown; failures: number }>({ seen: null, failures: 0 });
  if (resource.status !== 'loading' && count.seen !== resource) setCount({ seen: resource, failures: noAnswer ? count.failures + 1 : 0 });
  const failures = count.failures;
  useTimeout(reload, noAnswer && failures > 0 && failures < NO_ANSWER_ATTEMPTS ? NO_ANSWER_RETRY_MS : null, failures);
  return failures >= NO_ANSWER_ATTEMPTS;
}
