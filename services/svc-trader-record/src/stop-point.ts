import { writeSync } from 'node:fs';

/** The places the kill tests stop the real process at. */
export type StopPoint =
  | 'fills.read'
  | 'fills.written'
  | 'twaps.read'
  | 'twaps.written'
  | 'funding.read'
  | 'funding.written'
  | 'ledger.read'
  | 'ledger.written'
  | 'reading.saved'
  | 'record.built'
  | 'record.stored'
  | 'delete.begun'
  | 'delete.done';

let armed: { name: string; left: number } | undefined;

/** `name` or `name:3`, for the third time it is passed. */
export function armStopPoint(at: string | undefined, appEnv: string): void {
  if (at === undefined) return;
  if (appEnv !== 'test') throw new Error('trader_record.stop_point_refused: stop points exist only with APP_ENV=test');
  const [name = '', count = '1'] = at.split(':');
  armed = { name, left: Number(count) };
}

/** Freezes the whole process, so that the test can kill it exactly here. */
export function stopPoint(name: StopPoint): void {
  if (armed?.name !== name || --armed.left > 0) return;
  writeSync(1, `STOPPED ${name}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
