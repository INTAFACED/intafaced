const ASK_AGAIN_AFTER_MS = [3_000, 10_000];

export type ExitMoveStep<R> =
  | { readonly kind: 'done' }
  | { readonly kind: 'more'; readonly placed: boolean }
  | { readonly kind: 'refused'; readonly refusal: R; readonly again: boolean };

export type ExitMoveEnd<R> =
  { readonly kind: 'done' } | { readonly kind: 'unfinished' } | { readonly kind: 'refused'; readonly refusal: R; readonly placed: boolean };

/** `half` hears it at once when the new one stands and the old one doesn't go, before that is tried again. */
export async function runExitMove<R>(
  most: number,
  step: (placed: boolean) => Promise<ExitMoveStep<R>>,
  half?: (refusal: R) => void,
): Promise<ExitMoveEnd<R>> {
  let placed = false;
  let steps = 0;
  const pauses = [...ASK_AGAIN_AFTER_MS];
  while (steps < most) {
    const took = await step(placed);
    if (took.kind === 'done') return took;
    if (took.kind === 'more') {
      placed ||= took.placed;
      steps += 1;
      continue;
    }
    const pause = placed && took.again ? pauses.shift() : undefined;
    if (pause === undefined) return { kind: 'refused', refusal: took.refusal, placed };
    half?.(took.refusal);
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return { kind: 'unfinished' };
}
