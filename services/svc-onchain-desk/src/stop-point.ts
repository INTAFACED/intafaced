import { writeSync } from 'node:fs';

/** The places the kill tests stop the real process at. */
export type StopPoint =
  | 'order.stored'
  | 'order.sent'
  | 'cancel.stored'
  | 'cancel.sent'
  | 'app_data.stored'
  | 'app_data.sent'
  | 'relay.asked'
  | 'relay.sent'
  | 'scan.read'
  | 'scan.written';

let armed: string | undefined;

export function armStopPoint(name: string | undefined, appEnv: string): void {
  if (name === undefined) return;
  if (appEnv !== 'test') throw new Error('onchain_desk.stop_point_refused: stop points exist only with APP_ENV=test');
  armed = name;
}

/** Freezes the whole process, so that the test can kill it exactly here. */
export function stopPoint(name: StopPoint): void {
  if (armed !== name) return;
  writeSync(1, `STOPPED ${name}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
