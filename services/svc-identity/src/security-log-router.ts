import { router } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import { IDENTITY_SECURITY_LOG } from '@intafaced/contracts/identity-security-log-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { securityLog } from './auth/security-log.js';
import { codedRefusal } from './record-refusal.js';

export function createSecurityLogRouter(sql: Sql) {
  return router({
    securityLog: mountRecord(IDENTITY_SECURITY_LOG, ({ ctx, input }) => securityLog(sql, ctx.principal.userId, input.limit), codedRefusal),
  });
}
