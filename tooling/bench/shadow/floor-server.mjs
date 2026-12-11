// The loopback floor: a bare node:http server answering a fixed JSON body, to bound what the driver itself adds.
import http from 'node:http';
const body = JSON.stringify({ result: { data: { status: 'published', dimension: 8, targetBits: 8, testnet: true } } });
http
  .createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(body);
    });
  })
  .listen(Number(process.env.PORT ?? 45999), '127.0.0.1');
