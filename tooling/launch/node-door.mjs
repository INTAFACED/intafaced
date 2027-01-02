// A way to the network that can lose an answer: `ok` passes everything on, `lost` passes the question on and breaks off before the answer,
// `silent` passes it on and says nothing for a minute. Alone it is a service of its own and reads the word from a file.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
export async function openDoor({ to, port, host = '127.0.0.1', mode = null }) {
  const door = { url: `http://${host}:${port}`, mode: 'ok', lost: 0, only: null };
  const server = createServer(async (req, res) => {
    const parts = [];
    for await (const one of req) parts.push(one);
    const body = Buffer.concat(parts);
    const now = mode === null ? door.mode : mode();
    const answer = await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body }).catch(() => null);
    const text = answer === null ? null : await answer.text();
    if (text === null) return void res.destroy();
    if (now !== 'ok' && (door.only === null || body.includes(door.only))) {
      door.lost += 1;
      if (now === 'silent') await new Promise((go) => setTimeout(go, 60_000));
      return void res.destroy();
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(text);
  });
  await new Promise((done) => server.listen(port, host, done));
  return door;
}
if (process.argv[1] === '/door.mjs')
  await openDoor({
    to: 'http://base:8545',
    port: 8545,
    host: '0.0.0.0',
    mode: () => readFileSync('/door/mode', 'utf8').trim(),
  });
