import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { fieldOf } from '@intafaced/feature-kit';
import type { Dice } from '@intafaced/pretend-chain';
import type { Book } from './book.js';
import type { Station } from './power.js';

/** What a person heard: an answer, a refusal with its reason, or nothing that says anything. */
export type Heard =
  { readonly is: 'yes'; readonly json: unknown } | { readonly is: 'no'; readonly code: string } | { readonly is: 'nothing' };
const NOTHING: Heard = { is: 'nothing' };
export interface Asked {
  readonly at?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  /** What stands behind the question mark. */
  readonly query?: Readonly<Record<string, string>>;
  /** Is told right before it gets to the service, which can be days after they pressed. Not at all if nobody is there. */
  readonly goes?: () => void;
  /** Is told once the service has answered, whether the person hears it or not. */
  readonly done?: (heard: Heard) => void | Promise<void>;
}

export interface Call {
  readonly method: string;
  readonly url: URL;
  readonly text: string;
}
/** Who speaks at this door, and how they prove it. */
export interface Speaks<Who> {
  /** How the codes of its refusals begin. */
  readonly prefix: string;
  readonly stations: readonly Station[];
  /** Refusals that say nothing about what was done: whoever hears one asks again. */
  readonly unsure?: readonly string[];
  proof(who: Who, call: Call): Readonly<Record<string, string>>;
  nameOf(who: Who): string;
  /** Everything it answers, before anybody makes sense of it. */
  reads?(who: Who, about: string, said: { readonly answer: string; readonly asked: string }): void;
}

/** Between whoever asks and one of our services, where a request can be late and an answer can get lost. */
export class Front<Who> {
  /** Requests that are still on their way: whoever sent them has long heard that nobody answers. */
  readonly late: (() => Promise<void>)[] = [];
  faults = true;
  calls = 0;
  constructor(
    private readonly town: { readonly book: Book; readonly dice: Dice },
    private readonly speaks: Speaks<Who>,
  ) {}

  async ask(who: Who, record: ProcedureRecord, { done = () => undefined, ...asked }: Asked = {}): Promise<Heard> {
    const { dice, book } = this.town;
    const [late, lost] = [this.faults && dice.chance(0.03), this.faults && dice.chance(0.05)];
    const writes = record.transport === 'http' && record.method === 'POST';
    if (late && writes) {
      this.late.push(async () => {
        book.say(`(late) ${this.speaks.nameOf(who)} ${record.name}`);
        await done(await this.really(who, record, asked));
      });
      return NOTHING;
    }
    const heard = await this.really(who, record, asked);
    await done(heard);
    return lost && writes ? NOTHING : heard;
  }
  /** What was on its way gets there now. */
  async arrive(most = Infinity): Promise<void> {
    await Promise.all(this.late.splice(0, Math.min(most, this.late.length)).map((send) => send()));
  }

  private async really(who: Who, record: ProcedureRecord, { at = {}, body, query = {}, goes }: Asked): Promise<Heard> {
    if (record.transport !== 'http') throw new Error('not an http call');
    const { dice, book } = this.town;
    const { prefix, stations, unsure = [] } = this.speaks;
    const station = dice.one(stations);
    if (!station.on) return NOTHING;
    this.calls++;
    const path = record.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(at[name] ?? ''));
    const [post, url] = [record.method === 'POST', new URL(path, station.url)];
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    const sent = post ? JSON.stringify(body ?? {}) : '';
    const [began, second] = [performance.now(), book.world.seconds];
    goes?.();
    let status: number, text: string;
    try {
      const answer = await fetch(url, {
        method: record.method,
        signal: AbortSignal.timeout(30_000),
        headers: {
          ...this.speaks.proof(who, { method: record.method, url, text: sent }),
          ...(post ? { 'content-type': 'application/json' } : {}),
        },
        ...(post ? { body: sent } : {}),
      });
      [status, text] = [answer.status, await answer.text()];
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') book.complain('7 settles', `${record.name} hung for 30 seconds`);
      return NOTHING;
    }
    // Whoever asks about an id by its name gets it back: they learn nothing by that.
    this.speaks.reads?.(who, record.name, { answer: text, asked: `${path} ${sent}` });
    const json: unknown = JSON.parse(text);
    if (status === 200) return { is: 'yes', json };
    const code = codeIn(json);
    // What one of our services signs for another holds for a minute, and what says who somebody is for a few. Where a day went by in between, it was old
    // before it got there.
    const isOld = /\.(service_only|sign_in)$/.test(code ?? '') && book.world.seconds - second > (performance.now() - began) / 1000 + 20;
    if (isOld) return NOTHING;
    // Only a refusal that names its reason says something. What broke in the middle says nothing about what was done.
    return code === null || !code.startsWith(prefix) || code === `${prefix}.internal` || unsure.includes(code)
      ? NOTHING
      : { is: 'no', code };
  }
}

function codeIn(json: unknown): string | null {
  for (const path of [['code'], ['error', 'code'], ['error', 'data', 'code'], ['error', 'message']]) {
    let at = json;
    for (const name of path) at = fieldOf(at, name);
    if (typeof at === 'string' && at.includes('.')) return at;
  }
  return null;
}
