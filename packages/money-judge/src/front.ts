import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { fieldOf } from '@intafaced/feature-kit';
import type { Dice } from '@intafaced/pretend-chain';
import type { Book } from './book.js';
import type { Human, People } from './people.js';
import type { Station } from './power.js';

/** What a person heard: an answer, a refusal with its reason, or nothing that says anything. */
export type Heard =
  { readonly is: 'yes'; readonly json: unknown } | { readonly is: 'no'; readonly code: string } | { readonly is: 'nothing' };
const NOTHING: Heard = { is: 'nothing' };
export interface Asked {
  readonly at?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  /** Is told once the service has answered, whether the person hears it or not. */
  readonly done?: (heard: Heard) => void;
}

/** Between people and one of our services, where a request can be late and an answer can get lost. */
export class Front {
  /** Requests that are still on their way: whoever sent them has long heard that nobody answers. */
  readonly late: (() => Promise<void>)[] = [];
  faults = true;
  calls = 0;
  constructor(
    private readonly prefix: string,
    private readonly parts: { readonly book: Book; readonly people: People; readonly dice: Dice; readonly stations: readonly Station[] },
  ) {}

  async ask(who: Human, record: ProcedureRecord, { at = {}, body, done = () => undefined }: Asked = {}): Promise<Heard> {
    const { dice, book } = this.parts;
    const [late, lost] = [this.faults && dice.chance(0.03), this.faults && dice.chance(0.05)];
    const writes = record.transport === 'http' && record.method === 'POST';
    if (late && writes) {
      this.late.push(async () => {
        book.say(`(late) ${who.key} ${record.name}`);
        done(await this.really(who, record, { at, body }));
      });
      return NOTHING;
    }
    const heard = await this.really(who, record, { at, body });
    done(heard);
    return lost && writes ? NOTHING : heard;
  }
  /** What was on its way gets there now. */
  async arrive(most = Infinity): Promise<void> {
    await Promise.all(this.late.splice(0, Math.min(most, this.late.length)).map((send) => send()));
  }

  private async really(who: Human, record: ProcedureRecord, { at = {}, body }: Asked): Promise<Heard> {
    if (record.transport !== 'http') throw new Error('not an http call');
    const { stations, people, dice, book } = this.parts;
    const station = dice.one(stations);
    if (!station.on) return NOTHING;
    this.calls++;
    const path = record.path.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(at[name] ?? ''));
    const post = record.method === 'POST';
    let status: number, text: string;
    try {
      const answer = await fetch(`${station.url}${path}`, {
        method: record.method,
        signal: AbortSignal.timeout(30_000),
        headers: { ...people.door.says(who.key), ...(post ? { 'content-type': 'application/json' } : {}) },
        ...(post ? { body: JSON.stringify(body ?? {}) } : {}),
      });
      [status, text] = [answer.status, await answer.text()];
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') book.complain('8 settles', `${record.name} hung for 30 seconds`);
      return NOTHING;
    }
    // Whoever asks about an id by its name gets it back: they learn nothing by that.
    book.reads(who, record.name, { answer: text, asked: `${path} ${JSON.stringify(body ?? '')}` });
    const json: unknown = JSON.parse(text);
    if (status === 200) return { is: 'yes', json };
    const code = codeIn(json);
    // Only a refusal that names its reason says something. What broke in the middle says nothing about what was done.
    return code === null || !code.startsWith(this.prefix) || code === `${this.prefix}.internal` ? NOTHING : { is: 'no', code };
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
