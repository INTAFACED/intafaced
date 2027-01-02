// Trial, never merged: does the exchange's test network count what is asked over the open connection in the weight of the address? No key, no order,
// one empty address. It stops at the first refusal.
const WS = 'wss://api.hyperliquid-testnet.xyz/ws';
const REST = 'https://api.hyperliquid-testnet.xyz/info';
const body = { type: 'clearinghouseState', user: `0x${'0'.repeat(39)}1` };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const rest = async () => {
  const res = await fetch(REST, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  return res.ok ? 'ok' : `${res.status} ${text.slice(0, 120)}`;
};
const ws = new WebSocket(WS);
await new Promise((open, no) => ((ws.onopen = open), (ws.onerror = no)));
const waiting = new Map();
let refused = null;
const took = [];
ws.onmessage = ({ data }) => {
  const { channel, data: said } = JSON.parse(data);
  if (channel !== 'post') return channel === 'error' && console.log('error:', JSON.stringify(said).slice(0, 200));
  const sentMs = waiting.get(said.id);
  waiting.delete(said.id);
  took.push(Date.now() - sentMs);
  if (said.id === 1) console.log('first answer:', JSON.stringify(said).slice(0, 260));
  if (said.response.type === 'error') refused ??= { id: said.id, why: JSON.stringify(said.response).slice(0, 200) };
};
ws.onclose = ({ code, reason }) => (refused ??= { id: 'closed', why: `${code} ${reason}` });
console.log('REST before:', await rest());
const began = Date.now();
let id = 0;
// 1,500 in a minute is 3,000 by weight and 1,500 messages. Each ten seconds one question by REST, which would be turned away if they were counted there.
while (id < 2_250 && refused === null) {
  for (let n = 0; n < 5; n += 1) {
    id += 1;
    waiting.set(id, Date.now());
    ws.send(JSON.stringify({ method: 'post', id, request: { type: 'info', payload: body } }));
  }
  if (id % 250 === 0)
    console.log(`${((Date.now() - began) / 1000).toFixed(1)} s: ${id} asked, ${waiting.size} without an answer, REST: ${await rest()}`);
  await pause(Math.max(0, began + (id / 1_500) * 60_000 - Date.now()));
}
await pause(3_000);
took.sort((a, b) => a - b);
console.log(
  `asked ${id} in ${((Date.now() - began) / 1000).toFixed(1)} s; refused: ${JSON.stringify(refused)}; without an answer: ${waiting.size}; half under ${took[took.length >> 1]} ms, 19 of 20 under ${took[Math.floor(took.length * 0.95)]} ms, slowest ${took.at(-1)} ms`,
);
console.log('REST after:', await rest());
ws.close();
process.exit(0);
