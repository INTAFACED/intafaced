/** Asks a partner connection the way svc-bank does (`crates/svc-bank/src/automations/bank/wire.rs`): one signed question, one signed
 * answer. Whatever isn't a signed answer fails, and says nothing about what became of the money. */
import { createHmac, timingSafeEqual } from 'node:crypto';

/** svc-bank gives up after two seconds. How quick a partner is isn't asked here, so a busy computer fails nobody. */
const WAITS_MS = 20_000;
export class NoAnswer extends Error {}

/** @param {{ url: string, key: Buffer }} where */
export function overWire({ url, key }) {
  const sign = (text) => createHmac('sha256', key).update(text).digest();
  return async (question) => {
    const body = JSON.stringify(question);
    const stamp = Math.floor(Date.now() / 1000);
    const auth = `${stamp}.${sign(`${stamp}.${body}`).toString('hex')}`;
    // A connection of its own for every question: a resting one can close just as it is used again, and that reads like a partner's silence.
    const headers = { 'content-type': 'application/json', 'bank-signature': auth, connection: 'close' };
    try {
      const reply = await fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(WAITS_MS), headers, body });
      if (!reply.ok) throw new Error(`refused with ${reply.status}`);
      const said = await reply.json();
      if (!timingSafeEqual(sign(`reply.${auth}.${said.body}`), Buffer.from(said.signature, 'hex'))) throw new Error('not signed by it');
      return JSON.parse(said.body);
    } catch (cause) {
      throw new NoAnswer(`no answer to "${question.op}" (${cause.message})`, { cause });
    }
  };
}
