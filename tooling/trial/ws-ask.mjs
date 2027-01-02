// Trial, never merged. The opposite of the first one: does the test network hold its limit for REST, and does the open connection still answer then?
const WS = 'wss://api.hyperliquid-testnet.xyz/ws';
const REST = 'https://api.hyperliquid-testnet.xyz/info';
const body = { type: 'clearinghouseState', user: `0x${'0'.repeat(39)}1` };
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
const rest = async () => {
  const res = await fetch(REST, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await res.text();
  return res.status;
};
const ws = new WebSocket(WS);
await new Promise((open, no) => ((ws.onopen = open), (ws.onerror = no)));
let told = () => {};
ws.onmessage = ({ data }) => {
  const { channel, data: said } = JSON.parse(data);
  if (channel === 'post') told(said.response.type === 'info' ? 'answered' : JSON.stringify(said.response).slice(0, 200));
};
let id = 0;
const over = () => {
  id += 1;
  ws.send(JSON.stringify({ method: 'post', id, request: { type: 'info', payload: body } }));
  return Promise.race([new Promise((done) => (told = done)), pause(5_000).then(() => 'no answer in 5 s')]);
};
ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: 'ETH' } }));
console.log('open connection before:', await over());
const began = Date.now();
let asked = 0;
let refused = null;
while (asked < 900 && refused === null) {
  const all = await Promise.all(Array.from({ length: 10 }, rest));
  asked += 10;
  refused = all.find((status) => status !== 200) ?? null;
  await pause(Math.max(0, began + (asked / 1_200) * 60_000 - Date.now()));
}
console.log(`REST: ${asked} asked (weight ${asked * 2}) in ${((Date.now() - began) / 1000).toFixed(1)} s, refused: ${refused}`);
console.log('open connection right after:', await over(), await over(), await over());
console.log('REST right after:', await rest());
ws.close();
process.exit(0);
