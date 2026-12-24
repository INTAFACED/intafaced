import { transaction, type Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { AuthError, type AuthService } from './auth-service.js';

const StatusRow = z.object({ status: z.string() });

export function installDisabledMintRefuse(auth: AuthService, sql: Sql): void {
  const orig = auth.createApiKey.bind(auth);
  auth.createApiKey = async (input) => {
    const check = async (q: Queryable, lock: boolean) => {
      const users = StatusRow.array().parse(
        lock
          ? await q`SELECT status FROM users WHERE id = ${input.userId} FOR UPDATE`
          : await q`SELECT status FROM users WHERE id = ${input.userId} LIMIT 1`,
      );
      const user = users[0];
      if (!user) throw new AuthError('User not found', 'auth.not_found');
      if (user.status !== 'active') throw new AuthError(`Account is ${user.status}`, 'auth.account_frozen');
    };
    if (input.executor) {
      await check(input.executor, true);
      return orig(input);
    }
    if (typeof sql.begin === 'function') {
      return transaction(
        sql,
        async (tx) => {
          await check(tx, true);
          return orig({ ...input, executor: tx });
        },
        { isolation: 'read committed' },
      );
    }
    await check(sql, false);
    return orig(input);
  };
}
