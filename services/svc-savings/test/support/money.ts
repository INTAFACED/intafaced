import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { freePort, pretendIdentity, until, type PretendFrontDoor } from '@intafaced/feature-test-kit';
import { MONEY_OFF, MONEY_ON, MONEY_OPEN, moneyDoor, type MoneyDoor } from '@intafaced/money-contract';
import postgres from 'postgres';

const THERE = fileURLToPath(new URL('../../../svc-money', import.meta.url));

/** The real svc-money in a process of its own, on the same network and with a database of its own, as they stand beside each other on the beta. */
export class Money {
  private child: ChildProcess | null = null;
  private constructor(
    readonly url: string,
    readonly secret: string,
    private readonly door: PretendFrontDoor,
    private readonly env: Record<string, string>,
  ) {}
  /** What the service is told so that it asks here. */
  get settings(): Record<string, string> {
    return { SAVINGS_MONEY_URL: this.url, INTERNAL_SERVICE_SECRET: this.secret, INTERNAL_SERVICE_BODY_BIND: 'require' };
  }

  static async on(database: string, network: { url: string; token: string }, door: PretendFrontDoor, everyMs = 40): Promise<Money> {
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
    const [port, secret] = [await freePort(), randomBytes(32).toString('hex')];
    // Nobody has frozen anything, unless a test says so.
    const whoFroze = await pretendIdentity(secret);
    const money = new Money(`http://127.0.0.1:${port}`, secret, door, {
      APP_ENV: 'test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'fatal',
      HTTP_PORT: String(port),
      DATABASE_URL: own,
      MONEY_RPC_URL: network.url,
      MONEY_TOKEN: network.token,
      MONEY_ROOMS: 'get-paid,save',
      MONEY_POLL_MS: String(everyMs),
      INTERNAL_SERVICE_SECRET: secret,
      IDENTITY_URL: whoFroze.url,
      INTERNAL_SERVICE_BODY_BIND: 'require',
      ...door.settings,
    });
    await money.start();
    // The other part of the app that pays from the same wallets, and had promised nothing before.
    await money.shop.carry({ rows: [], last: true });
    return money;
  }
  /** What the other part of the app sees. */
  get shop(): MoneyDoor {
    return moneyDoor({ s2s: undefined, url: this.url, service: 'svc-get-paid', secret: this.secret, timeoutMs: 20_000 });
  }

  /** What a person presses in the app: whether anything may leave their wallet. */
  async lets(name: string, on: boolean): Promise<void> {
    const { method, path } = on ? MONEY_ON : MONEY_OFF;
    const answer = await fetch(this.url + path, {
      method,
      headers: { ...this.door.says(name), 'content-type': 'application/json' },
      body: '{}',
    });
    if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${await answer.text()}`);
  }
  /** When each amount was laid aside that can still go into this person's savings. */
  async forSavings(name: string): Promise<number[]> {
    const answer = await fetch(this.url + MONEY_OPEN.path, { headers: this.door.says(name), signal: AbortSignal.timeout(20_000) });
    if (!answer.ok) throw new Error(`${MONEY_OPEN.path} answered ${answer.status}: ${await answer.text()}`);
    return MONEY_OPEN.output.parse(await answer.json()).open.flatMap((one) => (one.room === 'save' ? [Date.parse(one.takenAt)] : []));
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
    await until('svc-money to be ready', ready, { good: (said) => said === '200', seconds: 60 });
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
