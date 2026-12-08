import { useMemo } from 'react';
import { useSession } from '../../features/session/session';
import type { ApiResult } from '../../shared/api';
import { useKept } from '../../shared/kept';
import { held, useResource } from '../../shared/resource';
import { keyOf } from '../../shared/resource-key';
import { settleFailure } from './alerts-model';
import { listAlertTriggers, type AlertTriggerPage } from './notify-api';

export type TriggersState = { status: 'loading' } | { status: 'off' } | { status: 'failed' } | { status: 'ready'; page: AlertTriggerPage };

const LIMIT = 50;
type Failure = Extract<ApiResult<unknown>, { ok: false }>;
/** The platform keeps no trigger log, which is not a failed read of one. */
export const isOff = (failure: Failure) => {
  const settled = settleFailure(failure);
  return settled.kind === 'refused' && (settled.refusal === 'logOff' || settled.refusal === 'notOn');
};

/**
 * The signed-in person's trigger history. A platform that has not set how long it is kept answers `off`, which is not an empty list.
 * Read again (`reload`), it keeps what is on screen while the new answer comes.
 */
export function useTriggers() {
  const { api, userId } = useSession();
  const { resource, reload } = useResource<AlertTriggerPage>(
    userId ? (signal) => listAlertTriggers(api, { limit: LIMIT }, signal) : held,
    `notify-alert-triggers:${keyOf(api, userId)}`,
  );
  const answer = useKept(resource.status === 'loading' ? null : resource);
  const state = useMemo<TriggersState>(
    () =>
      answer === null
        ? { status: 'loading' }
        : answer.status === 'ready'
          ? { status: 'ready', page: answer.data }
          : isOff(answer.failure)
            ? { status: 'off' }
            : { status: 'failed' },
    [answer],
  );
  return { state, reload };
}
