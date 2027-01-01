import { fork, type ChildProcess } from 'node:child_process';
import { z } from 'zod';
import { storyClock } from '../power.js';

const READY = z.object({ port: z.number() });

/** One of the test stand-ins as a process of its own. It keeps its book in a file, so it can lose its power at any moment. */
export class StandIn {
  private child: ChildProcess | null = null;
  private gone = Promise.resolve();
  /** Where it listens. It takes a free one itself, so nobody else can have taken it meanwhile. */
  private port = 0;
  constructor(
    private readonly what: {
      readonly name: string;
      readonly script: string;
      readonly env: Readonly<Record<string, string>>;
      readonly said: string[];
    },
  ) {}
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }
  get on(): boolean {
    return this.child !== null;
  }
  async start(): Promise<void> {
    if (this.child !== null) return;
    await this.gone;
    const { name, script, env, said } = this.what;
    const child = fork(script, [], {
      env: { PATH: process.env.PATH, NODE_NO_WARNINGS: '1', APP_ENV: 'test', ...storyClock(), ...env },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    child.stderr?.on('data', (part: Buffer) => void said.push(`${name}: ${part.toString()}`));
    this.child = child;
    child.once('exit', () => {
      if (this.child === child) this.child = null;
    });
    await new Promise<void>((ready, broken) => {
      child.once('message', (said) => ((this.port = READY.parse(said).port), ready()));
      child.once('exit', (code) => broken(new Error(`the ${name} ended with ${code}: ${said.slice(-3).join('')}`)));
    });
  }
  kill(): void {
    const { child } = this;
    this.child = null;
    if (child === null) return;
    // The next one opens the same file, so it begins only once this one has let go of it.
    this.gone = new Promise((done) => void child.once('exit', () => done()));
    child.kill('SIGKILL');
  }
  /** Only whoever started it can set its clock forward or arrange a fault. */
  async tell(what: Readonly<Record<string, unknown>>): Promise<void> {
    const { child } = this;
    if (child === null) return;
    await new Promise<void>((done) => {
      const over = (): void => (clearTimeout(most), child.off('exit', over), child.off('message', over), done());
      const most = setTimeout(over, 10_000);
      child.once('message', over);
      child.once('exit', over);
      child.send(what, (err) => void (err && over()));
    });
  }
}
