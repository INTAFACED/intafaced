// The people who trade while a bad day goes on around them, in a thread of their own so that nothing holds them up.
// Each order's key, what it asked, the exchange's answer and how long the person waited goes back to the rehearsal.
import { setDefaultCACertificates, getCACertificates } from 'node:tls';
import { parentPort, workerData } from 'node:worker_threads';
import { MARKET, Person } from './person.mjs';
import { pause } from './stack.mjs';

setDefaultCACertificates([...getCACertificates(), workerData.ca]);
let going = true;
parentPort.on('message', () => (going = false));
const people = [];
for (let i = 0; i < workerData.people; i += 1) people.push(await (await new Person(`trader${workerData.tag}${i}`).signUp()).openWallet());
parentPort.postMessage({
  ready: people.map(({ owner, email, password, cookies, deskKey }) => ({ owner, email, password, cookies, deskKey })),
});

const whole = (price, percent) => String(Math.round((Number(price) * percent) / 100));
await Promise.all(
  people.map(async (person, i) => {
    const { asks } = (await person.must('GET', `/api/v1/venue/public-book?symbol=${MARKET}`)).value;
    const near = asks[0].price;
    // In and out at the market, and one order that waits far below it.
    const round = [
      { side: 'buy', amount: '0.001', price: whole(near, 103) },
      { side: 'buy', amount: '0.001', price: whole(near, 80), waits: true },
      { side: 'sell', amount: '0.001', price: whole(near, 97), closes: true },
    ];
    await pause(i * 150);
    for (let n = 0; going; n += 1) {
      const from = Date.now();
      const asked = round[n % round.length];
      // Every fourth is pressed in two tabs at once, and every fifth time they also try to look at somebody else's account.
      const told = await person.order({ ...asked, twice: n % 4 === 0 }).catch((err) => ({ key: person.lastKey, lost: err.message }));
      parentPort.postMessage({ owner: person.owner, asked, ...told, from, ms: Date.now() - from });
      if (n % 5 === 0) for (const seen of (await person.peek(people[(i + 1) % people.length].owner)).sees) parentPort.postMessage({ seen });
      await pause(400);
    }
  }),
);
parentPort.close(); // a thread that still listens never ends
