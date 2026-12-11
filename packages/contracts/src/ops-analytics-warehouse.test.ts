import { describe, expect, it } from 'vitest';
import { assertAnalyticsReplicaRole } from './ops-analytics-warehouse.js';








describe('assertAnalyticsReplicaRole — connected user, not the raw URL user', () => {
  it('refuses a percent-encoded writer that decodes to a never-readonly fragment', () => {
    const result = assertAnalyticsReplicaRole('postgres://%61dmin_ro:x@h/db', 'readonly');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('admin_ro');
  });

  it('refuses the query user when it overrides the URL user', () => {
    const result = assertAnalyticsReplicaRole('postgres://analytics_ro:x@host/db?user=postgres', 'readonly');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('postgres');
  });

  it('accepts a query user that is a genuine read-only role', () => {
    expect(assertAnalyticsReplicaRole('postgres://admin:x@host/db?user=analytics_ro', 'readonly')).toEqual({
      ok: true,
      username: 'analytics_ro',
    });
  });

  it('refuses a comma host that postgres.js rewrites into the username', () => {
    const result = assertAnalyticsReplicaRole('postgres://post,XXgres_ro:pw@post,XX/db', 'readonly');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('postgres_ro');
  });
});
