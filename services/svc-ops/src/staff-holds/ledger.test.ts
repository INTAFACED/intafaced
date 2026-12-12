import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryLedger, formatAmount, parseAmount, recipes, userAvailable, userHold } from '@intafaced/ledger-client';
import { fakeLedgerDoor, type DoorCall } from '@intafaced/ledger-client/testing/ledger-door';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import { createStaffHoldLedger } from './ledger.js';

const SECRET = 'a-staff-hold-ledger-test-secret-long-enough';

describe('the staff hold ledger read by key', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks the txByKey door alone and answers who booked the key, never following on to txById', async () => {
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      paths.push(new URL(url).pathname);
      return Response.json({
        found: true,
        txId: 'tx-9',
        hash: 'h',
        postedAt: '2026-10-24T08:00:00.000Z',
        module: 'ops',
        reason: 'ops.hold.placed',
      });
    });
    const ledger = createStaffHoldLedger({ s2s: undefined, ledgerUrl: 'http://ledger.test', secret: SECRET })!;
    expect(await ledger.findByKey('ops:hold:9')).toEqual({ txId: 'tx-9', module: 'ops', reason: 'ops.hold.placed' });
    expect(paths).toEqual(['/trpc/txByKey']);
  });

  it('answers null only for an explicit not-found, and throws on anything unreadable', async () => {
    let body: unknown = { found: false };
    vi.stubGlobal('fetch', async () => Response.json(body));
    const ledger = createStaffHoldLedger({ s2s: undefined, ledgerUrl: 'http://ledger.test', secret: SECRET })!;
    expect(await ledger.findByKey('ops:hold:1')).toBeNull();
    body = { found: true, module: 'ops' };
    await expect(ledger.findByKey('ops:hold:1')).rejects.toThrow(/malformed/);
    body = {};
    await expect(ledger.findByKey('ops:hold:1')).rejects.toThrow(/malformed/);
  });

  it('is absent without a URL or a credential', () => {
    expect(createStaffHoldLedger({ s2s: undefined, secret: SECRET })).toBeUndefined();
    expect(createStaffHoldLedger({ s2s: undefined, ledgerUrl: 'http://ledger.test', secret: 'short' })).toBeUndefined();
  });
});

describe('the staff hold ledger post', () => {
  afterEach(() => vi.unstubAllGlobals());
  const CUSTOMER = '22222222-2222-4222-8222-222222222222';

  it('names the recipe and its inputs on the postRecipe door, signed as svc-ops; the ledger builds the post, once per key', async () => {
    const book = new MemoryLedger();
    await book.post(
      recipes.deposit({ userId: CUSTOMER, assetId: 'USD', amount: parseAmount('100'), rail: 'bank-sandbox', railRef: 'dep-1' }),
    );
    const calls: DoorCall[] = [];
    vi.stubGlobal('fetch', fakeLedgerDoor(book, SECRET, verifyServiceHeaders, calls));
    const ledger = createStaffHoldLedger({ s2s: undefined, ledgerUrl: 'http://ledger.test', secret: SECRET })!;
    const call = { recipe: 'staffHoldPlace', input: { holdNo: '9', userId: CUSTOMER, assetId: 'USD', amount: '40' } } as const;

    const tx = await ledger.postRecipe(call);
    expect(calls.map((c) => [c.path, c.service])).toEqual([['/trpc/postRecipe', 'svc-ops']]);
    expect(calls[0]!.body).toEqual(call);
    expect((await book.getTxByKey('ops:hold:9'))?.id).toBe(tx.id);
    expect(formatAmount((await book.balance(userAvailable(CUSTOMER, 'USD'))).amount)).toBe('60');
    expect(formatAmount((await book.balance(userHold(CUSTOMER, 'USD', 'ops:hold:9'))).amount)).toBe('40');

    expect((await ledger.postRecipe(call)).id).toBe(tx.id);
    expect(formatAmount((await book.balance(userAvailable(CUSTOMER, 'USD'))).amount)).toBe('60');
  });

  it('sends nothing for inputs the door would refuse', async () => {
    const paths: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      paths.push(new URL(url).pathname);
      return Response.json({});
    });
    const ledger = createStaffHoldLedger({ s2s: undefined, ledgerUrl: 'http://ledger.test', secret: SECRET })!;
    await expect(
      ledger.postRecipe({
        recipe: 'staffHoldConfirm',
        input: {
          holdNo: '9',
          userId: CUSTOMER,
          assetId: 'USD',
          amount: '30',
          heldRemaining: '40',
          attempt: '1',
          approvalId: 'a',
          confirmAccount: 'held',
        },
      }),
    ).rejects.toMatchObject({ code: 'ledger.recipe_input_invalid' });
    expect(paths).toEqual([]);
  });
});
