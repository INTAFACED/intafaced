import { z } from 'zod';
import { jsonText, type Db } from '../store/db.js';
import { weightOf, type Beside, type InfoRequest, type Reader, type Together } from './client.js';

/** After so long the answers of a look say too little about now. Then it is made anew. */
const KEPT_MS = 3_600_000;
const TOGETHER = 'together';

interface Whose {
  readonly address: string;
  readonly askedFrom: number | null;
}
/** What was asked together, and what came. */
const asked = z.array(z.tuple([z.string(), z.unknown()]));
/** The answers that have to be of one moment changed their questions meanwhile. */
class Other extends Error {}

const costOf = (request: InfoRequest | { readonly type: 'userDetails' }, answer: unknown): number =>
  request.type === 'userDetails' ? 40 : weightOf(request.type, Array.isArray(answer) ? answer.length : 0);

/**
 * Keeps every answer of the look that is going on, so that a process that takes it up again asks only what the one before had not asked yet.
 *
 * An answer counts once: the same question asked a second time waits for a second answer, because two that agree are proof only when the
 * exchange has given both. And nothing of one look ever counts in the next: they are kept by its number.
 */
export class Replay {
  private n = 0;
  private look = 0;
  private left = new Map<string, unknown[]>();

  constructor(
    private readonly db: Db,
    private readonly whose: Whose,
    /** Told what each answer had cost, so that the time that is left goes down as if it came now. */
    private readonly paid: (points: number) => void,
  ) {}

  /** From here on it is this look. `isResumed`: another process may have begun it. */
  async begin(look: number, isResumed: boolean): Promise<void> {
    this.look = look;
    this.left = new Map();
    this.n = 0;
    const { address, askedFrom } = this.whose;
    const { db } = this;
    if (isResumed) {
      const rows = await db`SELECT n, request, answer, saved_at, now() AS now FROM reading_answers
        WHERE address = ${address} AND asked_from_ms = ${askedFrom ?? -1} AND look = ${look} ORDER BY n`;
      const last = rows.at(-1);
      if (last !== undefined && Number(last.now) - Number(last.saved_at) < KEPT_MS) {
        for (const row of rows) {
          const answers = this.left.get(String(row.request)) ?? [];
          this.left.set(String(row.request), [...answers, JSON.parse(String(row.answer))]);
        }
        this.n = Number(last.n);
        return;
      }
    }
    await db`DELETE FROM reading_answers WHERE address = ${address} AND asked_from_ms = ${askedFrom ?? -1}`;
  }

  private async answered(key: string, ask: () => Promise<unknown>): Promise<{ readonly answer: unknown; readonly isKept: boolean }> {
    const kept = this.left.get(key);
    if (kept !== undefined && kept.length > 0) return { answer: kept.shift(), isKept: true };
    const answer = await ask();
    await this.keep(key, answer);
    return { answer, isKept: false };
  }
  private async keep(key: string, answer: unknown): Promise<void> {
    const { address, askedFrom } = this.whose;
    const { db } = this;
    await db`INSERT INTO reading_answers (address, asked_from_ms, look, n, request, answer, saved_at)
      VALUES (${address}, ${askedFrom ?? -1}, ${this.look}, ${++this.n}, ${key}, ${jsonText(answer)}, now())`;
  }

  over(venue: Reader & Together & Beside): Reader & Together & Beside {
    const kept = async (key: string, request: InfoRequest, ask: () => Promise<unknown>): Promise<unknown> => {
      const { answer, isKept } = await this.answered(key, ask);
      if (isKept) this.paid(costOf(request, answer));
      return answer;
    };
    return {
      info: (request, rows) => kept(JSON.stringify(request), request, () => venue.info(request, rows)),
      explorer: (request) => kept(JSON.stringify(request), request, () => venue.explorer(request)),
      together: async (points, work) => {
        const whole = this.left.get(TOGETHER)?.shift();
        if (whole !== undefined)
          try {
            const answers = new Map(asked.parse(whole));
            const say = async (request: InfoRequest): Promise<unknown> => {
              const key = JSON.stringify(request);
              if (!answers.has(key)) throw new Other();
              return answers.get(key);
            };
            const done = await work({ info: say, explorer: say });
            this.paid(points);
            return done;
          } catch (err) {
            if (!(err instanceof Other)) throw err;
          }
        const answers: [string, unknown][] = [];
        const done = await venue.together(points, (reader) => {
          const noted = async (request: InfoRequest, ask: () => Promise<unknown>): Promise<unknown> => {
            const answer = await ask();
            answers.push([JSON.stringify(request), answer]);
            return answer;
          };
          return work({
            info: (request, rows) => noted(request, () => reader.info(request, rows)),
            explorer: (request) => noted(request, () => reader.explorer(request)),
          });
        });
        // All of them or none: some of one moment and some of another would never fit together.
        await this.keep(TOGETHER, answers);
        return done;
      },
      appFile: (name) => venue.appFile(name),
      arbitrum: (method, params) => venue.arbitrum(method, params),
    };
  }
}
