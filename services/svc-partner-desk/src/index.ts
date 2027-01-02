import postgres from 'postgres';
import { buildApp } from './app.js';
import { Waits, type Context } from './context.js';
import { readOldMaximums } from './domain/approval.js';
import { lookAgain, looksFor, notePositions, settleAccount, unsettledAccounts } from './domain/settle.js';
import { endEarlyTimes } from './domain/early.js';
import { forgetUnseen } from './domain/elsewhere.js';
import { keepTheHour } from './domain/for-leader.js';
import { finishClosing, recipientsToRead, takeReadings } from './domain/statement.js';
import { readEnv } from './env.js';
import { answerParent, tellParentItListens } from './parent.js';
import { VenueClient } from './venue/client.js';
import { sslFor } from '@intafaced/db';
import { endsPlainly, sure } from '@intafaced/feature-kit';

endsPlainly();
const env = readEnv();
const sql = postgres(env.DATABASE_URL, {
  infer: true,
  max: env.DATABASE_POOL_MAX,
  ...sslFor(env.DATABASE_URL, env.DATABASE_SSL),
  connection: { application_name: env.SERVICE_NAME, statement_timeout: 15_000, idle_in_transaction_session_timeout: 60_000 },
  connect_timeout: 30,
  onnotice: () => undefined,
});

// Every time in our own database was read from the venue's clock, and never too late. So it is at least that late now.
const [known] = await sql<{ at: string | null }[]>`
  SELECT greatest((SELECT max(created_ms) FROM partner_desk.desks), (SELECT max(prepared_ms) FROM partner_desk.order_intents),
                  (SELECT max(read_started) FROM partner_desk.accrual_readings)) AS at`;

const ctx: Context = {
  sql,
  venue: new VenueClient(env.HL_API_URL, {
    weightPerMinute: env.VENUE_WEIGHT_PER_MINUTE,
    // What an earlier run took in the last minute still counts, and so does what another copy takes now: see `Share`. By the clock of the
    // database, which does not start again and is the same one for all.
    count: {
      take: async (points, perMinute) => {
        const [row] = await sql<
          { taken: string | null; retry_ms: number | null }[]
        >`SELECT * FROM partner_desk.take_points(${points}, ${perMinute})`;
        const { taken, retry_ms: retryInMs } = sure(row);
        return taken === null ? { retryInMs: sure(retryInMs) } : { id: taken };
      },
      answered: (id, points) => sql`
        UPDATE partner_desk.request_blocks SET points = ${points}, answered = true, taken_at = clock_timestamp() WHERE id = ${id}`,
    },
    lagMs: env.VENUE_LAG_MS,
    held: (account, held) => notePositions({ sql }, account, held),
    startsAt: known?.at == null ? null : Number(known.at),
  }),
  env,
  accountWaits: new Waits(env.SYNC_EVERY_MS, 60_000),
  warn: (message, error) => app.log.warn({ err: error }, `svc-partner-desk: ${message}`),
  stopPoint: async (at) => {
    if (env.PARTNER_DESK_STOP_AT !== at) return;
    process.stdout.write(`STOPPED_AT ${at}\n`);
    await new Promise(() => undefined);
  },
};
const app = await buildApp(ctx);
answerParent(ctx);

const readingWaits = new Waits(env.SYNC_EVERY_MS, 20_000);
const looks = looksFor(ctx);
const AT_ONCE = 4;
/** What looking at one account costs at most, as a rule, and reading one total: see `weightOf`. */
const ACCOUNT_WEIGHT = 34;
const TOTAL_WEIGHT = 22;

/**
 * One pass over everything that is not finished. The first one runs at the start, so it is also the recovery after a crash.
 * Every account, address and statement stands alone: one that fails, or has nothing new, comes round less and less often and
 * holds up no other. While the venue asks us to wait, nothing is asked at all.
 */
async function pass(): Promise<void> {
  if (ctx.venue.held) return;
  const step = async (what: string, run: () => Promise<void>) => {
    if (!ctx.venue.held && !stopping) await run().catch((error: unknown) => ctx.warn(`${what} failed; the next pass tries again`, error));
  };
  // With little room left, the totals still get theirs. Whoever is not looked at now is first the next time.
  let due: string[] = [];
  await step('looking for totals to read', async () => {
    due = (await recipientsToRead(ctx)).filter((r) => readingWaits.due(r)).slice(0, 10);
  });
  const kept = TOTAL_WEIGHT * Math.min(due.length, 3);
  await step("ending early leaders' time", async () => endEarlyTimes(ctx, (await ctx.venue.clock()).now));
  await step('keeping the hour for the leaders', async () => keepTheHour(ctx, (await ctx.venue.clock()).now));
  const accounts = (await unsettledAccounts(ctx)).filter((a) => ctx.accountWaits.due(a));
  let looking = 0;
  const worker = async () => {
    for (let account = accounts.shift(); account !== undefined && !ctx.venue.held && !stopping; account = accounts.shift()) {
      if (!ctx.venue.hasRoomFor(kept + ACCOUNT_WEIGHT * (looking + 1))) return;
      looking += 1;
      ctx.accountWaits.longer(account);
      try {
        if (await settleAccount(ctx, account)) ctx.accountWaits.clear(account);
      } catch (error) {
        ctx.warn(`bringing the orders of ${account} up to date failed; it is tried again later`, error);
      }
      looking -= 1;
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  await step('looking for orders in doubt', () => looks.step());
  // After the trades: a total can only be compared when those before it are here.
  await step('reading the fee totals', async () => {
    const failed = new Set(await takeReadings(ctx, due));
    for (const r of due) {
      if (failed.has(r)) readingWaits.longer(r);
      else readingWaits.clear(r);
    }
  });
  await step('reading old approvals', () => readOldMaximums(ctx));
  await step('looking again for orders', () => lookAgain(ctx));
  await step('letting go of orders nobody ever saw', () => forgetUnseen(ctx));
  await step('closing statements', () => finishClosing(ctx));
}

let stopping = false;
let wake: () => void = () => undefined;
const passes = (async () => {
  while (!stopping) {
    await pass().catch((error: unknown) => ctx.warn('a pass failed; the next one tries again', error));
    if (!stopping)
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, env.SYNC_EVERY_MS);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
  }
})();

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, venue: env.HL_API_URL }, 'svc-partner-desk ready');
tellParentItListens();

for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.once(signal, () => {
    void (async () => {
      stopping = true;
      wake();
      await app.close();
      await passes;
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
