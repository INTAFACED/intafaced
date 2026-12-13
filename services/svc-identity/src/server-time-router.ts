import { router } from '@intafaced/contracts/trpc';
import { IDENTITY_SERVER_TIME } from '@intafaced/contracts/identity-server-time-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

export function createServerTimeRouter(now: () => Date = () => new Date()) {
  return router({
    serverTime: mountRecord(IDENTITY_SERVER_TIME, () => ({ now: now().toISOString() }), codedRefusal),
  });
}
