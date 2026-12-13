import type { ComponentProps } from 'react';
import type { ApiResult } from '../../../../shared/api';
import { ReviewedAction, useReviewedAction } from '../../components';
import { ExactMoneyScope } from './ExactMoneyScope';
import { plainFailure } from '../refusal';

export function PortalReview<T>({ review, perform, ...rest }: ComponentProps<typeof ReviewedAction<T>>) {
  return (
    <ReviewedAction<T>
      {...rest}
      perform={async (current) => plainFailure(await perform(current))}
      review={review === undefined ? undefined : <ExactMoneyScope>{review}</ExactMoneyScope>}
    />
  );
}

export function usePortalReview<T>({
  perform,
  ...rest
}: Omit<Parameters<typeof useReviewedAction<T>>[0], 'perform'> & {
  perform: (currentReview: () => boolean) => Promise<ApiResult<T>>;
}) {
  return useReviewedAction<T>({ ...rest, perform: async (current) => plainFailure(await perform(current)) });
}
