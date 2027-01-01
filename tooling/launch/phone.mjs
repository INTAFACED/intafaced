// The phones of a rehearsal: what a browser's push service and the browser behind it do together. Each has a key of its own, checks who
// sent, opens what arrived and remembers when. A push that a real phone could not open doesn't count here either.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import { OUTSIDE } from './settings.mjs';

const PORT = 9443;
const HOST = 'phone.intafaced.test';
const json = (text) => JSON.parse(Buffer.from(text, 'base64url').toString());

/** RFC 8292: signed by the key this phone said yes to, for this address, and not too old. */
function sentBy(header) {
  const { t, k } = Object.fromEntries([...header.matchAll(/(\w)=([\w.-]+)/g)].map((found) => [found[1], found[2]]));
  const [head, body, signature] = t.split('.');
  const point = Buffer.from(k, 'base64url');
  const coordinate = (from) => point.subarray(from, from + 32).toString('base64url');
  const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: coordinate(1), y: coordinate(33) } });
  const good = verify('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
  const { aud, exp } = json(body);
  if (!good || aud !== `https://${HOST}` || exp * 1000 < Date.now()) throw new Error('not signed as RFC 8292 wants it');
  return k;
}

/** RFC 8291: only the phone with the private key can read it. */
function opened(body, { ecdh, auth }) {
  const [salt, long] = [body.subarray(0, 16), body[20]];
  const theirs = body.subarray(21, 21 + long);
  const shared = hkdfSync(
    'sha256',
    ecdh.computeSecret(theirs),
    auth,
    Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), theirs]),
    32,
  );
  const derive = (what, size) =>
    Buffer.from(hkdfSync('sha256', Buffer.from(shared), salt, Buffer.from(`Content-Encoding: ${what}\0`), size));
  const rest = body.subarray(21 + long);
  const key = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12));
  key.setAuthTag(rest.subarray(-16));
  const text = Buffer.concat([key.update(rest.subarray(0, -16)), key.final()]);
  return JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString());
}

/** `{ phone(name), heard }`: `heard` grows by `{ at, phone, title, body, alarm }`, or `{ at, phone, broken }`. */
export async function phones() {
  const all = new Map();
  const heard = [];
  const server = https.createServer(
    { cert: readFileSync(`${OUTSIDE}/site.pem`), key: readFileSync(`${OUTSIDE}/site.key`) },
    async (req, res) => {
      const at = Date.now();
      const pieces = [];
      for await (const piece of req) pieces.push(piece);
      const mine = all.get(req.url);
      if (!mine) return res.writeHead(410).end();
      try {
        mine.from ??= sentBy(req.headers.authorization);
        if (sentBy(req.headers.authorization) !== mine.from) throw new Error('from somebody this phone never said yes to');
        mine.heard.push({ at, phone: mine.name, ...opened(Buffer.concat(pieces), mine) });
        res.writeHead(201).end();
      } catch (err) {
        mine.heard.push({ at, phone: mine.name, broken: err.message });
        res.writeHead(400).end();
      }
    },
  );
  await new Promise((done) => server.listen(PORT, '0.0.0.0', done));
  return {
    heard,
    close: () => server.close(),
    /** What a browser gives us when somebody says yes to notifications. */
    phone(name, own = heard) {
      const ecdh = createECDH('prime256v1');
      ecdh.generateKeys();
      const auth = randomBytes(16);
      const path = `/${randomBytes(12).toString('hex')}`;
      all.set(path, { name, ecdh, auth, heard: own });
      return {
        endpoint: `https://${HOST}${path}`,
        keys: { p256dh: ecdh.getPublicKey('base64url'), auth: auth.toString('base64url') },
      };
    },
  };
}
