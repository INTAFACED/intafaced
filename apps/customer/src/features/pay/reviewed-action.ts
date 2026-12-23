import { useRef, useState } from 'react';
import { useLifetime } from '../../shared/lifetime';
import type { ApiResult } from '../../shared/api';

export function useReviewedAction<T>({
  perform,
  onConfirmed,
  disabled = false,
  ready = true,
}: {
  perform: (currentReview: () => boolean) => Promise<ApiResult<T>>;
  onConfirmed?: (data: T) => void;
  disabled?: boolean;
  ready?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ApiResult<T> | null>(null);
  const inFlight = useRef(false);
  const lifetime = useRef({ opened, disabled, ready, review: 0 });
  const reviewId = lifetime.current.review;
  lifetime.current.opened = opened;
  lifetime.current.disabled = disabled;
  lifetime.current.ready = ready;
  const mounted = useLifetime();
  const currentReview = () => mounted.current && lifetime.current.opened && lifetime.current.review === reviewId;
  async function confirm() {
    if (inFlight.current || !currentReview() || lifetime.current.disabled || !lifetime.current.ready) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const outcome = await perform(currentReview);
      if (!currentReview()) return;
      setResult(outcome);
      if (outcome.ok) {
        lifetime.current.opened = false;
        lifetime.current.review += 1;
        onConfirmed?.(outcome.data);
        setOpened(false);
      } else if (outcome.reason === 'uncertain') {
        lifetime.current.opened = false;
        lifetime.current.review += 1;
        setOpened(false);
      }
    } finally {
      if (mounted.current) setBusy(false);
      inFlight.current = false;
    }
  }
  function open() {
    if (!mounted.current || lifetime.current.disabled || inFlight.current) return;
    lifetime.current.review += 1;
    setResult(null);
    setOpened(true);
  }
  function close() {
    if (!inFlight.current) {
      lifetime.current.opened = false;
      lifetime.current.review += 1;
      setOpened(false);
    }
  }
  const unknown = Boolean(result && !result.ok && result.reason === 'uncertain');
  return { opened, busy, result, unknown, open, close, confirm };
}
