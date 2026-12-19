import type { ChainToken } from '../chain/source.js';

export interface TokenBackfillDeps {
  readonly unread: (limit: number) => Promise<string[]>;
  readonly read: (addresses: string[]) => Promise<{ height: number; tokens: ChainToken[] }>;
  readonly write: (tokens: ChainToken[], height: number) => Promise<void>;
}

const TOKEN_BACKFILL_BATCH = 50;

async function backfillTokenMeta(deps: TokenBackfillDeps): Promise<number> {
  let total = 0;
  for (;;) {
    const addresses = await deps.unread(TOKEN_BACKFILL_BATCH);
    if (addresses.length === 0) return total;
    const { height, tokens } = await deps.read(addresses);
    await deps.write(tokens, height);
    total += tokens.length;
    if (addresses.length < TOKEN_BACKFILL_BATCH) return total;
  }
}

export function startTokenBackfill(
  deps: TokenBackfillDeps,
  log: { info: (data: object, msg: string) => void; warn: (data: object, msg: string) => void },
  intervalMs: number,
): { stop: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const again = () => {
    if (!stopped) timer = setTimeout(run, intervalMs);
  };
  const run = () => {
    void backfillTokenMeta(deps)
      .then(
        (read) => {
          if (read > 0) log.info({ read }, 'token metadata backfill finished');
        },
        (err: unknown) => log.warn({ err }, 'token metadata backfill stopped; trying again'),
      )
      .finally(again);
  };
  run();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}
