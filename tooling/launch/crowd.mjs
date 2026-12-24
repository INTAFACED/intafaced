// One group of the crowd of a load rehearsal, in a thread of its own. Everybody has their own account and wallet, keeps open what a real desk
// keeps open, asks what it asks in a minute, at the same moments of that minute, and presses one order every half minute.
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { parentPort, workerData } from 'node:worker_threads';
import { MARKET, Person } from './person.mjs';
import { SITE } from './settings.mjs';
import { pause } from './stack.mjs';

const { ca, desk, people, tag } = workerData;
setDefaultCACertificates([...getCACertificates(), ca]);
let near;
const tell = (what) => parentPort.postMessage(what);

/** A stream is read for as long as it lasts, and opened again when it ends. */
async function follow(person, path) {
  for (;;) {
    try {
      const res = await fetch(`${SITE}${path}`, { headers: { origin: SITE, authorization: `Bearer ${person.token}` } });
      for await (const piece of res.body) void piece;
    } catch {}
    await pause(2_000);
  }
}
function listen(url, sent) {
  const socket = new WebSocket(url, { headers: { origin: SITE } });
  socket.onopen = () => sent.forEach((words) => socket.send(words));
  socket.onclose = socket.onerror = () => tell({ closed: true });
}
async function live(person) {
  const mine = (text) => text.replaceAll(desk.owner, person.owner);
  for (const path of desk.streams) void follow(person, mine(path));
  for (const { url, sent } of desk.sockets) listen(mine(url), sent.map(mine));
  const phase = Math.random() * desk.ms;
  void (async () => {
    for (;;)
      for (const { at, path } of desk.calls) {
        void person.call('GET', mine(path)).then(({ status }) => status !== 200 && tell({ failed: status, path: path.split('?')[0] }));
        const next = desk.calls[(desk.calls.findIndex((one) => one.at === at && one.path === path) + 1) % desk.calls.length].at;
        await pause((next - at + desk.ms) % desk.ms);
      }
  })();
  await pause(phase / 2);
  for (let n = 0; ; n += 1) {
    const opened = Date.now();
    const buys = n % 2 === 0;
    const asked = {
      side: buys ? 'buy' : 'sell',
      amount: '0.001',
      price: String(Math.round(Number(near) * (buys ? 1.03 : 0.97))),
      closes: !buys,
    };
    let from = opened;
    const press = async () => {
      await person.look(asked);
      tell({ reviewed: Date.now() - opened });
      from = Date.now();
      await person.look();
      return person.order(asked);
    };
    const said = await press().catch((err) => ({ lost: err.message.slice(0, 200) }));
    tell({ pressed: Date.now() - from, no: said.lost ?? (said.outcome.accepted ? null : said.outcome.refusal.code) });
    await pause(Math.max(0, 30_000 - (Date.now() - opened)));
  }
}
const come = async (i) => {
  const person = new Person(`crowd${tag}x${i}`);
  await person.signUp();
  await person.openWallet();
  near ??= (await person.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value.asks[0].price;
  void live(person);
};
for (let i = 0; i < people; i += 4)
  await Promise.all(
    Array.from({ length: Math.min(4, people - i) }, (_, n) => come(i + n).catch((err) => tell({ stayedOut: err.message.slice(0, 200) }))),
  );
tell({ here: true });
