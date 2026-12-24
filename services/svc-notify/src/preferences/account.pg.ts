import type { Sql } from 'postgres';
import type { CommandLog } from './account.js';

export class PostgresCommandLog implements CommandLog {
  constructor(private readonly sql: Sql) {}

  async find(userId: string, procedure: string, clientRequestId: string): Promise<unknown | null> {
    const rows = await this.sql<{ result: unknown }[]>`
      SELECT result FROM notify.preference_commands
       WHERE user_id = ${userId} AND procedure = ${procedure} AND client_request_id = ${clientRequestId}
    `;
    return rows[0]?.result ?? null;
  }

  async put(userId: string, procedure: string, clientRequestId: string, result: unknown): Promise<void> {
    await this.sql`
      INSERT INTO notify.preference_commands (user_id, procedure, client_request_id, result)
      VALUES (${userId}, ${procedure}, ${clientRequestId}, ${this.sql.json(JSON.parse(JSON.stringify(result)))})
      ON CONFLICT (user_id, procedure, client_request_id) DO NOTHING
    `;
  }
}
