import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { KycDocumentStore, MemoryKycDocumentStore } from './document-store.js';

const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function keyB64(): string {
  return randomBytes(32).toString('base64');
}

describe('PII access control — no free cross-user document read', () => {
  it('owner can decrypt own bytes; foreign owner cannot', async () => {
    const store = new MemoryKycDocumentStore(keyB64());
    const plain = Buffer.from('passport-scan-user-a');
    const meta = await store.put({ userId: USER_A, contentType: 'image/jpeg', bytes: plain });

    const own = await store.getFor(meta.id, { kind: 'owner', userId: USER_A });
    expect(own.bytes.equals(plain)).toBe(true);
    expect(own.meta.userId).toBe(USER_A);

    await expect(store.getFor(meta.id, { kind: 'owner', userId: USER_B })).rejects.toMatchObject({
      code: 'kyc_doc.not_found',
    });
  });

  it('KycDocumentStore.deleteFor: another user gets false and the row stays', async () => {
    const docId = '00000000-0000-4000-8000-000000000000';
    const calls: string[] = [];
    const sql = (async (strings: TemplateStringsArray) => {
      const text = strings.join(' ');
      calls.push(text);
      if (text.includes('DELETE')) return [{ id: docId }];
      if (text.includes('SELECT')) return [{ id: docId, user_id: USER_A }];
      return [];
    }) as Sql;
    const store = new KycDocumentStore(sql, undefined);

    await expect(store.deleteFor(docId, { kind: 'owner', userId: USER_B })).resolves.toBe(false);
    expect(calls.some((text) => text.includes('DELETE'))).toBe(false);
  });

  it('refuses put without a real key — no improvised encryption', async () => {
    const store = new MemoryKycDocumentStore('');
    await expect(store.put({ userId: USER_A, contentType: 'image/png', bytes: Buffer.from('x') })).rejects.toMatchObject({
      code: 'kyc_doc.key_missing',
    });
  });
});
