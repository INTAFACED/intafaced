import { useMemo } from 'react';
import { type HomeConfig, type WorkItemSource } from '@intafaced/contracts/home-work-items';
import { WORK_ITEMS_RECORDS } from '@intafaced/contracts/home-work-items-procedures';
import { OPS_HOME_CONFIG } from '@intafaced/contracts/ops-public-procedures';
import { useSession } from '../../session';
import { authoredRefusal, isServiceNotConnected, type ApiClient, type ApiResult } from '../../../shared/api';
import { useResource, type Resource } from '../../../shared/resource';
import { sourceAnswer, workList, WORK_ITEMS_INVALID, WORK_SOURCES, type ConfigRead, type SourceRead, type WorkList } from './work-list';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

/**
 * No such procedure, or the gateway says the service is not connected here: the owner does not answer this read on this
 * deployment yet. A crash, restart or timeout is a failure the person can retry, never "not connected".
 */
const unwired = (failure: Failure) => failure.reason === 'not_mounted' || isServiceNotConnected(failure.code);

/** One read, keyed by person, so another person's answer is never shown. */
function useRead<T>(
  read: (api: ApiClient, signal: AbortSignal) => Promise<ApiResult<T>>,
  key: string,
): { resource: Resource<T>; reload: () => void } {
  const { api, userId } = useSession();
  return useResource(
    (signal) => (userId ? read(api, signal) : Promise.resolve(authoredRefusal('aborted', { key: 'beforeDispatch' }))),
    `work-${key}:${userId}`,
  );
}

function configRead(resource: Resource<HomeConfig>): ConfigRead {
  if (resource.status === 'loading') return { state: 'loading' };
  if (resource.status === 'ready') return { state: 'ready', config: resource.data };
  return unwired(resource.failure) ? { state: 'unwired' } : { state: 'failed', code: resource.failure.code };
}

function sourceRead(source: WorkItemSource, resource: Resource<unknown>): SourceRead {
  if (resource.status === 'loading') return { state: 'loading' };
  if (resource.status === 'ready') return sourceAnswer(source, resource.data);
  if (unwired(resource.failure)) return { state: 'unwired' };
  if (resource.failure.reason === 'invalid_response' && resource.failure.messageCopy?.key === 'unverifiedRead')
    return { state: 'failed', code: WORK_ITEMS_INVALID };
  const { code, status } = resource.failure;
  return { state: 'failed', ...(code === undefined ? {} : { code }), ...(status === undefined ? {} : { status }) };
}

/** One owner's work items, through its record. */
const useOwnerRead = (source: WorkItemSource) =>
  useRead((api, signal) => api.call(WORK_ITEMS_RECORDS[source], undefined, { signal }), source);

/** Home's work list: the owner values from svc-ops, then each owner's own items. */
export function useWorkList(): { list: WorkList; retry: () => void } {
  const config = useRead((api, signal) => api.call(OPS_HOME_CONFIG, undefined, { signal }), 'config');
  const identity = useOwnerRead('identity');
  const bank = useOwnerRead('bank');
  const pay = useOwnerRead('pay');
  const trade = useOwnerRead('trade');
  const reads = { identity, bank, pay, trade } satisfies Record<(typeof WORK_SOURCES)[number], unknown>;

  const list = useMemo(
    () =>
      workList(configRead(config.resource), {
        identity: sourceRead('identity', identity.resource),
        bank: sourceRead('bank', bank.resource),
        pay: sourceRead('pay', pay.resource),
        trade: sourceRead('trade', trade.resource),
      }),
    [config.resource, identity.resource, bank.resource, pay.resource, trade.resource],
  );
  const retry = () => {
    config.reload();
    for (const source of WORK_SOURCES) reads[source].reload();
  };
  return { list, retry };
}
