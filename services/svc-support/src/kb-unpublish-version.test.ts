import { describe, expect, it } from 'vitest';
import { SupportService } from './support-service.js';

// An unpublished article answers null on get, whichever version is named.
describe('getKbArticle hides unpublished articles even when a version is named', () => {
  it('returns null for every version after unpublishKb', async () => {
    const svc = new SupportService();
    await svc.unpublishKb({ id: 'kb-account-access', baseRevision: 1 });

    expect(await svc.getKbArticle({ id: 'kb-account-access' })).toBeNull();
    expect(await svc.getKbArticle({ id: 'kb-account-access', version: 1 })).toBeNull();
    expect(await svc.getKbArticle({ id: 'kb-account-access', version: 2 })).toBeNull();
    expect(await svc.getKbArticle({ id: 'kb-account-access', version: 99 })).toBeNull();
  });

  it('still serves a named version of a published article, and refuses an unknown one', async () => {
    const svc = new SupportService();
    const v1 = await svc.getKbArticle({ id: 'kb-account-access', version: 1 });
    expect(v1?.id).toBe('kb-account-access');
    expect(v1?.version).toBe(1);
    await expect(svc.getKbArticle({ id: 'kb-account-access', version: 99 })).rejects.toMatchObject({
      code: 'support.kb_version_unknown',
    });
  });
});
