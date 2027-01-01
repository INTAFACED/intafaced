// What a rehearsal asks of a host, and the one call to the stand-in exchange.
import { compose, run } from '../host/stack.mjs';

export * from '../host/stack.mjs';

/** What somebody on the host would type (tooling/host/host.mjs); it says itself what it does and why it can't. */
export const onHost = (...words) => run('node', ['tooling/host/host.mjs', ...words], { allow: true });

/** One call to the stand-in exchange, from inside its own container: it answers nobody else. */
export async function exchange(path, body) {
  const ask = `const [path, body] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    fetch('http://127.0.0.1:7560' + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(async (res) => console.log(JSON.stringify([res.status, await res.json()])))`;
  const [status, answer] = JSON.parse(
    compose(['exec', '-T', 'outside', 'node', '-e', ask], { input: JSON.stringify([path, body ?? null]) }).stdout,
  );
  if (status !== 200) throw new Error(`the stand-in exchange answered ${path} with ${status}: ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}
