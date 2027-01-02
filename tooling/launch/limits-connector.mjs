// The server that stands between our services and the exchange, as it runs at the launch, in a process of its own so that it can die. Only the
// two ways out of it lead to the pretend exchange beside it. It tells no page of a way around it, as on the real network.
import { startHyperliquidVenueServer } from '../../packages/venue-hyperliquid/dist/http-server.js';

const [exchange, port] = process.argv.slice(2);
await startHyperliquidVenueServer({
  host: '127.0.0.1',
  port: Number(port),
  appEnv: process.env.APP_ENV,
  live: true,
  fetch: (url, init) => fetch(`${exchange}${new URL(url).pathname}`, init),
  marketStream: { connect: () => new WebSocket(`${exchange.replace(/^http/, 'ws')}/ws`) },
});
