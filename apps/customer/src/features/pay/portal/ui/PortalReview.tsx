import type { ApiResult } from '../../../../shared/api';
import { useReviewedAction } from '../../reviewed-action';
import { plainFailure } from '../refusal';

export function usePortalReview<T>({
  perform,
  ...rest
}: Omit<Parameters<typeof useReviewedAction<T>>[0], 'perform'> & {
  perform: (currentReview: () => boolean) => Promise<ApiResult<T>>;
}) {
  return useReviewedAction<T>({ ...rest, perform: async (current) => plainFailure(await perform(current)) });
}
