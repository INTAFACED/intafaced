export const TRADES_PER_READ = 5;

export function nudge(value, units) {
  const s = String(value);
  if (!/^\d+(\.\d+)?$/.test(s)) return value;
  const places = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  let n = BigInt(s.replace('.', '')) + BigInt(units);
  if (n < 1n) n = 1n;
  const digits = n.toString().padStart(places + 1, '0');
  return places ? `${digits.slice(0, -places)}.${digits.slice(-places)}` : digits;
}

export function scale(value, tenths) {
  const s = String(value);
  if (!/^\d+(\.\d+)?$/.test(s)) return value;
  const places = s.includes('.') ? s.length - s.indexOf('.') - 1 : 0;
  const n = BigInt(s.replace('.', '')) * BigInt(10 + tenths);
  const out = places + 1;
  const digits = n.toString().padStart(out + 1, '0');
  return `${digits.slice(0, -out)}.${digits.slice(-out)}`.replace(/\.?0+$/, '') || '0';
}

const step = (n) => (n % 5) - 2;

const level = (n) => (l, i) => ({ ...l, price: nudge(l.price, step(n)), amount: scale(l.amount, (n + i) % 7) });

export function busyAnswer(path, answer, n) {
  const json = answer?.json;
  const value = json?.value;
  if (answer?.status !== 200 || !value) return answer;
  if (path === '/api/v1/venue/book')
    return { ...answer, json: { ...json, value: { ...value, bids: value.bids.map(level(n)), asks: value.asks.map(level(n)) } } };
  if (path === '/api/v1/venue/best-prices')
    return {
      ...answer,
      json: { ...json, value: { ...value, bid: value.bid && nudge(value.bid, step(n)), ask: value.ask && nudge(value.ask, step(n)) } },
    };
  if (path === '/api/v1/venue/trades' && Array.isArray(value) && value.length) {
    const head = value[0];
    const fresh = Array.from({ length: TRADES_PER_READ }, (_, j) => ({
      ...head,
      tradeId: `busy-${n}-${j}`,
      price: nudge(head.price, step(n + j)),
      amount: scale(head.amount, (n + j) % 7),
      takerSide: (n + j) % 2 ? 'buy' : 'sell',
    }));
    return { ...answer, json: { ...json, value: [...fresh, ...value].slice(0, value.length) } };
  }
  if (path === '/api/v1/venue/positions' && Array.isArray(value))
    return {
      ...answer,
      json: { ...json, value: value.map((p) => (p.markPrice ? { ...p, markPrice: nudge(p.markPrice, step(n) * 10) } : p)) },
    };
  return answer;
}

export const BUSY_PATHS = ['/api/v1/venue/book', '/api/v1/venue/best-prices', '/api/v1/venue/trades', '/api/v1/venue/positions'];
