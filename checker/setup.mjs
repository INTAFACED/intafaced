import fs from 'node:fs';
import { afterAll, expect } from 'vitest';
afterAll(() => {
  if (globalThis.__reach)
    fs.appendFileSync(process.env.PLANT_REACH, JSON.stringify({ t: expect.getState().testPath, ids: [...globalThis.__reach] }) + '\n');
});
