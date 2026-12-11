import { serviceHealthSchema } from '@intafaced/contracts/service-health';
import { isHiddenPath } from '../../../app/feature-registry';
import { useApi } from '../../session';
import { held, useResource } from '../../../shared/resource';

export type LiveState = 'checking' | 'open' | 'not_answering';
export type RoomState = { kind: 'live'; state: LiveState } | { kind: 'parked'; blocker: ParkedBlocker };

export type ParkedBlocker = 'owner.decision' | 'after.launch';

export const LIVE_ROOMS = { market: 'market', launch: 'token', token: 'token' } as const;

export const PARKED_ROOMS: Readonly<Record<'predict' | 'mining' | 'blueprint', ParkedBlocker>> = {
  predict: 'owner.decision',
  mining: 'after.launch',
  blueprint: 'after.launch',
};

export function liveRoomHealthModules(): ('market' | 'token')[] {
  const out: ('market' | 'token')[] = [];
  if (!isHiddenPath('/market')) out.push('market');
  if (!isHiddenPath('/token') || !isHiddenPath('/launch')) out.push('token');
  return out;
}

export function useRoomStates(): Record<string, RoomState> {
  const api = useApi();
  const market = useResource(
    (signal) => (!isHiddenPath('/market') ? api.plain('market', '/health', serviceHealthSchema, { signal }) : held()),
    !isHiddenPath('/market') ? 'more-room-market' : 'more-room-market:hidden',
  );
  const token = useResource(
    (signal) =>
      !isHiddenPath('/token') || !isHiddenPath('/launch') ? api.plain('token', '/health', serviceHealthSchema, { signal }) : held(),
    !isHiddenPath('/token') || !isHiddenPath('/launch') ? 'more-room-token' : 'more-room-token:hidden',
  );
  const live = { market: liveState(market.resource.status), token: liveState(token.resource.status) };
  return {
    ...Object.fromEntries(Object.entries(LIVE_ROOMS).map(([tile, module]) => [tile, { kind: 'live', state: live[module] }])),
    ...Object.fromEntries(Object.entries(PARKED_ROOMS).map(([tile, blocker]) => [tile, { kind: 'parked', blocker }])),
  };
}

const liveState = (status: 'loading' | 'ready' | 'failed'): LiveState =>
  status === 'loading' ? 'checking' : status === 'ready' ? 'open' : 'not_answering';
