// A stand-in for the shop's side of svc-get-paid (`/v1/open/shop/orders`), for the plugin's tests only. It has no database, no chain, and
// doesn't send a message again by itself: a test sends them, so that it can send one twice, late or not at all.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const ROOT = '/api/get-paid/v1/open/shop/orders';
export const WALLET = `0x${'ab'.repeat(20)}`;
const cents = (text) => {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(text)) throw new No(400, 'request.invalid', `not an amount: ${text}`);
  const [whole, part = ''] = text.split('.');
  return BigInt(whole) * 100n + BigInt(`${part}00`.slice(0, 2));
};
/** As our side says it: without zeros at the end. */
const dollars = (of) => `${of / 100n}.${String(of % 100n).padStart(2, '0')}`.replace(/\.00$|(\.\d)0$/, '$1');

class No extends Error {
  constructor(status, code, message = code) {
    super(message);
    Object.assign(this, { status, code });
  }
}

export async function startOffice({ port = 0 } = {}) {
  const key = `gpk_${randomBytes(24).toString('base64url')}`;
  const orders = new Map();
  const office = {
    key,
    orders,
    hook: null,
    /** Every call that came in, as "METHOD /order". */
    calls: [],
    /** A promise that every read waits for, to make requests overlap for certain. */
    gate: null,
    /** Set to true, or to a function of the call, to be out of order: it answers 503. */
    down: false,
  };
  const find = (name) => {
    const o = orders.get(name);
    if (!o) throw new No(404, 'get_paid.not_found', 'Not found.');
    return o;
  };
  const view = (name) => {
    const { input, units, received, givenBack, state, code, version, dueAt } = find(name);
    const tx = received > 0n ? `0x${createHash('sha256').update(name).digest('hex')}` : null;
    return {
      order: name,
      code,
      title: input.title,
      amount: dollars(units),
      state,
      received: dollars(received),
      givenBack: dollars(givenBack),
      dueAt,
      paidAt: received > 0n ? new Date().toISOString() : null,
      payment: received > 0n ? randomUUID() : null,
      transaction: tx,
      to: WALLET,
      at: new Date().toISOString(),
      version,
    };
  };
  const change = (name, what) => {
    const o = find(name);
    Object.assign(o, what, { version: o.version + 1 });
    return view(name);
  };
  const answer = (method, name, act, input) => {
    if (method === 'POST' && name === undefined) {
      const units = cents(input.amount);
      const known = orders.get(input.order);
      if (known && JSON.stringify(known.input) !== JSON.stringify(input))
        throw new No(409, 'get_paid.id_used', 'This order has other content.');
      if (!/^[0-9A-Za-z-]{1,64}$/.test(input.order) || input.minutes < 15 || input.minutes > 4320)
        throw new No(400, 'request.invalid', 'invalid');
      if (!known)
        orders.set(input.order, {
          input,
          units,
          received: 0n,
          givenBack: 0n,
          state: 'open',
          code: randomBytes(9).toString('base64url'),
          version: 1,
          dueAt: new Date(Date.now() + input.minutes * 60_000).toISOString(),
        });
      return view(input.order);
    }
    if (method === 'GET' && !act) return view(name);
    if (method === 'POST' && act === 'end') {
      const { state } = find(name);
      if (state === 'over') return view(name);
      if (state !== 'open') throw new No(409, 'get_paid.over', 'Somebody has paid this.');
      return change(name, { state: 'over' });
    }
    throw new No(404, 'get_paid.not_found', 'Not found.');
  };

  const server = createServer(async (request, response) => {
    let raw = '';
    for await (const chunk of request) raw += chunk;
    const path = new URL(request.url, 'http://x').pathname;
    const [name, act] = path
      .slice(ROOT.length + 1)
      .split('/')
      .filter(Boolean)
      .map(decodeURIComponent);
    const call = `${request.method} /${[name, act].filter(Boolean).join('/')}`;
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    office.calls.push(call);
    if (typeof office.down === 'function' ? office.down(call) : office.down)
      return send(503, { code: 'get_paid.away', message: 'Try again.' });
    try {
      if (!path.startsWith(ROOT)) throw new No(404, 'not_found');
      if (request.headers['x-get-paid-shop-key'] !== key) throw new No(401, 'get_paid.shop_key_wrong', 'This key opens no shop here.');
      const said = answer(request.method, name, act, raw === '' ? undefined : JSON.parse(raw));
      if (request.method === 'GET') await office.gate;
      send(200, said);
    } catch (err) {
      if (!(err instanceof No)) console.error('stand-in:', err);
      send(err.status ?? 500, { code: err.code ?? 'internal', message: err.message });
    }
  });
  await new Promise((done) => server.listen(port, '127.0.0.1', done));
  office.url = `http://localhost:${server.address().port}`;

  return Object.assign(office, {
    view,
    /** The order behind the address a customer was sent to, which has to name the shop's own wallet. */
    at: (url) => {
      const [, code, to] = /\/pay\/([^#]+)#to=(0x[0-9a-f]{40})$/.exec(url) ?? [];
      if (to !== WALLET) throw new Error(`the customer was sent to ${url}`);
      return view([...orders].find(([, o]) => o.code === code)[0]);
    },
    busy: (name) => change(name, { state: 'busy' }),
    receive: (name) => change(name, { state: 'received', received: find(name).units }),
    pay: (name) => change(name, { state: 'paid', received: find(name).units }),
    payTwice: (name) => change(name, { received: find(name).units * 2n }),
    giveBack: (name, amount) => change(name, { givenBack: find(name).givenBack + cents(amount) }),
    undo: (name) => change(name, { state: 'open', received: 0n }),
    expire: (name) => change(name, { state: 'over' }),
    /** The message about an order as it is now, ready to send any number of times. `changes`: what it claims instead. */
    message(name, { now = Math.floor(Date.now() / 1000), signWith = key, changes = {} } = {}) {
      const order = { ...view(name), ...changes };
      const type = `order.${{ paid: order.givenBack === '0' ? 'paid' : 'given_back', received: 'received', over: 'over' }[order.state] ?? 'undone'}`;
      const body = JSON.stringify({ id: createHash('sha256').update(`${name}:${order.version}`).digest('hex').slice(0, 32), type, order });
      const secret = createHash('sha256').update(`get-paid:hook:${signWith}`).digest('hex');
      const v1 = createHmac('sha256', secret).update(`${now}.${body}`).digest('hex');
      return { url: office.hook, body, headers: { 'content-type': 'application/json', 'x-get-paid-signature': `t=${now},v1=${v1}` } };
    },
    async stop() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  });
}

export async function deliver(message) {
  const response = await fetch(message.url, {
    method: 'POST',
    headers: message.headers,
    body: message.body,
    signal: AbortSignal.timeout(300_000),
  });
  const text = await response.text();
  let result = text.slice(0, 200);
  try {
    result = JSON.parse(text).result ?? JSON.parse(text).code;
  } catch {
    // A killed process answers with no JSON.
  }
  return { status: response.status, result };
}
