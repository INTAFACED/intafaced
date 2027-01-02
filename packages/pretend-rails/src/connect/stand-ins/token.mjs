/** A stand-in for a partner that speaks `formats/token.mjs`, written from the public description of such an interface. It checks every signature. */
import { createHmac, createVerify, generateKeyPairSync, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { hash, tidy } from '../formats/token.mjs';
import { number, read, textOf, tongue } from '../line.mjs';
import { partnerBook, serve } from './book.mjs';

const PLACES = 6;
const WORDS = { under_way: 'PENDING', paid: 'PAID', failed: 'CANCELLED', back: 'REVERSED' };
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const amount = (units) => number(textOf(units, PLACES));

/** Keys are made here, each time, and are worth nothing anywhere else. */
export async function standIn({ clock, words, ...with_ }) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const keys = { merchant: 'TEST-MERCHANT', apiKey: randomBytes(16).toString('hex'), privateKey, calls: randomBytes(32).toString('hex') };
  // It rounds a cost up to a cent.
  const book = partnerBook({ clock, has: 5_000_000_000n, step: 10_000n, places: PLACES, ...with_ });
  const say = tongue(words);
  const passes = new Map();
  const nonces = new Set();
  const row = (one) => ({
    payment: one.id,
    ref: one.ref,
    state: WORDS[one.state],
    kind: 'to_shop',
    payAmount: number(one.minor),
    payCurrency: 'IDR',
    cost: amount(one.units),
    from: 'USDT',
    rate: number(String(book.rate)),
    receipt: one.state === 'paid' || one.state === 'back' ? one.receipt : null,
  });
  const no = (code, msg) => ({ code: String(code), msg, data: null });
  const yes = (data) => ({ code: number('200'), msg: 'success', data });
  const does = {
    '/rate': () => yes({ rates: [{ source: 'USDT', target: 'IDR', rate: number(String(book.rate)) }] }),
    '/read'({ qr: code }) {
      const shop = book.read(code);
      if (!shop) return yes({ success: false, name: null, amount: null });
      return yes({ success: true, name: shop.name, amount: shop.minor === null ? null : number(shop.minor) });
    },
    '/pay'(q) {
      if (!q.payer?.company && !q.payer?.name) return no(1001, 'payer cannot be empty');
      if (q.payCurrency !== 'IDR' || q.from !== 'USDT' || !/^\d+$/.test(q.payAmount) || BigInt(q.payAmount) < 1_000n)
        return no(1001, 'amount');
      const { one, no: why } = book.pay({ ref: q.ref, code: q.qr, minor: q.payAmount });
      if (one) return yes(row(one));
      return { known: no('known_ref', 'already accepted'), short: no('too_little', 'insufficient balance'), shop: no(1001, 'code') }[why];
    },
    '/payments': ({ refs }) =>
      yes(
        refs
          .map((ref) => book.find(ref))
          .filter(Boolean)
          .map(row),
      ),
    '/balance': () => yes([{ coin: 'USDT', amount: amount(book.balance()) }]),
    '/deposits': () =>
      yes({
        total: number(String(book.added().length)),
        rows: book.added().map((one) => ({ id: one.id, state: 'RECEIVED', amount: amount(one.units) })),
      }),
  };
  const routes = new Map(['/token', ...Object.keys(does)].map((path) => [say.path(path), path]));
  const server = await serve(book, ({ method, url, headers, raw }) => {
    const path = routes.get(url.pathname);
    const head = (name) => String(headers[say.header(name).toLowerCase()] ?? '');
    const [stamp, nonce, signature] = [head('x-timestamp'), head('x-nonce'), head('x-signature')];
    const refused = { status: 401, body: no(1012, 'signature') };
    if (!path || method !== 'POST') return { status: 404, body: no(1002, 'no such thing') };
    if (head('x-key') !== keys.apiKey || Math.abs(clock() / 1000 - Number(stamp)) > 300 || !nonce || nonces.has(nonce)) return refused;
    nonces.add(nonce);
    const body = read(raw);
    const digest = hash(tidy(JSON.parse(raw)));
    if (path === '/token') {
      const text = ['POST', url.pathname, digest, keys.apiKey, keys.merchant, stamp, nonce].join(':');
      if (!createVerify('RSA-SHA256').update(text).verify(publicKey, signature, 'base64')) return refused;
      const pass = { token: randomUUID(), secret: randomBytes(32).toString('hex'), seconds: number('3600') };
      passes.set(pass.token, { secret: pass.secret, until: clock() + 3_600_000 });
      return { body: say.say(yes(pass)) };
    }
    const bearer = head('x-pass').replace(/^Bearer /, '');
    const pass = passes.get(bearer);
    if (!pass || clock() >= pass.until) return refused;
    const right = createHmac('sha512', pass.secret).update(['POST', url.pathname, bearer, digest, stamp, nonce].join(':')).digest('base64');
    if (!same(right, signature)) return refused;
    return { body: say.say(does[path](say.hear(body))), op: path === '/pay' ? 'submit' : undefined };
  });
  /** What it sends when a payment has its end. `key`: whoever has another one isn't this partner. */
  const call = (ref, state = 'PAID', key = keys.calls) => {
    const stamp = String(clock());
    const raw = JSON.stringify(say.say({ id: randomUUID(), group: 'payout', data: { ref, state } }));
    return {
      raw,
      headers: {
        'x-webhook-timestamp': stamp,
        'x-webhook-signature': `sha256=${createHmac('sha256', key).update(`${stamp}.${raw}`).digest('hex')}`,
      },
    };
  };
  return { ...server, keys, book, call };
}
