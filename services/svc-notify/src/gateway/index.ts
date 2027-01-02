import { endsPlainly, messageOf } from '@intafaced/feature-kit';
import { readFile } from 'node:fs/promises';
import { assertProductionPosture } from '@intafaced/config/production-posture';
import { databaseRetrySeconds } from '@intafaced/db';
import postgres from 'postgres';
import { readRelayEnvironment } from './env.js';
import { buildMailboxRelay } from './relay.js';
import { createRelayShutdown } from './shutdown.js';

endsPlainly();
let sql: ReturnType<typeof postgres> | undefined;
let app: ReturnType<typeof buildMailboxRelay> | undefined;
try {
  assertProductionPosture(process.env);
} catch (error) {
  console.error(error instanceof Error ? messageOf(error) : 'notify.relay.production_posture_refused');
  process.exit(1);
}
try {
  const config = readRelayEnvironment(process.env);
  sql = postgres(config.databaseUrl, {
    infer: true,
    max: 4,
    backoff: databaseRetrySeconds,
    connect_timeout: 5,
    idle_timeout: 30,
    onnotice: () => undefined,
    connection: { application_name: 'notify-mailbox-relay', statement_timeout: 10000 },
  });
  await sql.unsafe(await readFile(new URL('../../drizzle/gateway/0000_mailbox_relay.sql', import.meta.url), 'utf8'));
  app = buildMailboxRelay({ sql, ...config });
  await app.listen({ host: config.host, port: config.port });
  console.info('notify.relay.listening');
  const shutdown = createRelayShutdown({
    closeHttp: async () => app?.close(),
    closeSql: async () => sql?.end({ timeout: 5 }),
  });
  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
} catch {
  console.error('notify.relay.startup_unavailable');
  await app?.close().catch(() => undefined);
  await sql?.end({ timeout: 5 }).catch(() => undefined);
  process.exitCode = 1;
}
