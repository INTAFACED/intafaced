import { readFileSync } from 'node:fs';
import { turned } from './turned.js';

/** Runs in a service of the day before its own code: it reads the time from the same file as everybody else. The service itself is played as it is built. */
const file = process.env['JUDGE_CLOCK'];
if (file === undefined) throw new Error('JUDGE_CLOCK names no clock');
const real = Date.now;
let [ahead, looked] = [0, -1];
globalThis.Date = turned(() => {
  const at = performance.now();
  if (at - looked >= 1) [ahead, looked] = [Number(readFileSync(file, 'utf8')), at];
  return real() + ahead;
});
