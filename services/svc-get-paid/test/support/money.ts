import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort, until } from '@intafaced/feature-test-kit';
import { moneyDoor, type MoneyDoor } from '@intafaced/money-contract';
import postgres from 'postgres';

const THERE = fileURLToPath(new URL('../../../svc-money', import.meta.url));

interface At {
  readonly network: { readonly url: string; readonly token: string };
  /** Who says whether somebody has frozen everything. */
  readonly identity: string;
  readonly secret: string;
  readonly front: Readonly<Record<string, string>>;
  /** How often it looks at the network, in milliseconds. */
  readonly pollMs?: number;
}
/** The real svc-money in a process of its own, on the same network and with a database of its own, as they stand beside each other on the beta. */
export class Money {
  private child: ChildProcess | null = null;
  private constructor(
    readonly url: string,
    readonly secret: string,
    private readonly env: Record<string, string>,
  ) {}
  /** What get-paid is told so that it asks here. */
  get settings(): Record<string, string> {
    return { GET_PAID_MONEY_URL: this.url, INTERNAL_SERVICE_BODY_BIND: 'require' };
  }

  static async on(database: string, { network, identity, secret, front, pollMs = 40 }: At): Promise<Money> {
    const admin = postgres(database, { max: 1, onnotice: () => undefined });
    await admin`CREATE ROLE svc_money LOGIN PASSWORD 'test' CONNECTION LIMIT 6`;
    await admin`CREATE SCHEMA money AUTHORIZATION svc_money`;
    await admin.end();
    const own = Object.assign(new URL(database), { username: 'svc_money', password: 'test' }).href;
    const done = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/migrate.ts'], {
      cwd: THERE,
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: own },
    });
    if (done.status !== 0) throw new Error(`the tables could not be made:\n${done.stdout}${done.stderr}`);
    const port = await freePort();
    const money = new Money(`http://127.0.0.1:${port}`, secret, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: own,
      MONEY_RPC_URL: network.url,
      MONEY_TOKEN: network.token,
      MONEY_ROOMS: 'people-pay,get-paid',
      MONEY_POLL_MS: String(pollMs),
      INTERNAL_SERVICE_SECRET: secret,
      IDENTITY_URL: identity,
      INTERNAL_SERVICE_BODY_BIND: 'require',
      ...front,
    });
    await money.start();
    return money;
  }
  get lives(): boolean {
    return this.child !== null && this.child.exitCode === null && this.child.signalCode === null;
  }
  /** What the other part of the app sees. */
  get people(): MoneyDoor {
    return moneyDoor({ s2s: undefined, url: this.url, service: 'svc-personal-pay', secret: this.secret, timeoutMs: 20_000 });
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
    const end = () => void child.kill('SIGKILL');
    process.once('exit', end);
    child.once('exit', () => process.removeListener('exit', end));
    const ready = () =>
      child.exitCode === null
        ? fetch(`${this.url}/ready`, { signal: AbortSignal.timeout(5_000) }).then(
            (r) => String(r.status),
            () => 'nothing yet',
          )
        : `it ended: ${last}`;
    await until('svc-money to be ready', ready, { good: (said) => said === '200', seconds: 180 });
    // The other part of the app that pays from the same wallets. Whatever it promised stands here already.
    await this.people.carry({ rows: [], last: true });
  }
  /** As a power cut ends it. */
  async kill(): Promise<void> {
    const { child } = this;
    if (child === null || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((ready) => child.once('exit', ready));
    child.kill('SIGKILL');
    await gone;
  }
}
