import { useCallback } from 'react';
import { useDeskView, useVenueActions } from '../../features/trade';
import type { Send } from '../review/host';

export function useVenueOrder(owner: string | null): Send {
  const { run } = useVenueActions(owner);
  const { events } = useDeskView();
  return useCallback(
    async ({ order, guard, acceptedRiskTier }) => {
      const answer = await run(order, { guard, acceptedRiskTier });
      events?.answered(answer);
      return answer;
    },
    [run, events],
  );
}
