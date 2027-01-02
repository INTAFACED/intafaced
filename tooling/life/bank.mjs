// The pretend bank behind the bank transfers of a life: which one this machine's own service pays through, and what that bank says of itself. Whoever
// adds up asks the same bank that the service does, never another one beside it.
import { execFile } from 'node:child_process';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const NAME = 'test-transfer-bank';

/**
 * `env` is what the service was started with, `stack` the address of the stack's own pretend bank and the folder of its files.
 * `stack`: the service pays through the bank that the stack started, so that one is asked. `own`: nothing is there that has to stay as it is, so the life
 * starts a bank of its own. `closed`: the service takes no transfers, and nothing is opened for it.
 */
export function whichBank(env, { url, data }) {
  const writes = env.BANK_TEST_PARTNER_WRITES ?? '';
  if (!writes) return { is: 'own' };
  const file = path.join(data, `${NAME}.signing`);
  const isStack =
    writes === 'tools' &&
    env.BANK_TEST_PARTNER === 'test' &&
    env.RAIL_BANK === 'stand-in' &&
    !env.RAIL_BANK_STATUS &&
    env.RAIL_BANK_URL === url &&
    env.RAIL_BANK_SECRET_FILE === file;
  return isStack ? { is: 'stack', url, file, book: path.join(data, `${NAME}.sqlite`) } : { is: 'closed' };
}

/** Asks a pretend bank as the service does, and takes only an answer that this bank has signed. */
export async function askBank({ url, file }, query) {
  const key = readFileSync(file);
  const sign = (text) => createHmac('sha256', key).update(text).digest();
  const raw = JSON.stringify(query);
  const stamp = Math.floor(Date.now() / 1000);
  const auth = `${stamp}.${sign(`${stamp}.${raw}`).toString('hex')}`;
  const r = await fetch(`${url}/bank`, {
    method: 'POST',
    headers: { 'bank-signature': auth },
    body: raw,
    signal: AbortSignal.timeout(20_000),
  });
  if (r.status !== 200) throw new Error(`the pretend bank answered ${r.status} to ${query.op}`);
  const { body, signature } = await r.json();
  const theirs = Buffer.from(String(signature), 'hex');
  const ours = sign(`reply.${auth}.${body}`);
  if (theirs.length !== ours.length || !timingSafeEqual(theirs, ours)) throw new Error('that answer isn’t from the pretend bank');
  return JSON.parse(body);
}

/** The stack's bank hears its clock only from its own rehearsal (packages/pretend-rails/src/rehearsal.mjs). That has no deposit from a stranger. */
export const moveClock = ({ book }, ms) =>
  promisify(execFile)(process.execPath, [
    path.resolve(import.meta.dirname, '../../packages/pretend-rails/src/rehearsal.mjs'),
    book,
    'clock',
    String(ms),
  ]);
