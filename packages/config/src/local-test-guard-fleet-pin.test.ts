/**
 * Fleet coverage pin — every deployed TS and Rust service enforces the local-test
 * fixture boot guard outside explicit dev/test.
 *
 * `loadEnv` (`packages/config/src/env.ts`) runs `assertNoLocalTestFixtures`, and
 * `service_kit::posture::assert_no_local_test_fixtures` mirrors it in Rust. This
 * pin reads `docker-compose.apps.yml` so no shipped service can bypass those
 * loaders and silently drop the guard.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../..');
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

describe('fleet local-test fixture boot guard coverage (#4611)', () => {
  const compose = read('docker-compose.apps.yml');

  it('loadEnv runs assertNoLocalTestFixtures before schema parsing', () => {
    const envTs = read('packages/config/src/env.ts');
    const guardIdx = envTs.indexOf('assertNoLocalTestFixtures(source)');
    const parseIdx = envTs.indexOf('schema.safeParse(source)');
    expect(guardIdx).toBeGreaterThan(-1);
    expect(parseIdx).toBeGreaterThan(guardIdx);
  });

  it('every Node service in docker-compose.apps.yml boots through loadEnv', () => {
    const nodeServices = [...compose.matchAll(/command:\s*\['node',\s*'services\/(svc-[a-z0-9-]+)\/dist\/([^']+)\.js'\]/g)].map((m) => ({
      service: m[1]!,
      entry: m[2]!,
    }));
    expect(nodeServices.length).toBeGreaterThanOrEqual(19);

    for (const { service, entry } of nodeServices) {
      const entrySource = read(`services/${service}/src/${entry}.ts`);
      if (entry === 'index') {
        expect(entrySource, `${service}/src/index.ts must import ./env.js`).toMatch(/from\s+['"]\.\/env\.js['"]/);
        const envSource = read(`services/${service}/src/env.ts`);
        expect(envSource, `${service}/src/env.ts must call loadEnv`).toMatch(/\bloadEnv\s*\(/);
      } else {
        expect(entrySource, `${service}/src/${entry}.ts must call loadEnv`).toMatch(/\bloadEnv\s*\(/);
      }
    }
  });

  it('every Rust service in docker-compose.apps.yml runs assert_no_local_test_fixtures at boot', () => {
    const rustServices = [...new Set([...compose.matchAll(/command:\s*\['\/app\/(svc-[a-z0-9-]+)'\]/g)].map((m) => m[1]!))];
    expect(rustServices.length).toBeGreaterThanOrEqual(6);

    for (const service of rustServices) {
      const mainSource = read(`crates/${service}/src/main.rs`);
      expect(mainSource, `crates/${service}/src/main.rs must call env::load`).toMatch(/\benv::load\s*\(/);
      const envSource = read(`crates/${service}/src/env.rs`);
      expect(envSource, `crates/${service}/src/env.rs must call assert_no_local_test_fixtures`).toMatch(
        /assert_no_local_test_fixtures\s*\(\s*source\s*\)\?/,
      );
    }
  });

  it('apps/admin instrumentation runs assertNoLocalTestFixtures at boot', () => {
    const adminBoot = read('apps/admin/src/instrumentation.ts');
    expect(adminBoot).toMatch(/assertNoLocalTestFixtures\s*\(/);
  });
});
