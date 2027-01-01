import type { SupportStore } from './store.js';
import { SupportService } from './support-service.js';

export const TEST_COMMENT_CAP = 50;

export function withTestCommentCap(store?: SupportStore): SupportService {
  return new SupportService(store, undefined, undefined, undefined, [], undefined, undefined, undefined, TEST_COMMENT_CAP);
}
