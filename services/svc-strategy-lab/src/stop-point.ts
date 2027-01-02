import { writeFileSync } from 'node:fs';

/** Where a test may freeze the process, to kill it there. Everything that is stored or sent has one before and one after it. */
export const STOP_POINTS = ['test-stored', 'test-worked-out', 'final-stored'] as const;
export type StopPoint = (typeof STOP_POINTS)[number];

let armed: { point: string; file: string } | null = null;
export function armStopPoint(point: string | undefined, file: string | undefined): void {
  if (point === undefined) return;
  if (!STOP_POINTS.some((known) => known === point) || file === undefined) throw new Error('lab.stop_point_unknown');
  armed = { point, file };
}

/** Blocks the whole process, as a power cut would leave it: nothing else gets done meanwhile. */
export function stopPoint(point: StopPoint): void {
  if (armed?.point !== point) return;
  writeFileSync(armed.file, point);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
