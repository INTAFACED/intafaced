/** A stand-in for a trial of the way in. It is never merged. */
import Fastify from 'fastify';
import postgres from 'postgres';
import { signedInReader } from '@intafaced/feature-kit';

const env = process.env;
const signedIn = signedInReader(
  {
    edgePublicKey: env.EDGE_PRINCIPAL_PUBLIC_KEY,
    principalLimits: {
      maxLifetimeSeconds: Number(env.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS),
      clockSkewSeconds: Number(env.EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS),
    },
  },
  'svc-strategy-lab',
);
const sql = postgres(env.DATABASE_URL ?? '', { max: 2 });
const server = Fastify();
server.get('/ready', async () => ({ ready: (await sql`SELECT 1 AS one`).length === 1 }));
server.post('/v1/ideas', async (req, reply) => {
  const who = signedIn(req.headers);
  if (who === null) return reply.code(401).send({ error: 'lab.sign_in' });
  await sql`INSERT INTO strategy_lab.asked (who) VALUES (${who.id})`;
  const mine = await sql`SELECT count(*)::int AS n FROM strategy_lab.asked WHERE who = ${who.id}`;
  return { who: who.id, mine: mine[0]?.n, private: Object.keys(env).filter((name) => /PRIVATE/.test(name)) };
});
server.post('/v1/unclear', async (_req, reply) =>
  reply.code(422).send({ error: 'lab.unclear', detail: 'One part is not clear.', problems: [{ at: 'exit', ask: 'When does it sell?' }] }),
);
await server.listen({ host: env.HTTP_HOST ?? '127.0.0.1', port: Number(env.HTTP_PORT) });
