import { afterAll, beforeAll, expect, it } from 'vitest';
import { openDatabase, type Sql } from '../src/db.js';
import { keepsToItsNetwork } from '../src/real-money.js';
import { USD } from './support/chain.js';
import { World } from './support/world.js';

let w: World;
let sql: Sql;
beforeAll(async () => {
  w = await World.create({ town: false });
  sql = openDatabase(w.database, 1);
});
afterAll(async () => {
  await sql.end();
  await w.stop();
});

// Catches: a server that took play money is set to the real dollars, and what was paid in play money goes back in real ones.
it('real dollars and test ones never share a database, whichever came first', async () => {
  // Any network that isn't a test one counts as real. Which contract it is doesn't matter here.
  const [real, test] = [
    { chainId: 8_453, token: `0x${'a'.repeat(40)}` },
    { chainId: 84_532, token: USD },
  ];
  const no = /get_paid\.other_network/;
  await keepsToItsNetwork(sql, real);
  await keepsToItsNetwork(sql, real);
  await expect(keepsToItsNetwork(sql, test)).rejects.toThrow(no);
  await expect(keepsToItsNetwork(sql, { ...real, token: USD })).rejects.toThrow(no);

  // Empty again, and then it takes test dollars. Those may move to another test network, as they do today.
  await sql`DELETE FROM network`;
  await keepsToItsNetwork(sql, test);
  await keepsToItsNetwork(sql, { ...test, token: `0x${'d'.repeat(40)}` });
  await keepsToItsNetwork(sql, test);
  await expect(keepsToItsNetwork(sql, real)).rejects.toThrow(no);

  // One from before this was written down: somebody is in it, so it isn't new.
  await w.start();
  await w.person('early');
  await sql`DELETE FROM network`;
  await expect(keepsToItsNetwork(sql, real)).rejects.toThrow(no);
});
