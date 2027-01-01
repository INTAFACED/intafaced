/** The one press that stops everything also ends every card that they shared: whoever holds one can go to the network without us. */
import { HELD_CARDS_LIST, SHARED_CARDS_END, heldCardsSchema } from '@intafaced/personal-pay-contract';
import type { ApiClient } from '../../../../shared/api';
import type { Known } from '../../../plug';
import type { StopsToo } from '../../you/every-stop';

interface Deps {
  api(): ApiClient;
  userId: { read(): string | null };
  /** Which services run here. Without the one that keeps these cards there are none. */
  runs: { read(): Known<readonly { readonly name: string }[]> };
}
const open = (state: string): boolean => state === 'making' || state === 'ready';

export function sharedCardsStop({ api, userId, runs }: Deps): StopsToo {
  /** How many of them are open, as far as somebody asked. */
  let seen: { readonly user: string; readonly n: number } | null = null;
  const isAway = (): boolean => {
    const now = runs.read();
    return now.is === 'known' && !now.value.some((one) => one.name === 'people-pay');
  };
  async function look(user: string): Promise<void> {
    const answer = await api().scopedRest('people-pay', HELD_CARDS_LIST.path, heldCardsSchema, { method: 'GET' });
    if (answer.ok && userId.read() === user)
      seen = { user, n: answer.data.cards.filter((one) => one.sharedWith !== null && open(one.state)).length };
  }
  return {
    unsure: 'We couldn’t confirm that the cards you shared are ended. After signing in, open Card and end them there.',
    says() {
      const user = userId.read();
      if (user === null || isAway()) return [];
      if (seen?.user !== user) void look(user).catch(() => undefined);
      else if (seen.n === 0) return [];
      return ['Every card that you shared with somebody ends, and can’t be used again.'];
    },
    async run() {
      if (isAway()) return null;
      // Their own word for it is kept since each card was made, so nobody is asked to sign.
      const answer = await api().scopedRest('people-pay', SHARED_CARDS_END.path, SHARED_CARDS_END.output, { method: 'POST' });
      if (!answer.ok) throw new Error('no answer');
      return answer.data.ended === 0 ? null : 'The cards you shared pay nothing more here. Their end is on its way to the network.';
    },
  };
}
