import { router } from '@intafaced/contracts/trpc';
import { PROTOCOL_TEST_GIFT_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import { giftOut, type TestGiftStore } from './gift.js';

export function createTestGiftRouter(deps: { store: TestGiftStore }) {
  return router({
    status: mountProtocolRecord(PROTOCOL_TEST_GIFT_STATUS, async ({ ctx }) => ({
      gift: giftOut(await deps.store.find(ctx.principal.userId)),
    })),
  });
}
