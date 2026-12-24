import { z } from 'zod';
import { copyFollowSchema, copyActionSchema } from '@intafaced/contracts/trade-tools';
import type { ApiClient } from '../../shared/api';
import { callAs } from '../../shared/api';
import {
  TRADE_COPY_LIST_MY_FOLLOWS,
  TRADE_COPY_PAUSE,
  TRADE_COPY_STOP,
  TRADE_COPY_DETACH,
  TRADE_COPY_RESUME,
} from '@intafaced/contracts/trade-copy-records';

export * from '@intafaced/contracts/trade-tools';

export function createToolApi(api: ApiClient) {
  return {
    copyFollows: (signal?: AbortSignal) => callAs(api, TRADE_COPY_LIST_MY_FOLLOWS, { limit: 100 }, z.array(copyFollowSchema), { signal }),
    copyAction: (action: 'pause' | 'stop' | 'detach' | 'resume', followId: string) =>
      action === 'pause'
        ? callAs(api, TRADE_COPY_PAUSE, { followId }, copyActionSchema)
        : action === 'stop'
          ? callAs(api, TRADE_COPY_STOP, { followId }, copyActionSchema)
          : action === 'detach'
            ? callAs(api, TRADE_COPY_DETACH, { followId }, copyActionSchema)
            : callAs(api, TRADE_COPY_RESUME, { followId }, copyActionSchema),
  };
}
