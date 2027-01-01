import { spawn, type ChildProcess } from 'node:child_process';
import { connect, createServer, type Server, type Socket } from 'node:net';
import { until } from '@intafaced/feature-test-kit';

/**
 * Where the power goes off. `any`: at the so-manieth thing that the service says to its database or to the network from now on. `commit`: only what
 * makes something it wrote last counts. `before`: the other side never hears it. `after`: it hears it, and the service never learns that it did.
 */
export interface Cut {
  readonly at: 'database' | 'commit' | 'network' | 'sending';
  readonly nth: number;
  readonly side: 'before' | 'after';
  /** The whole service is gone, or only its lines to the database are. */
  readonly what: 'service' | 'line';
}
export interface StationOptions {
  readonly name: string;
  /** The folder of the service, and what is started in it. */
  readonly folder: string;
  readonly command: readonly [string, ...string[]];
  readonly env: Readonly<Record<string, string>>;
  readonly database: string;
  /** Asked until it says 200. */
  readonly ready: string;
  readonly url: string;
}

/** Where one file says what time it is for a whole story (libfaketime), every process of it reads that. */
export const storyClock = (): Record<string, string | undefined> =>
  Object.fromEntries(
    ['LD_PRELOAD', 'FAKETIME_TIMESTAMP_FILE', 'FAKETIME_NO_CACHE', 'FAKETIME_DONT_FAKE_MONOTONIC', 'DONT_FAKE_MONOTONIC']
      .filter((name) => process.env.FAKETIME_TIMESTAMP_FILE !== undefined && process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  );

/**
 * One service as a process of its own, which can lose its power between any two of its steps. It is told nothing about that: the line to its database
 * goes through here, and whoever plays the network says when it was asked something.
 */
export class Station {
  starts = 0;
  readonly said: string[] = [];
  private child: ChildProcess | null = null;
  private line: Server | null = null;
  private readonly sockets = new Set<Socket>();
  private cut: (Cut & { left: number }) | null = null;

  constructor(private readonly options: StationOptions) {}
  /** The same after each start, so whoever asks it goes on finding it there. */
  get url(): string {
    return this.options.url;
  }
  get name(): string {
    return this.options.name;
  }

  /** Other settings, from its next start on. */
  sets(env: Readonly<Record<string, string>>): void {
    Object.assign(this.more, env);
  }
  private readonly more: Record<string, string> = {};

  get on(): boolean {
    return this.child !== null;
  }
  /** Whether the planned cut is still to come. */
  get waiting(): boolean {
    return this.cut !== null;
  }
  plan(cut: Cut | null): void {
    this.cut = cut === null ? null : { ...cut, left: cut.nth };
  }

  async start(): Promise<void> {
    if (this.child !== null) return;
    this.line ??= await this.openLine();
    const at = this.line.address();
    if (at === null || typeof at === 'string') throw new Error('the line to the database has no port');
    const { command, folder, env, name } = this.options;
    const database = Object.assign(new URL(this.options.database), { hostname: '127.0.0.1', port: String(at.port) }).href;
    const [program, ...words] = command;
    const child = spawn(program, words, {
      cwd: folder,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_COMPILE_CACHE: process.env.NODE_COMPILE_CACHE,
        ...storyClock(),
        ...env,
        ...this.more,
        HTTP_PORT: new URL(this.url).port,
        DATABASE_URL: database,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    this.starts++;
    const hear = (part: Buffer) => {
      this.said.push(part.toString());
      if (this.said.length > 200) this.said.splice(0, 100);
    };
    child.stdout?.on('data', hear);
    child.stderr?.on('data', hear);
    child.once('exit', () => {
      if (this.child === child) this.child = null;
    });
    await until(
      `${name} to be ready`,
      () =>
        this.child !== child
          ? -1
          : fetch(`${this.url}${this.options.ready}`, { signal: AbortSignal.timeout(5_000) }).then(
              (r) => r.status,
              () => 0,
            ),
      { good: (status) => status === 200 || status === -1, seconds: 60, everyMs: 15, told: () => this.said.slice(-10).join('') },
    );
    // It may lose its power while it starts: then it is started once more.
    if (this.child !== child && this.starts > 200) throw new Error(`${name} never starts:\n${this.said.slice(-10).join('')}`);
    if (this.child !== child) await this.start();
  }

  /** As a power cut ends it: at once, whatever it was doing. */
  kill(): void {
    const { child } = this;
    this.child = null;
    child?.kill('SIGKILL');
    for (const socket of this.sockets) socket.destroy();
  }
  async stop(): Promise<void> {
    this.plan(null);
    this.kill();
    const { line } = this;
    this.line = null;
    if (line !== null) await new Promise<void>((done) => line.close(() => done()));
  }

  /** The service does one of the things a cut can wait for. Answers what is to happen around it. */
  private meets(kinds: readonly Cut['at'][]): Cut | null {
    const { cut } = this;
    if (cut === null || !kinds.includes(cut.at) || --cut.left > 0) return null;
    this.cut = null;
    return cut;
  }
  private does(cut: Cut): void {
    if (cut.what === 'service') this.kill();
    else for (const socket of this.sockets) socket.destroy();
  }
  /** For whoever plays the network: call it before a question is answered. False: nobody hears the question. */
  asks(sends: boolean): boolean {
    const cut = this.meets(sends ? ['network', 'sending'] : ['network']);
    if (cut === null) return true;
    this.does({ ...cut, what: 'service' });
    return cut.side === 'after';
  }

  private async openLine(): Promise<Server> {
    const real = new URL(this.options.database);
    const line = createServer((client) => {
      const database = connect(Number(real.port), real.hostname);
      this.sockets.add(client);
      client.on('data', (said) => {
        const cut = this.meets(/\bcommit\b/i.test(said.toString('latin1')) ? ['database', 'commit'] : ['database']);
        if (cut === null) return void database.write(said);
        if (cut.side === 'after') database.write(said);
        this.does(cut);
      });
      database.on('data', (answer) => void (client.destroyed || client.write(answer)));
      // What was said before the end still gets there: only the answer is lost.
      client.on('error', () => undefined).on('close', () => (this.sockets.delete(client), database.end()));
      database.on('error', () => client.destroy()).on('close', () => client.destroy());
    });
    await new Promise<void>((ready) => line.listen(0, '127.0.0.1', ready));
    return line;
  }
}
