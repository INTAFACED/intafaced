/**
 * Queue priority is a score, not an SLA.
 *
 * DIRECTION §8 item 9: describing support timing to a user needs an owner
 * ruling. Emitting eta / dueAt / slaMinutes would invent that promise.
 */

export const QUEUE_TIMING_KIND = 'score_not_promise' as const;

export type QueueTimingHonesty = {
  readonly timingKind: typeof QUEUE_TIMING_KIND;
  readonly sla: false;
};

export function queueTimingHonesty(): QueueTimingHonesty {
  return { timingKind: QUEUE_TIMING_KIND, sla: false };
}
