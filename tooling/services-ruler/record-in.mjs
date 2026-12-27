// Loaded before a part of the set (`node --import`): writes down what it hears, for a comparison of old and new code on the same input.
// Every address and hash becomes another one of the same length, the same one each time: real people's addresses are in the market's news.
import { createHash } from 'node:crypto';
import fs from 'node:fs';

const file = fs.openSync(process.env.RECORD_TO, 'a');
const LIMIT = 40e6;
let bytes = 0;
const known = new Map();
const other = (hex) => {
  const key = hex.toLowerCase();
  if (!known.has(key)) known.set(key, `0x${createHash('sha512').update(key).digest('hex').slice(0, key.length - 2)}`);
  return known.get(key);
};
const write = (row) => {
  if (bytes > LIMIT) return;
  const text = `${JSON.stringify(row).replace(/0x(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{40})(?![0-9a-fA-F])/g, other)}\n`;
  bytes += text.length;
  fs.writeSync(file, text);
};
const RealSocket = globalThis.WebSocket;
globalThis.WebSocket = class extends RealSocket {
  constructor(...args) {
    super(...args);
    this.addEventListener('message', (m) => write({ socket: true, data: String(m.data) }));
  }
};
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => {
  const answer = await realFetch(...args);
  if ((answer.headers.get('content-type') ?? '').includes('json')) {
    const asked = new URL(typeof args[0] === 'string' ? args[0] : (args[0].url ?? args[0].href));
    answer
      .clone()
      .text()
      .then((text) => write({ path: asked.pathname, status: answer.status, text }))
      .catch(() => {});
  }
  return answer;
};
