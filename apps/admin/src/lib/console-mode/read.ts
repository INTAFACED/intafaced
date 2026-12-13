import 'server-only';
import { type FounderCallContext, founderRecordRead } from '@/lib/desk';
import { isStorageUnconfigured, readConsoleMode, type ConsoleModeView } from './model';
import { OPS_CONSOLE_MODE_GET } from '@intafaced/contracts/ops-console-mode-procedures';

export interface ConsoleModeRead {
  readonly asOf: string;
  readonly view: ConsoleModeView;
}

const CONSOLE_MODE_READ_TIMEOUT_MS = 2_000;

export async function loadConsoleMode(ctx: FounderCallContext): Promise<ConsoleModeRead> {
  const result = await founderRecordRead(ctx, OPS_CONSOLE_MODE_GET, undefined, readConsoleMode, {
    timeoutMs: CONSOLE_MODE_READ_TIMEOUT_MS,
  });
  const asOf = new Date().toISOString();
  if (result.kind === 'ok') return { asOf, view: { kind: 'read', mode: result.data } };
  if (result.kind === 'refused' && isStorageUnconfigured(result.refusal.code)) return { asOf, view: { kind: 'unconfigured' } };
  const code = result.kind === 'refused' || result.kind === 'forbidden' ? result.refusal.code : null;
  const message =
    result.kind === 'forbidden'
      ? 'svc-ops did not accept your founder session for this read (it needs admin:read).'
      : result.kind === 'unavailable'
        ? 'svc-ops did not answer.'
        : result.kind === 'invalid'
          ? 'svc-ops answered in a shape this console does not understand.'
          : result.kind === 'not_built'
            ? 'svc-ops has no console mode on this deployment.'
            : 'svc-ops refused this read.';
  return { asOf, view: { kind: 'unknown', message, code } };
}
