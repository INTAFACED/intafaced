/** Several targets, whose fields come once somebody wants a second one. Most trades have one or none. */
import { later } from '../../columns/later.tsx';

const rows = () => import('./TargetRows');
export const TargetRow = later(() => rows().then((m) => m.TargetRow)),
  TargetsLeft = later(() => rows().then((m) => m.TargetsLeft)),
  TargetResults = later(() => rows().then((m) => m.TargetResults));
export const TARGETS = [TargetRow.prefetch, TargetsLeft.prefetch, TargetResults.prefetch];
