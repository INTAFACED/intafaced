import { describe, expect, it } from 'vitest';
import type { ApiResult } from '../../shared/api';
import type { JournalLocks, JournalStorage } from '../../shared/minimal-original-journal';
import { createPayMutationGuard } from './pay-api';

const KEY = 'person:trade:one';
const STORED = `pay.unresolved:${KEY}`;
const RECORD = JSON.stringify({ status: 'uncertain', reference: 'confirmReceived' });
type Fault = 'read' | 'write' | 'silentWrite' | 'noStorage' | 'noLocks';

/** One device: its storage, the older storage it reads too, and the browser's locks. Each `tab()` is a page of its own. */
function device(fault?: Fault) {
  const values = new Map<string, string>();
  const older = new Map<string, string>();
  const held = new Set<string>();
  const storage = (map: Map<string, string>): JournalStorage => ({
    getItem: (key) => {
      if (fault === 'read') throw new Error('TEST read fault');
      return map.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (fault === 'write') throw new Error('TEST write fault');
      if (fault !== 'silentWrite') map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  });
  const locks = {
    request: async (name: string, _options: unknown, work: (lock: unknown) => unknown) => {
      if (held.has(name)) return work(null);
      held.add(name);
      try {
        return await work({ name });
      } finally {
        held.delete(name);
      }
    },
  } as JournalLocks;
  let sent = 0;
  const tab = () => {
    const guard = createPayMutationGuard(undefined, true, {
      durable: () => (fault === 'noStorage' ? undefined : storage(values)),
      legacy: () => storage(older),
      locks: () => (fault === 'noLocks' ? undefined : locks),
    });
    return {
      release: (answer: () => Promise<ApiResult<null>> = async () => ({ ok: true, data: null })) =>
        guard.run(
          KEY,
          () => {
            sent += 1;
            return answer();
          },
          'confirmReceived',
        ),
    };
  };
  return { values, older, tab, sent: () => sent };
}

describe('the record that stops a P2P release or payment from being sent twice', () => {
  // Catches: a release sent though the device could not keep its record, so a lost answer and a reload send it again.
  for (const fault of ['read', 'write', 'silentWrite', 'noStorage', 'noLocks'] as const)
    it(`sends nothing when the device cannot keep the record (${fault})`, async () => {
      const here = device(fault);
      expect(await here.tab().release()).toMatchObject({ ok: false, code: 'pay.recovery_journal_unavailable' });
      expect([here.sent(), here.values.size, here.older.size]).toEqual([0, 0, 0]);
    });

  // Catches: a record that can't be read, or an old one, treated as "nothing is open".
  for (const raw of ['pending', 'uncertain', '{broken', JSON.stringify({ status: 'uncertain', amount: '25' }), RECORD])
    it(`sends nothing over a record that is there and leaves it as it was: ${raw}`, async () => {
      const here = device();
      here.values.set(STORED, raw);
      expect(await here.tab().release()).toMatchObject({ ok: false });
      expect([here.sent(), here.values.get(STORED)]).toEqual([0, raw]);
    });

  it('sends nothing when the two storages disagree, and changes neither', async () => {
    const here = device();
    const other = JSON.stringify({ status: 'uncertain', reference: 'markPaid' });
    here.values.set(STORED, RECORD);
    here.older.set(STORED, other);
    expect(await here.tab().release()).toMatchObject({ ok: false, code: 'pay.recovery_journal_unavailable' });
    expect([here.sent(), here.values.get(STORED), here.older.get(STORED)]).toEqual([0, RECORD, other]);
  });

  it('refuses a second tab while the first still waits, then clears the record once the answer is known', async () => {
    const here = device();
    let answer!: (result: ApiResult<null>) => void;
    const first = here.tab().release(() => new Promise((resolve) => (answer = resolve)));
    await expect.poll(here.sent).toBe(1);
    expect(here.values.get(STORED)).toBe(RECORD);
    expect(await here.tab().release()).toMatchObject({ ok: false });
    expect(here.sent()).toBe(1);
    answer({ ok: true, data: null });
    expect(await first).toEqual({ ok: true, data: null });
    expect(here.values.has(STORED)).toBe(false);
  });

  it('keeps the record after a lost answer, so a reload cannot send it again', async () => {
    const here = device();
    const lost = await here.tab().release(async () => {
      throw new Error('TEST connection lost');
    });
    expect(lost).toMatchObject({ ok: false, reason: 'uncertain' });
    expect(here.values.get(STORED)).toBe(RECORD);
    expect(await here.tab().release()).toMatchObject({ ok: false, code: 'pay.operation_unresolved' });
    expect([here.sent(), here.values.get(STORED)]).toEqual([1, RECORD]);
  });

  it('a late answer never clears a record that another action has put there since', async () => {
    const here = device();
    const newer = JSON.stringify({ status: 'uncertain', reference: 'markPaid' });
    await here.tab().release(async () => {
      here.values.set(STORED, newer);
      return { ok: true, data: null };
    });
    expect(here.values.get(STORED)).toBe(newer);
  });
});
