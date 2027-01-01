/** A stand-in for a partner that speaks `formats/plain.mjs`, written from the public description of such an interface. */
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { number, read, textOf, tongue } from '../line.mjs';
import { partnerBook, serve } from './book.mjs';

const PLACES = 6;
const WORDS = { under_way: 'processing', paid: 'paid', failed: 'failed', back: 'failed' };

export async function standIn({ clock, words, ...with_ }) {
  const keys = {
    merchant: 'TEST_MERCHANT',
    name: 'test',
    password: randomBytes(16).toString('hex'),
    calls: randomBytes(32).toString('hex'),
  };
  const book = partnerBook({ clock, has: 5_000_000_000n, places: PLACES, ...with_ });
  const say = tongue(words);
  const yes = (data) => ({ status: 200, body: { status: 'success', data } });
  const no = (code, message) => ({
    status: 400,
    body: {
      status: 'failure',
      error: { message, code: 'VALIDATION_ERROR', context: { details: [{ code, message }] } },
      errorId: randomUUID(),
    },
  });
  const amount = (units) => textOf(units, PLACES);
  const answer = (method, path, tail, q) => {
    if (path === '/rates')
      return yes({ from: 'USDT', costs: number(amount(book.cost(q.amount))), to: 'IDR', gives: number(q.amount), fees: number('0') });
    if (path === '/read') {
      const shop = book.read(q.code);
      return shop ? yes({ name: shop.name, amount: number(shop.minor ?? '0') }) : no('unread_code', 'Invalid code');
    }
    if (path === '/balance') return yes({ balance: [{ currency: 'USDT', free: number(amount(book.balance())), type: 'CRYPTO' }] });
    if (method === 'POST') {
      const { one, no: why } = book.pay({ ref: q.ref, code: q.destination.code, minor: q.destination.amount });
      if (one) return { ...yes({ flow: 'PAYOUT', order: one.id }), op: 'submit' };
      return {
        ...{ known: no('known_ref', 'already used'), short: no('too_little', 'balance'), shop: no('unread_code', 'code') }[why],
        op: 'submit',
      };
    }
    if (!tail)
      return yes({
        orders: book
          .added()
          .map((one) => ({ id: one.id, state: 'completed', kind: 'pay_in', destination: { currency: 'USDT', amount: amount(one.units) } })),
      });
    const one = book.find(decodeURIComponent(tail));
    if (!one) return no('unknown_order', 'not found');
    return yes({
      id: one.id,
      state: WORDS[one.state],
      kind: 'pay_out',
      source: { currency: 'USDT', amount: amount(one.units) },
      destination: { currency: 'IDR', amount: one.minor },
    });
  };
  const right = `Basic ${Buffer.from(`${keys.name}:${keys.password}`).toString('base64')}`;
  const server = await serve(book, ({ method, url, headers, raw }) => {
    if (headers.authorization !== right || headers[say.header('x-merchant').toLowerCase()] !== keys.merchant)
      return { status: 401, body: {} };
    const path = ['/rates', '/read', '/balance', '/orders'].find(
      (one) => url.pathname === say.path(one) || url.pathname.startsWith(`${say.path(one)}/`),
    );
    if (!path) return { status: 404, body: {} };
    const q = say.hear(method === 'POST' ? read(raw) : Object.fromEntries(url.searchParams));
    const { body, ...rest } = answer(method, path, url.pathname.slice(say.path(path).length + 1), q);
    return { ...rest, body: say.say(body) };
  });
  const call = (ref, state = 'paid', key = keys.calls) => {
    const raw = JSON.stringify(say.say({ eventId: randomUUID(), entityType: 'order', state, order: { ourRef: ref } }));
    return { raw, headers: { [say.header('x-call-signature').toLowerCase()]: createHmac('sha256', key).update(raw).digest('hex') } };
  };
  return { ...server, keys, book, call };
}
