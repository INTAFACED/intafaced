import { useState } from 'react';
import { useTimeout } from '../../shared/outside';
import type { useResource } from '../../shared/resource';

type Resource<T> = ReturnType<typeof useResource<T>>;

export const NO_ANSWER_CODE = 'edge.upstream_unavailable';
const NO_ANSWER_ATTEMPTS = 3;
const NO_ANSWER_RETRY_MS = 4000;

export function useNoAnswerWindow<T>({ resource, reload }: Resource<T>): boolean {
  const noAnswer = resource.status === 'failed' && resource.failure.code === NO_ANSWER_CODE;
  const [count, setCount] = useState<{ seen: unknown; failures: number }>({ seen: null, failures: 0 });
  if (resource.status !== 'loading' && count.seen !== resource) setCount({ seen: resource, failures: noAnswer ? count.failures + 1 : 0 });
  const failures = count.failures;
  useTimeout(reload, noAnswer && failures > 0 && failures < NO_ANSWER_ATTEMPTS ? NO_ANSWER_RETRY_MS : null, failures);
  return failures >= NO_ANSWER_ATTEMPTS;
}
