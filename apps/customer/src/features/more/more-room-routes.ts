import { matchPath } from '../../app/path-match';

export type MoreRoomId = 'predict' | 'market' | 'launch' | 'token' | 'mining' | 'blueprint';
type MoreRouteKind = 'part' | 'detail';
export interface MoreRoute {
  pattern: string;
  room: MoreRoomId;
  kind: MoreRouteKind;
  title:
    | 'positions'
    | 'predictSettings'
    | 'purchases'
    | 'newLaunch'
    | 'launchCheck'
    | 'launchRequirements'
    | 'myLaunches'
    | 'governance'
    | 'economy'
    | 'burn'
    | 'workers'
    | 'shares'
    | 'rewards'
    | 'status'
    | 'crew'
    | 'sharedCard'
    | 'market'
    | 'predict'
    | 'launchProject'
    | 'proposal'
    | 'worker';
}

export const MORE_ROUTES: readonly MoreRoute[] = [
  { pattern: '/predict/positions', room: 'predict', kind: 'part', title: 'positions' },
  { pattern: '/predict/settings', room: 'predict', kind: 'part', title: 'predictSettings' },
  { pattern: '/predict/:marketId', room: 'predict', kind: 'detail', title: 'predict' },
  { pattern: '/market/purchases', room: 'market', kind: 'part', title: 'purchases' },
  { pattern: '/market/:listingId', room: 'market', kind: 'detail', title: 'market' },
  { pattern: '/launch/new', room: 'launch', kind: 'part', title: 'newLaunch' },
  { pattern: '/launch/check', room: 'launch', kind: 'part', title: 'launchCheck' },
  { pattern: '/launch/requirements', room: 'launch', kind: 'part', title: 'launchRequirements' },
  { pattern: '/launch/mine', room: 'launch', kind: 'part', title: 'myLaunches' },
  { pattern: '/launch/:projectId', room: 'launch', kind: 'detail', title: 'launchProject' },
  { pattern: '/token/governance', room: 'token', kind: 'part', title: 'governance' },
  { pattern: '/token/economy', room: 'token', kind: 'part', title: 'economy' },
  { pattern: '/token/burn', room: 'token', kind: 'part', title: 'burn' },
  { pattern: '/token/governance/:proposalId', room: 'token', kind: 'detail', title: 'proposal' },
  { pattern: '/mining/workers', room: 'mining', kind: 'part', title: 'workers' },
  { pattern: '/mining/shares', room: 'mining', kind: 'part', title: 'shares' },
  { pattern: '/mining/rewards', room: 'mining', kind: 'part', title: 'rewards' },
  { pattern: '/mining/status', room: 'mining', kind: 'part', title: 'status' },
  { pattern: '/mining/workers/:workerId', room: 'mining', kind: 'detail', title: 'worker' },
  { pattern: '/blueprint/crew', room: 'blueprint', kind: 'part', title: 'crew' },
  { pattern: '/blueprint/shared/:cardId', room: 'blueprint', kind: 'part', title: 'sharedCard' },
];

export const RESERVED_SEGMENTS: Readonly<Record<MoreRoomId, readonly string[]>> = {
  predict: ['positions', 'settings'],
  market: ['mine', 'strategy', 'purchases'],
  launch: ['new', 'check', 'requirements', 'mine'],
  token: ['governance', 'economy', 'burn'],
  mining: ['workers', 'shares', 'rewards', 'status'],
  blueprint: ['shared', 'crew'],
};

const idShape = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type MoreRouteMatch =
  | { route: MoreRoute; id?: undefined; invalid?: undefined }
  | { route: MoreRoute; id: string; invalid?: undefined }
  | { route: MoreRoute; invalid: true; id?: undefined };

export function matchMoreRoute(path: string): MoreRouteMatch | undefined {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  for (const route of MORE_ROUTES) {
    const params = matchPath(route.pattern, clean);
    if (!params) continue;
    if (route.kind === 'part') return { route };
    const raw = Object.values(params)[0] ?? '';
    let id: string;
    try {
      id = decodeURIComponent(raw);
    } catch {
      return { route, invalid: true };
    }
    if (RESERVED_SEGMENTS[route.room].includes(id)) return undefined;
    return idShape.test(id) ? { route, id } : { route, invalid: true };
  }
  return undefined;
}
