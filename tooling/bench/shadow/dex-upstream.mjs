// The upstreams svc-dex reads for a quote, faked at fixed answers (project-state#4572): svc-matching's depth and svc-ops's
// hide list. Both services, TypeScript and Rust, read the same one, so it is part of the floor, not of either service.
import http from 'node:http';
const depth = JSON.stringify({
  sequence: 7,
  bids: [
    ['99.5', '3'],
    ['99', '10'],
  ],
  asks: [
    ['100.5', '2'],
    ['101', '10'],
  ],
});
const hidden = JSON.stringify({ result: { data: { asOf: '2026-12-08T00:00:00.000Z', pools: [], markets: [{ symbol: 'HIDDEN-USD' }] } } });
http
  .createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const body = req.url.startsWith('/trpc/protocolListing.hidden') ? hidden : req.url.startsWith('/markets/') ? depth : null;
      res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
      res.end(body ?? '{}');
    });
  })
  .listen(Number(process.env.PORT ?? 45998), '127.0.0.1');
