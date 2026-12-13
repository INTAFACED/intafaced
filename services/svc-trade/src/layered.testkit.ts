import { layered } from './layered.js';

export function layeredStandIn<S, B>(standIn: S, ...layers: ReadonlyArray<(c: B) => B>): S {
  return layered(standIn as unknown as B, ...layers) as unknown as S;
}
