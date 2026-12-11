export const QUEUE_TIMING_KIND = 'score_not_promise' as const;

export type QueueTimingHonesty = {
  readonly timingKind: typeof QUEUE_TIMING_KIND;
  readonly sla: false;
};

export function queueTimingHonesty(): QueueTimingHonesty {
  return { timingKind: QUEUE_TIMING_KIND, sla: false };
}
