const ASK_AGAIN_AFTER_MS = [3_000, 10_000];

export type ExitMoveStep<R> =
  | { readonly kind: 'done' }
  | { readonly kind: 'more'; readonly placed: boolean }
  | {
      readonly kind: 'refused';
      readonly refusal: R;
      readonly again: boolean;
      /**
       * The new one. `yes`: it does, and something after it went wrong. `unknown`: no answer came, so it may. `no`: the exchange itself
       * turned it down. Left out, this says nothing about an earlier try.
       */
      readonly stands?: 'yes' | 'unknown' | 'no';
    };

export type ExitMoveEnd<R> =
  | { readonly kind: 'done' }
  | { readonly kind: 'unfinished' }
  /** `lost`: nobody has said whether the new one stands. */
  | { readonly kind: 'refused'; readonly refusal: R; readonly placed: boolean; readonly lost: boolean };

/**
 * Puts a new stop or target in the place of an old one, step by step. What has no answer is asked again: each step keeps its own name, so
 * it can't go out twice. `half` hears at once that a move is stuck halfway, before that is tried again. `placed`: the new one stands.
 */
export async function runExitMove<R>(
  most: number,
  step: (placed: boolean) => Promise<ExitMoveStep<R>>,
  half?: (refusal: R, placed: boolean) => void,
): Promise<ExitMoveEnd<R>> {
  let placed = false;
  let steps = 0;
  /** The new one left, and no answer has said what became of it. A refusal of a later try is about that try alone. */
  let unanswered: { readonly refusal: R } | null = null;
  const pauses = [...ASK_AGAIN_AFTER_MS];
  while (steps < most) {
    const took = await step(placed);
    if (took.kind === 'done') return took;
    if (took.kind === 'more') {
      if (took.placed) unanswered = null;
      placed ||= took.placed;
      steps += 1;
      continue;
    }
    placed ||= took.stands === 'yes';
    if (placed || took.stands === 'no') unanswered = null;
    else if (took.stands === 'unknown') unanswered = took;
    const { refusal } = unanswered ?? took;
    const pause = took.again && (placed || unanswered) ? pauses.shift() : undefined;
    if (pause === undefined) return { kind: 'refused', refusal, placed, lost: unanswered !== null };
    half?.(refusal, placed);
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return { kind: 'unfinished' };
}
