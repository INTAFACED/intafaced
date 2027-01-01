import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freePort } from '@intafaced/feature-test-kit';
import { toUnits } from '@intafaced/money-contract';
import * as call from '@intafaced/savings-contract';
import postgres from 'postgres';
import { USD } from './chain.js';
import { signWith, until, type Human, type World } from './world.js';

const THERE = fileURLToPath(new URL('../../../svc-savings', import.meta.url));

/** The real svc-savings in a process of its own, beside the real svc-money, as they stand on the beta. */
export class Savings {
  private child: ChildProcess | null = null;
  private constructor(
    private readonly w: World,
    readonly url: string,
    private readonly env: Record<string, string>,
  ) {}

  static async beside(w: World, database: string): Promise<Savings> {
    const admin = postgres(database, { max: 1, onnotice: () => undefined });
    await admin`CREATE ROLE svc_savings LOGIN PASSWORD 'test' CONNECTION LIMIT 6`;
    await admin`CREATE SCHEMA savings AUTHORIZATION svc_savings`;
    await admin.end();
    const own = Object.assign(new URL(database), { username: 'svc_savings', password: 'test' }).href;
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: THERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: own },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const { PERSONAL_PAY_MONEY_URL, INTERNAL_SERVICE_SECRET, IDENTITY_URL, PROTOCOL_URL } = w.env;
    const port = String(await freePort());
    return new Savings(w, `http://127.0.0.1:${port}`, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      HTTP_PORT: port,
      DATABASE_URL: own,
      DATABASE_POOL_MAX: '3',
      SAVINGS_RPC_URL: w.chain.url,
      SAVINGS_TOKEN: USD,
      SAVINGS_PRACTICE: 'on',
      SAVINGS_POLL_MS: '40',
      SAVINGS_RETRY_SECONDS: '1',
      // Once it is in, nothing goes in or out by itself while a test looks at the figures.
      SAVINGS_SETTLE_SECONDS: '3600',
      SAVINGS_MONEY_URL: PERSONAL_PAY_MONEY_URL ?? '',
      INTERNAL_SERVICE_SECRET: INTERNAL_SERVICE_SECRET ?? '',
      INTERNAL_SERVICE_BODY_BIND: 'require',
      IDENTITY_URL: IDENTITY_URL ?? '',
      PROTOCOL_URL: PROTOCOL_URL ?? '',
      ...w.door.settings,
    });
  }
  async start(): Promise<void> {
    let last = '';
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: THERE,
      env: { ...process.env, ...this.env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    child.stderr.setEncoding('utf8').on('data', (more) => (last = (last + more).slice(-2_000)));
    this.child = child;
    process.once('exit', () => child.kill('SIGKILL'));
    const ready = () =>
      child.exitCode === null
        ? fetch(`${this.url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
            (r) => String(r.status),
            () => 'nothing yet',
          )
        : `it ended: ${last}`;
    await until('svc-savings to be ready', ready, { good: (said) => said === '200', seconds: 120 });
  }
  /** As a power cut ends it. */
  async kill(): Promise<void> {
    const { child } = this;
    if (child === null || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((ready) => child.once('exit', ready));
    child.kill('SIGKILL');
    await gone;
  }

  see = (who: Human) => this.w.ok(who, call.SAVINGS_READ, { by: this.url });
  look = (who: Human, what: string, good: (seen: call.Overview) => boolean) => until(what, () => this.see(who), { good });
  /** What lies in their savings, and what of it can come out now. */
  async has(who: Human): Promise<{ worth: bigint; can: bigint }> {
    const { savings } = await this.look(who, 'their savings to be seen', (seen) => seen.savings !== null);
    return { worth: toUnits(savings?.worth ?? '0'), can: toUnits(savings?.canLeaveNow ?? '0') };
  }
  /** Everything above `keep` goes in, and then nothing more moves by itself. */
  async switchOn(who: Human, keep: string): Promise<void> {
    const by = this.url;
    await this.look(who, 'their savings to be seen', (seen) => seen.savings !== null);
    const { id, toSign } = await this.w.ok(who, call.SAVINGS_WORDS, { by, body: { id: randomUUID(), keep } });
    const signatures = await Promise.all(
      toSign.map(async ({ part, typedData }) => ({ part, signature: await signWith(who.wallet, typedData) })),
    );
    await this.w.ok(who, call.SAVINGS_SIGN, { by, at: { id }, body: { signatures } });
    const isIn = (seen: call.Overview) => toUnits(seen.savings?.worth ?? '0') > 0n && !seen.moves.some((one) => one.state === 'sending');
    await this.look(who, 'it to be in', isIn);
  }
  /**
   * A part of what is lent out is lost for good, and the pool says so. What savings are worth falls as well when they fill up the wallet, so what came out
   * and went in is taken off. A move may round by the last millionth, and a loss is more than a cent.
   */
  async loses(who: Human): Promise<void> {
    const gains = async () => {
      const { savings } = await this.look(who, 'their books to agree with the pool', (seen) => typeof seen.savings?.earned === 'string');
      return toUnits(savings?.worth ?? '0') + toUnits(savings?.takenOut ?? '0') - toUnits(savings?.putIn ?? '0');
    };
    const before = await gains();
    await this.w.ok(who, call.SAVINGS_TRY, { by: this.url, body: { what: 'loss' } });
    await until('the loss to be there', gains, { good: (now) => now < before - toUnits('0.01') });
  }
}
