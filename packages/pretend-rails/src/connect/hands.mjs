/** What goes wrong at a made-up partner, brought about on purpose while it runs, and what a guest's wallet does there. Only a stand-in has any.
 *
 *   node hands.mjs <file> ends '"kept"'                   the next payment doesn't reach its shop, and its rupiah stay there in the guest's name
 *   node hands.mjs <file> pays '{"to":"0x…","units":"1"}' the guest's wallet pays. Answers with the number of that payment
 *   node hands.mjs <file> clock 86400000                  the partner's clock goes on by a day
 *
 * The file says where they are. Only whoever owns it can read that, and it is an address on this computer that nobody can guess. */
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { onlyHere } from './line.mjs';

export async function handsOf(file, hands) {
  const secret = randomBytes(24).toString('hex');
  const server = createServer((req, res) => {
    void (async () => {
      let raw = '';
      for await (const part of req) raw += part;
      const [, key, hand] = req.url.split('/');
      if (key !== secret || !Object.hasOwn(hands, hand)) return void res.writeHead(404).end();
      res.end(JSON.stringify((await hands[hand](...JSON.parse(raw))) ?? null));
    })().catch((err) => res.writeHead(500).end(String(err)));
  });
  await new Promise((done) => void server.listen(0, '127.0.0.1', done));
  writeFileSync(file, `http://127.0.0.1:${server.address().port}/${secret}/`, { mode: 0o600 });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [file, hand, ...with_] = process.argv.slice(2);
  const at = readFileSync(file, 'utf8');
  onlyHere(new URL('/', at).href);
  const said = await fetch(`${at}${hand}`, { method: 'POST', body: JSON.stringify(with_.map((one) => JSON.parse(one))) });
  const text = await said.text();
  if (!said.ok) throw new Error(`${hand}: ${said.status} ${text}`);
  process.stdout.write(text);
}
