// My own practice exchange with the real reader. SIGUSR2 cuts every line to the real accounts; a file `away` keeps them cut.
import { createRequire } from 'node:module';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
const R = process.env.ROOT + '/';
const { startPracticeServer } = await import(R + 'packages/venue-practice/dist/index.js');
const D = process.env.OUT;
mkdirSync(D, { recursive: true });
const note = (w) => appendFileSync(D + '/notes', `${Date.now()} ${w}\n`);
const open = new Set();
const connect = (url) => {
  const ws = new WebSocket(url);
  const s = { send: (d) => ws.readyState === 1 && ws.send(d), close: () => ws.close(), onopen: null, onmessage: null, onclose: null };
  if (existsSync(D + '/away')) {
    setTimeout(() => s.onclose?.(), 50);
    ws.onopen = () => ws.close();
    return s;
  }
  open.add(ws);
  ws.onopen = () => s.onopen?.();
  ws.onmessage = (e) => s.onmessage?.({ data: e.data });
  ws.onclose = () => {
    open.delete(ws);
    s.onclose?.();
  };
  return s;
};
process.on('SIGUSR2', () => {
  note('CUT ' + open.size);
  for (const w of open) w.close();
});
const s = await startPracticeServer({
  host: '127.0.0.1',
  port: 4899,
  appEnv: 'test',
  chainId: 31337,
  file: D + '/accounts.sqlite',
  candles: D + '/candles.sqlite',
  start: '10000',
  coins: null,
  dexs: ['xyz'],
  addresses: { connect, note },
  log: (l) => appendFileSync(D + '/log', JSON.stringify(l) + '\n'),
});
import('node:fs').then((f) => f.writeFileSync(D + '/pid', String(process.pid)));
note('up');
console.log(s.url);
