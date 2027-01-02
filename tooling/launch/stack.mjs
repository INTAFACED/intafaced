// What a rehearsal asks of a host, and the one call to the stand-in exchange.
import { compose, run } from '../host/stack.mjs';

export * from '../host/stack.mjs';

/** What somebody on the host would type (tooling/host/host.mjs); it says itself what it does and why it can't. */
export const onHost = (...words) => run('node', ['tooling/host/host.mjs', ...words], { allow: true });

/** Where the stand-in exchange takes what only a test may ask: itself, or a door of its own beside an exchange that has no such thing. */
export const testDoor = () => process.env.EXCHANGE_TEST_DOOR || '7560';

/** One call to the stand-in exchange, from inside its own container: it answers nobody else. */
export async function exchange(path, body) {
  const port = path.startsWith('/test/') ? testDoor() : '7560';
  const ask = `const [port, path, body] = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
    fetch('http://127.0.0.1:' + port + path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
      .then(async (res) => console.log(JSON.stringify([res.status, await res.json()])))`;
  const [status, answer] = JSON.parse(
    compose(['exec', '-T', 'outside', 'node', '-e', ask], { input: JSON.stringify([port, path, body ?? null]) }).stdout,
  );
  if (status !== 200) throw new Error(`the stand-in exchange answered ${path} with ${status}: ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}

/** What everything together holds in memory right now, and who holds most of it. */
export function weight() {
  const unit = { KiB: 2 ** -10, MiB: 1, GiB: 2 ** 10 };
  const all = run('docker', ['stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}'], { quiet: true })
    .stdout.trim()
    .split('\n')
    .map((line) => /^(\S+) ([\d.]+)(\w+)/.exec(line))
    .filter(Boolean)
    .map(([, name, many, of]) => ({ name: name.replace('intafaced-', ''), mb: Math.round(Number(many) * (unit[of] ?? 0)) }))
    .sort((a, b) => b.mb - a.mb);
  const first = all.slice(0, 5).map(({ name, mb }) => `${name} ${mb}`);
  return `${(all.reduce((sum, { mb }) => sum + mb, 0) / 1024).toFixed(1)} GB of memory in all (most of it, in MB: ${first.join(', ')})`;
}
