import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { ReadOptions } from '@intafaced/address-reader';

type Once = NonNullable<ReadOptions['once']>;
/** What is kept of one reading that isn't over. */
export interface KeptReading {
  readonly once: Once;
  /** It arrived, so nothing of it stays. */
  over(): void;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS begun (reading TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS answers (reading TEXT NOT NULL, question TEXT NOT NULL, answer TEXT NOT NULL, PRIMARY KEY (reading, question)) STRICT;
`;
/**
 * Longer than svc-follow goes on with the same span (`GOES_ON_MS` in services/svc-follow/src/looks.ts). All answers of a reading end together: what
 * somebody holds is asked before their trades, and with only one of the two asked again a trade between them would look like one that is missing.
 */
const STAYS_MS = 30 * 60_000;
const nameOf = (question: string): string => createHash('sha256').update(question).digest('hex');

/**
 * The answers of a trader's past that is still being read. It takes minutes, and a new version of this program in the middle of it threw all of them
 * away. They are what the exchange tells everybody. Whose past somebody asked for stands here only as a number that nobody reads an address from, and
 * all of it goes as soon as the reading arrives, or after half an hour.
 */
export class ReadingFile {
  private readonly db: DatabaseSync;
  private readonly beginStmt: StatementSync;
  private readonly answerStmt: StatementSync;
  private readonly keepStmt: StatementSync;
  private readonly sweep: NodeJS.Timeout;
  private closed = false;

  constructor(
    path: string,
    private readonly clock: () => number = Date.now,
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(
      `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON; ${SCHEMA}`,
    );
    this.beginStmt = this.db.prepare('INSERT OR IGNORE INTO begun VALUES (?, ?)');
    this.answerStmt = this.db.prepare('SELECT answer FROM answers WHERE reading = ? AND question = ?');
    this.keepStmt = this.db.prepare('INSERT OR REPLACE INTO answers SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM begun WHERE reading = ?)');
    this.forgetOld();
    this.sweep = setInterval(() => this.forgetOld(), 60_000);
    this.sweep.unref();
  }

  /** The reading of this question, with what is there of it already. */
  begin(question: string): KeptReading {
    const reading = nameOf(question);
    this.forgetOld();
    this.beginStmt.run(reading, this.clock());
    const out = new Map<string, ReturnType<Once>>();
    return {
      once: (asked, ask) => {
        const name = nameOf(asked);
        const same = out.get(name);
        if (same) return same;
        const kept = this.answerStmt.get(reading, name);
        const answer = kept
          ? Promise.resolve(JSON.parse(String(kept.answer)))
          : ask().then((told) => {
              if (!this.closed) this.keepStmt.run(reading, name, JSON.stringify(told), reading);
              return told;
            });
        out.set(name, answer);
        answer.catch(() => out.delete(name));
        return answer;
      },
      over: () => this.forget('= ?', reading),
    };
  }

  close(): void {
    clearInterval(this.sweep);
    this.closed = true;
    this.db.close();
  }

  private forgetOld(): void {
    this.forget('IN (SELECT reading FROM begun WHERE at < ?)', this.clock() - STAYS_MS);
  }

  private forget(which: '= ?' | 'IN (SELECT reading FROM begun WHERE at < ?)', value: string | number): void {
    this.db.prepare(`DELETE FROM answers WHERE reading ${which}`).run(value);
    this.db.prepare(`DELETE FROM begun WHERE reading ${which}`).run(value);
  }
}
