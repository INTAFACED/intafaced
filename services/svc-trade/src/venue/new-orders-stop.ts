import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServiceAuthMode, ServiceVerifier } from '@intafaced/contracts';
import { verifyServiceRequest } from '@intafaced/contracts/service-auth-http';
import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';

/** svc-edge puts it on whatever it lets through while trading is switched off at the public door. It only ever takes something away, so anybody may set it. */
export const EXITS_ONLY_HEADER = 'x-intafaced-exits-only';
/** The console's switch lies at the public door, which tells us here: an order in parts or a strategy never passes that door. */
export const NEW_ORDERS_PATH = '/internal/new-orders';

export type StopSource = 'console' | 'host';

export interface NewOrdersStop {
  /** Whether nothing new may be opened now. It throws when nobody can say, and then nothing is. */
  stands(): Promise<boolean>;
}

const asked = new AsyncLocalStorage<true>();
/** Everything this request does only closes, takes back or moves money out. */
export const exitsOnly = <T>(run: () => T): T => asked.run(true, run);

const Standing = z.array(z.object({ stands: z.boolean() })).length(1);

/** Asked of the database at every order, never remembered: one question of a table with at most two rows, and the switch holds from the next order on. */
export class SqlNewOrdersStop implements NewOrdersStop {
  private readonly sql: Sql;
  constructor(sql: Sql) {
    this.sql = sql;
  }

  async stands(): Promise<boolean> {
    if (asked.getStore()) return true;
    const standing = Standing.parse(await this.sql`SELECT EXISTS (SELECT 1 FROM trade.new_orders_stops) AS stands`);
    return standing.some((one) => one.stands);
  }

  async stop(source: StopSource, reason: string): Promise<void> {
    await this.sql`
      INSERT INTO trade.new_orders_stops (source, reason) VALUES (${source}, ${reason})
      ON CONFLICT (source) DO UPDATE SET reason = EXCLUDED.reason`;
  }

  async allow(source: StopSource): Promise<void> {
    await this.sql`DELETE FROM trade.new_orders_stops WHERE source = ${source}`;
  }

  async standing(): Promise<readonly { source: string; reason: string; since: Date }[]> {
    return this.sql<{ source: string; reason: string; since: Date }[]>`
      SELECT source, reason, since FROM trade.new_orders_stops ORDER BY since`;
  }
}

const Told = z.object({ stopped: z.boolean(), reason: z.string().trim().min(1).max(500) });

export function registerNewOrdersStop(
  app: FastifyInstance,
  deps: {
    readonly stop: SqlNewOrdersStop;
    readonly secret: string;
    readonly s2s: { verifier: ServiceVerifier; mode: ServiceAuthMode } | undefined;
  },
): void {
  // After the body: whoever reads that goes on outside of what an earlier hook has set.
  app.addHook('preHandler', (req, _reply, done) => {
    if (req.headers[EXITS_ONLY_HEADER] === undefined) done();
    else exitsOnly(done);
  });
  app.post(NEW_ORDERS_PATH, async (req, reply) => {
    const { service } = verifyServiceRequest(req, {
      verifier: deps.s2s?.verifier,
      mode: deps.s2s?.mode,
      legacySecret: deps.secret,
      bodyBindMode: 'require',
    });
    if (service !== 'svc-edge') return reply.code(401).send({ code: 'service.unauthorized' });
    const told = Told.safeParse(req.body);
    if (!told.success) return reply.code(400).send({ code: 'request.invalid' });
    if (told.data.stopped) await deps.stop.stop('console', told.data.reason);
    else await deps.stop.allow('console');
    return { stopped: told.data.stopped };
  });
}
