import { appendFileSync } from 'node:fs';
import { afterAll } from 'vitest';
afterAll(() => { if (process.env.HIT && globalThis.__HIT__) appendFileSync(process.env.HIT, 'hit\n'); });
