import type { AccountStateSource } from './account-state.js';
import type { SupportStore } from './store.js';
import { SupportService } from './support-service.js';

export const TEST_COMMENT_CAP = 50;

export function withTestCommentCap(store?: SupportStore, accounts?: AccountStateSource): SupportService {
  return new SupportService(
    store,
    accounts,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    TEST_COMMENT_CAP,
  );
}
