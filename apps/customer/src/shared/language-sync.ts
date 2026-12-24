import { z } from 'zod';
import type { ApiClient, ApiResult } from './api';
import { canonicalUiLocale, type UiLocale } from './locale';
import type { ViewSyncStatus } from './view-sync';
import { callAs } from './api';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import { ACCOUNT_DISPLAY_NAMESPACE, displaySchema } from '@intafaced/contracts/customer-shared-language-sync';
const storedSchema = displaySchema.extend({ outcome: z.literal('stored') });
type Stored = z.infer<typeof displaySchema>['value'];

function accountDisplayRequestId(userId: string, ifVersion: number): string {
  return `account-display:${userId.toLowerCase()}:${ifVersion}`;
}

const CONFLICTS = ['preferences.version_conflict', 'identity.preferences_idempotency_conflict'] as const;
function isConflict(result: Extract<ApiResult<unknown>, { ok: false }>): boolean {
  return (
    result.status === 409 || result.code === 'CONFLICT' || CONFLICTS.some((code) => result.code === code || result.message.includes(code))
  );
}

export type LanguageSync = {
  pull: (signal?: AbortSignal) => Promise<ViewSyncStatus>;
  push: (signal?: AbortSignal) => Promise<ViewSyncStatus>;
};

export function createLanguageSync(options: {
  api: () => ApiClient;
  userId: string;
  local: () => UiLocale;
  applyRemote: (language: UiLocale) => void;
  editedSeq?: () => number;
  clearEdited?: (seq: number) => void;
}): LanguageSync {
  const { userId, local, applyRemote, editedSeq = () => 0, clearEdited = () => undefined } = options;
  let loaded = false;
  let version = 0;
  let record: Stored = null;
  let agreed: UiLocale | undefined = editedSeq() > 0 ? undefined : local();

  async function read(signal?: AbortSignal): Promise<boolean> {
    const result = await callAs(options.api(), IDENTITY_PREFERENCES_GET, { namespace: ACCOUNT_DISPLAY_NAMESPACE }, displaySchema, {
      signal,
    });
    if (!result.ok) return false;
    version = result.data.version;
    record = result.data.value;
    loaded = true;
    return true;
  }

  async function pull(signal?: AbortSignal): Promise<ViewSyncStatus> {
    const asked = local();
    if (!(await read(signal)) || signal?.aborted) return 'not-saved';
    const during = local();
    const remote = canonicalUiLocale(record?.locale);
    if (during !== asked || editedSeq() > 0) {
      agreed = remote ?? (during !== asked ? asked : undefined);
      return 'synced';
    }
    if (remote) applyRemote(remote);
    agreed = local();
    return 'synced';
  }

  async function push(signal?: AbortSignal): Promise<ViewSyncStatus> {
    if (!loaded && !(await read(signal))) return 'not-saved';
    for (let attempt = 0; attempt < 2; attempt++) {
      const seq = editedSeq();
      const language = local();
      if (language === agreed) {
        if (seq > 0) clearEdited(seq);
        return 'synced';
      }
      const result = await callAs(
        options.api(),
        IDENTITY_PREFERENCES_SET,
        {
          namespace: ACCOUNT_DISPLAY_NAMESPACE,
          value: { locale: language, displayCurrency: record?.displayCurrency ?? null },
          ifVersion: version,
          clientRequestId: accountDisplayRequestId(userId, version),
        },
        storedSchema,
        { signal },
      );
      if (result.ok) {
        version = result.data.version;
        record = result.data.value;
        agreed = language;
        if (seq > 0) clearEdited(seq);
        return 'synced';
      }
      if (!isConflict(result) || !(await read(signal))) return 'not-saved';
    }
    return 'not-saved';
  }

  let queue: Promise<unknown> = Promise.resolve();
  const serial =
    <A extends unknown[]>(run: (...args: A) => Promise<ViewSyncStatus>) =>
    (...args: A): Promise<ViewSyncStatus> => {
      const next = queue.then(() => run(...args));
      queue = next.catch(() => undefined);
      return next;
    };
  return { pull: serial(pull), push: serial(push) };
}
