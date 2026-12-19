import { BANK_SPACES_LIST } from '@intafaced/contracts/bank-spaces-list';
import { useSession } from '../../session';
import { usePolled } from '../../protocol';

const READ_EVERY_MS = 3_000;

export function useSpendingSpaces() {
  const { api, userId } = useSession();
  return usePolled((signal) => api.call(BANK_SPACES_LIST, { limit: 200 }, { signal }), `spending:${userId}`, READ_EVERY_MS);
}
