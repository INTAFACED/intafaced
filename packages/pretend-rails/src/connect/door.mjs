/** The door of a partner connection: svc-bank asks at `/bank`, signed as `crates/svc-bank/src/automations/bank/wire.rs` does it, and the partner may
 * call at `/call`. Nobody else gets an answer. */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { Unknown } from './line.mjs';

const MOST = 65_536;

/** Listens on this computer only. */
export async function door({ connection, key, port = 0 }) {
  if (!(key instanceof Uint8Array) || key.length !== 32) throw new Error('The signing file is missing');
  const sign = (text) => createHmac('sha256', key).update(text).digest();
  const send = (res, status, value) =>
    void res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(value));
  async function handle(req, res) {
    if (req.method !== 'POST' || !['/bank', '/call'].includes(req.url)) return send(res, 404, {});
    const parts = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > MOST) return send(res, 413, {});
      parts.push(part);
    }
    const raw = Buffer.concat(parts).toString('utf8');
    if (req.url === '/call') return send(res, (await connection.called({ headers: req.headers, raw })) ? 200 : 401, {});
    const auth = req.headers['bank-signature'];
    const [, stamp, tag] = (typeof auth === 'string' && /^(\d{10})\.([a-f0-9]{64})$/.exec(auth)) || [];
    if (!stamp || Math.abs(Date.now() / 1000 - Number(stamp)) > 300 || !timingSafeEqual(sign(`${stamp}.${raw}`), Buffer.from(tag, 'hex')))
      return send(res, 401, {});
    const said = await connection.request(JSON.parse(raw));
    if (!said) return send(res, 400, {});
    const body = JSON.stringify(said);
    return send(res, 200, { body, signature: sign(`reply.${auth}.${body}`).toString('hex') });
  }
  const server = createServer((req, res) => {
    // Nobody could say: 502. Everything else is a fault of ours. Neither is an answer about money.
    handle(req, res).catch((err) => send(res, err instanceof Unknown ? 502 : 500, {}));
  });
  await new Promise((done, fail) => void server.once('error', fail).listen(port, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => void (server.close(done), server.closeAllConnections())),
  };
}
