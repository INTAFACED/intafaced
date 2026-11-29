import { afterEach, expect, it, vi } from 'vitest';

/**
 * A stand-in for postgres.js that keeps PostgreSQL's statement_timeout rule, without a clock: a statement that would
 * take longer than its connection's `statement_timeout` is cancelled with the server's own message. CREATE DATABASE
 * takes 6 s here, past the work clients' 5 s wait, as it does on a busy shared test server. Every other statement is
 * instant.
 */
const CREATE_DATABASE_TAKES_MS = 6_000;
const statements: Array<{ text: string; statementTimeout: number }> = [];

vi.mock('postgres', () => ({
  default: (_url: string, options: { connection: { statement_timeout: number } }) => {
    const statementTimeout = options.connection.statement_timeout;
    const run = (text: string) => {
      statements.push({ text, statementTimeout });
      const takes = text.startsWith('CREATE DATABASE') ? CREATE_DATABASE_TAKES_MS : 0;
      return takes > statementTimeout ? Promise.reject(new Error('canceling statement due to statement timeout')) : Promise.resolve([]);
    };
    const sql = Object.assign(
      (strings: TemplateStringsArray) => {
        statements.push({ text: strings.join('?'), statementTimeout });
        return Promise.resolve([{ db: 'pay_sim_fake_test', usr: 'TEST' }]);
      },
      {
        unsafe: run,
        end: async () => undefined,
      },
    );
    return sql;
  },
}));

const { SimulationDatabase } = await import('./database.js');
const { CREATE_DATABASE_MS } = await import('./safety.js');

afterEach(() => {
  statements.length = 0;
});

it('creates its own database when CREATE DATABASE outlasts the work clients’ 5 s statement wait', async () => {
  const database = new SimulationDatabase('postgres://test:test@localhost:5433/intafaced_test');
  await expect(database.open()).resolves.toBeDefined();

  const create = statements.find((s) => s.text.startsWith('CREATE DATABASE'));
  expect(create?.text).toBe(`CREATE DATABASE "${database.database}"`);
  expect(create?.statementTimeout).toBe(CREATE_DATABASE_MS);
  // The work inside the owned database keeps the 5 s statement wait.
  const work = statements.find((s) => s.text.startsWith('CREATE EXTENSION'));
  expect(work?.statementTimeout).toBe(5_000);

  await database.close();
  expect(statements.at(-1)?.text).toBe(`DROP DATABASE IF EXISTS "${database.database}" WITH (FORCE)`);
});
