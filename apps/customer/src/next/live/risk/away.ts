/** Asks our service to keep how the trades stand now, and to tell them once when that changes (`walk-away.ts` in svc-trade). Comes with the first "You can go". */
import { WALK_AWAY_START } from '@intafaced/contracts/trade-walk-away-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Plug } from '../../plug';

export const watchAway = async (api: Pick<ApiClient, 'call'>, owner: string): ReturnType<NonNullable<Plug['watchAway']>> => {
  const answer = await api.call(WALK_AWAY_START, { owner });
  return answer.ok ? answer.data.state : null;
};
