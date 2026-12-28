// A service's own database, for the facts no route gives (a table's columns, an append-only refusal).
import { createRequire } from 'node:module';

import path from 'node:path';

import { ROOT, STACK_PORTS } from './stack.mjs';

/** A service's own database, as its own role (the role the service writes with), on the journey stack. */
export async function serviceDb(role) {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  const ctx = await gates.makeContext({ log: () => {} });
  const { default: postgres } = createRequire(path.join(ROOT, 'services', 'svc-support', 'package.json'))('postgres');
  const port = ctx.marker.ports.postgres ?? STACK_PORTS.postgres;
  return postgres(`postgres://${role}:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${port}/intafaced_local_test`, {
    max: 1,
    onnotice: () => {},
  });
}
