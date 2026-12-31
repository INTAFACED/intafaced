import { it } from 'vitest';
import { World } from './support/world.js';

const TWO: boolean = true;
it('says why, again and again', async () => {
  process.env.SAVINGS_TEST_LOG = 'warn';
  const until = Date.now() + 75_000;
  let [good, bad] = [0, 0];
  while (Date.now() < until) {
    const w = await World.create({}, 2);
    try {
      await w.start();
      const other = TWO ? await w.another() : null;
      try {
        for (let i = 0; i < 5; i++)
          await w.switchOn(await w.person({ dollars: 1_000 }), { keep: '200' }).then(
            () => good++,
            (err: unknown) => {
              bad++;
              process.stdout.write(`PROOF bad ${i} ${String(err).slice(0, 200)}\n`);
            },
          );
      } finally {
        await other?.running.close();
      }
    } finally {
      await w.stop();
    }
  }
  process.stdout.write(`PROOF two ${TWO} good ${good} bad ${bad}\n`);
});
