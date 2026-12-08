import { useMemo } from 'react';
import { useSession } from '../../features/session/session';
import { useKept } from '../../shared/kept';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { readAlertQuota, type AlertQuota } from './notify-api';

export type QuotaState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; quota: AlertQuota };

/**
 * The signed-in person's alert quota. A failed read blocks nothing: the service still refuses a create past the cap. Read again
 * (`reload`), it keeps what is on screen while the new answer comes.
 */
export function useAlertQuota() {
  const { api, userId } = useSession();
  const { resource, reload } = useResource<AlertQuota>(
    userId ? (signal) => readAlertQuota(api, signal) : held,
    `notify-alert-quota:${keyOf(api, userId)}`,
  );
  const answer = useKept(resource.status === 'loading' ? null : resource);
  const state = useMemo<QuotaState>(
    () =>
      answer === null ? { status: 'loading' } : answer.status === 'ready' ? { status: 'ready', quota: answer.data } : { status: 'failed' },
    [answer],
  );
  return { state, reload };
}
