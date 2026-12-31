import { unwrapTrpcData } from '@intafaced/contracts/action-approval-client';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  assistantCall,
  assistantReply,
  IDENTITY_ASSISTANT_ASK,
  type AssistantCall,
  type AssistantReply,
} from '@intafaced/contracts/identity-assistant-procedures';

/** Local only. The signing key dies with this instance. No session, wallet, files, or configurable destination in a tool. */
export function connect(origin: string, send: typeof fetch = fetch) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    !(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
  )
    throw new Error('Choose an HTTPS origin or a local test server.');
  const endpoint = new URL('/api/identity/trpc/' + IDENTITY_ASSISTANT_ASK.path, url);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pairing = publicKey.export({ format: 'jwk' }).x;
  if (!pairing) throw new Error('Missing public pairing code');
  let stamp = 0;
  let queue = Promise.resolve();
  async function ask(call: AssistantCall): Promise<AssistantReply> {
    const body = JSON.stringify(call);
    const at = Math.max(Date.now(), stamp + 1);
    stamp = at;
    const signature = sign(null, Buffer.from(`assistant-job/v1\n${pairing}\n${at}\n${body}`), privateKey).toString('base64url');
    const res = await send(endpoint, {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ at, body, pairing, signature }),
    });
    if (!res.ok) throw new Error('No reply. Read status before trying again.');
    const reply = assistantReply.parse(unwrapTrpcData(await res.json()));
    if (reply.ok && reply.job?.pairing !== pairing) throw new Error('Unexpected job. Connect again.');
    return reply;
  }
  return {
    pairing,
    call(input: AssistantCall) {
      const call = assistantCall.parse(input);
      const reply = queue.then(() => ask(call));
      queue = reply.then(
        () => undefined,
        () => undefined,
      );
      return reply;
    },
  };
}
