// Who is outside in a rehearsal, in one container of its own: our exchange simulator, which plays Hyperliquid with TEST money,
// and a post box that keeps what the mail company would deliver. Both are stand-ins, and neither is part of what ships.
import http from 'node:http';
import { serveTestVenue, testVenueChainId } from '../scripts/local-test-venue.mjs';

async function simulator() {
  const EXCHANGE = { host: '127.0.0.1', port: 7560 };
  await serveTestVenue({ ...EXCHANGE, appEnv: process.env.APP_ENV, chainId: testVenueChainId(''), strict: true });
  const tell = async (path, body) => {
    const res = await fetch(`http://${EXCHANGE.host}:${EXCHANGE.port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  };
  // As the real one: a trading key signs orders, an order leaves with its stop, a stop looks at the mark price, and the same id signed afresh is a second order.
  await tell('/test/switches', { tradesSignedBy: 'session_key', exitsWithEntry: true, cancelsPerAction: 20, mergesSameId: false });
  for (const symbol of ['BTC-PERP', 'ETH-PERP']) await tell('/test/market-triggers', { symbol, sources: ['mark'] });
}
// The whole day has more outside: tooling/launch/day-outside.mjs.
if (process.env.LAUNCH_DAY === 'on') await (await import('./day-outside.mjs')).outside();
// An exchange that counts what it is asked: tooling/launch/limits-outside.mjs.
else if (process.env.LAUNCH_LIMITS === 'on') await (await import('./limits-outside.mjs')).outside();
else await simulator();

const box = [];
http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://post');
    const answer = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    if (req.method === 'GET')
      return answer(
        200,
        box.filter((mail) => mail.to === url.searchParams.get('to')),
      );
    const { to, subject, text } = JSON.parse(Buffer.concat(await Array.fromAsync(req)).toString());
    box.push({ to, subject, text });
    answer(202, {});
  })
  .listen(7570, '0.0.0.0', () => console.log('outside parties ready'));
