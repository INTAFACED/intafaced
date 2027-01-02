import { fileURLToPath } from 'node:url';
import { CONTRACT_PROCEDURES } from '@intafaced/contracts/procedure-registry';
import { build } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';
import * as zod from 'zod';
import { readFast } from '../src/shared/read-fast';
import { stripContracts, stripContractsSource } from './strip-contracts.mjs';

const REGISTRY = fileURLToPath(import.meta.resolve('@intafaced/contracts/procedure-registry'));

/** Every record as the browser gets it: built with the plugin, and run with a zod that counts what is made. */
async function inTheBrowser() {
  const built = await build({
    configFile: false,
    logLevel: 'error',
    plugins: [stripContracts({})],
    build: {
      write: false,
      minify: false,
      lib: { entry: REGISTRY, formats: ['iife'], name: 'made' },
      rolldownOptions: { external: ['zod', /^node:/], output: { globals: (id) => (id === 'zod' ? 'zod' : '{}') } },
    },
  });
  const { code } = [built].flat()[0].output[0];
  const count = { objects: 0 };
  const z = { ...zod.z, object: (...given) => (count.objects++, zod.z.object(...given)) };
  const { CONTRACT_PROCEDURES: records } = new Function('zod', `${code}\nreturn made;`)({ ...zod, z });
  return { records, count };
}

const shapeOf = (schema) => JSON.stringify(zod.z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input' }));

describe('the records in the browser', () => {
  let records, count, atStart;
  beforeAll(async () => {
    ({ records, count } = await inTheBrowser());
    atStart = count.objects;
  }, 60_000);

  it('builds an answer’s schema when it is first asked for, once', () => {
    const list = records.find(({ name }) => name === 'identity.recovery.keys.list');
    expect(Object.keys(list)).toContain('output');
    expect(count.objects).toBe(atStart);
    const first = list.output;
    const then = count.objects;
    expect(then).toBeGreaterThan(atStart);
    expect(list.output).toBe(first);
    expect({ ...list }.output).toBe(first);
    expect(count.objects).toBe(then);
    // What stands ready at the start is a small part of all there is.
    for (const { output } of records) expect(output).toBeDefined();
    expect(atStart).toBeLessThan(count.objects / 10);
  });

  it('reads every answer by the same schema as the services write it', () => {
    expect(records.map(({ name }) => name)).toEqual(CONTRACT_PROCEDURES.map(({ name }) => name));
    for (const [i, { name, output }] of CONTRACT_PROCEDURES.entries()) expect(shapeOf(records[i].output), name).toBe(shapeOf(output));
  }, 30_000);

  it('says the same as before about a right answer and a wrong one', () => {
    const here = records.find(({ name }) => name === 'bank.health').output;
    const there = CONTRACT_PROCEDURES.find(({ name }) => name === 'bank.health').output;
    for (const answer of [{ ok: true, service: 'svc-bank', more: 1 }, { ok: false, service: 'svc-bank' }, {}, null]) {
      expect(here.safeParse(answer)).toEqual(there.safeParse(answer));
      expect(readFast(here, answer)).toEqual(readFast(there, answer));
    }
  });
});

describe('a file of the app', () => {
  const strip = (code) =>
    stripContractsSource('/repo/apps/customer/src/next/live/one.ts', code, { neighbour: () => new Set(['priceSchema']) });

  it('keeps a call that may do more than make a schema where it was', () => {
    const code =
      "import { z } from 'zod';\nimport { open } from './open';\nconst store = open(z.string());\nexport const read = () => store;\n";
    expect(strip(code)).toBeNull();
  });

  it('leaves a name alone that a function gives again', () => {
    const code = "import { priceSchema } from '@intafaced/contracts/price';\nexport const read = (priceSchema) => priceSchema.shape;\n";
    expect(strip(code)).toBeNull();
  });

  it('asks a contract for its schema when it reads by it', () => {
    const out = strip(
      "import { priceSchema } from '@intafaced/contracts/price';\nexport const read = (v) => ({ priceSchema, is: priceSchema.parse(v) });\n",
    );
    expect(out).toContain('import { priceSchema$lazy as priceSchema$lazy }');
    expect(out).toContain('({ priceSchema: priceSchema$lazy(), is: priceSchema$lazy().parse(v) })');
  });
});
