import { parsesAs, type ApiClient, type ApiResult } from '../../shared/api';
import { bankWriteForReview } from './contracts';
import type { ActionSpec } from './components';

export const writeName = (spec: ActionSpec): string => spec.record.path;

export function sendWrite(
  api: Pick<ApiClient, 'call'>,
  spec: ActionSpec,
  sent: Record<string, unknown>,
  input: Record<string, unknown>,
): Promise<ApiResult<unknown>> {
  const verified = (data: unknown) => spec.verifyOutcome?.(data, input) ?? true;
  return api.call(spec.record, sent, { accept: parsesAs(bankWriteForReview(spec.record.path, input).refine(verified)) });
}
