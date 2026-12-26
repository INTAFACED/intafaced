import { writeSync } from 'node:fs';

/** The places the kill tests stop the real process at, in the order a payout passes them. */
export const STOP_POINTS = [
  /** The uploaded list is stored, the firm has no answer yet. */
  'list.stored',
  /** The list is fixed and its references are taken, no answer yet. */
  'request.stored',
  /** The last signature and the job are stored, no answer yet. */
  'approval.stored',
  /** Our exact transaction is stored and not sent. */
  'relay.stored',
  /** It is sent, and that is not written down yet. */
  'relay.sent',
  /** A second one with a higher fee is stored and not sent. */
  'relay.raised',
  /** The payout was read from a new block, nothing is written down. */
  'scan.read',
  /** Everything about it is written, but not committed. */
  'scan.written',
  /** It is committed: the network has it. */
  'scan.seen',
  /** It is deep enough and reported as paid. */
  'scan.confirmed',
  /** Nothing can take it back any more. */
  'scan.final',
  /** The firm's server has the webhook, and that is not written down yet. */
  'webhook.sent',
] as const;
export type StopPoint = (typeof STOP_POINTS)[number];

let armed: string | undefined;

export function armStopPoint(name: string | undefined, appEnv: string): void {
  if (name === undefined) return;
  if (appEnv !== 'test') throw new Error('payout_desk.stop_point_refused: stop points exist only with APP_ENV=test');
  if (!STOP_POINTS.some((point) => point === name)) throw new Error(`payout_desk.stop_point_unknown: ${name}`);
  armed = name;
}

/** Freezes the whole process, so that the test can kill it exactly here. */
export function stopPoint(name: StopPoint): void {
  if (armed !== name) return;
  writeSync(1, `STOPPED ${name}\n`);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
}
