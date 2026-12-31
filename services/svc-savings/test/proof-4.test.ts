import { it } from 'vitest';
import { World } from './support/world.js';

const MINES: boolean = false;
it('says why, again and again', async () => {
  process.env.SAVINGS_TEST_LOG = 'warn';
  const until = Date.now() + 60_000;
  let [worlds, good, bad] = [0, 0, 0];
  while (Date.now() < until) {
    const w = await World.create({}, 2);
    let mining = MINES;
    const miner = (async () => {
      while (mining) {
        await w.chain.mine(1).catch(() => undefined);
        await new Promise((ready) => setTimeout(ready, Math.random() * 15));
      }
    })();
    try {
      await w.start();
      const other = await w.another();
      worlds++;
      try {
        for (let i = 0; i < 3; i++)
          await w.switchOn(await w.person({ dollars: 1_000 }), { keep: '200' }).then(
            () => good++,
            (err: unknown) => {
              bad++;
              process.stdout.write(`PROOF bad ${i} ${String(err).slice(0, 200)}\n`);
            },
          );
      } finally {
        await other.running.close();
      }
    } finally {
      mining = false;
      await miner;
      await w.stop();
    }
  }
  process.stdout.write(`PROOF mines ${MINES} worlds ${worlds} good ${good} bad ${bad}\n`);
});
