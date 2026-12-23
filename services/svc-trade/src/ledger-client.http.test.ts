import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryLedger, parseAmount, userAvailable, formatAmount, type PostRequest, provesPostNotCommitted } from '@intafaced/ledger-client';
import { rawFund } from '@intafaced/ledger-client/testing/raw-posts';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { createLedgerClient, LEDGER_CALL_DEADLINE_MS } from './ledger-client.js';

const USER = '00000000-0000-4000-8000-000000000001';
const SECRET = 'test-only-internal-service-secret-0123456789';

function ledgerDoorOver(ledger: MemoryLedger, calls: string[]) {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    calls.push(path);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (path === '/trpc/txByKey') {
      const tx = await ledger.getTxByKey(String(body.idempotencyKey));
      return json(
        tx
          ? { found: true, txId: tx.id, hash: tx.hash, postedAt: tx.postedAt.toISOString(), module: tx.module, reason: tx.reason }
          : { found: false },
      );
    }
    if (path === '/trpc/txById') {
      const tx = await ledger.getTx(String(body.txId));
      return json(
        tx
          ? {
              found: true,
              txId: tx.id,
              idempotencyKey: tx.idempotencyKey,
              hash: tx.hash,
              postedAt: tx.postedAt.toISOString(),
              module: tx.module,
              reason: tx.reason,
              entries: tx.entries.map((e) => ({
                accountId: e.accountId,
                assetId: e.assetId,
                direction: e.direction,
                amount: formatAmount(e.amount),
              })),
            }
          : { found: false },
      );
    }
    const posted = async (request: PostRequest, named: boolean) => {
      try {
        const tx = await ledger.post(request);
        return json({
          txId: tx.id,
          ...(named ? { idempotencyKey: tx.idempotencyKey, module: tx.module, reason: tx.reason } : {}),
          hash: tx.hash,
          postedAt: tx.postedAt.toISOString(),
          entries: tx.entries.map((e) => ({
            id: e.id,
            txId: e.txId,
            accountId: e.accountId,
            assetId: e.assetId,
            direction: e.direction,
            amount: formatAmount(e.amount),
            balanceAfter: formatAmount(e.balanceAfter),
          })),
        });
      } catch (err) {
        return json({ message: (err as Error).message, code: (err as { code?: string }).code }, 400);
      }
    };
    if (path === '/trpc/post') {
      const request = body as Omit<PostRequest, 'entries'> & {
        entries: Array<{ account: never; direction: 'debit' | 'credit'; amount: string }>;
      };
      return posted(
        {
          ...request,
          entries: request.entries.map((e) => ({ account: e.account, direction: e.direction, amount: parseAmount(e.amount) })),
        },
        false,
      );
    }
    if (path === '/trpc/postRecipe') {
      return posted(postRecipeRequest(body as PostRecipeCall).request, true);
    }
    return json({ message: `no route ${path}` }, 404);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('createLedgerClient.getTxByKey', () => {
  it('answers null for a key the ledger has not booked', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', ledgerDoorOver(new MemoryLedger(), calls));
    const client = createLedgerClient('http://ledger.test', SECRET, undefined);
    await expect(client.getTxByKey('order.release:never-booked:0')).resolves.toBeNull();
    expect(calls).toEqual(['/trpc/txByKey']);
  });

  it('answers the booked transaction for a key it has', async () => {
    const ledger = new MemoryLedger();
    const deposit = rawFund({ userId: USER, assetId: 'USDT', amount: parseAmount('10'), ref: 'k1' });
    const posted = await ledger.post(deposit);
    vi.stubGlobal('fetch', ledgerDoorOver(ledger, []));
    const client = createLedgerClient('http://ledger.test', SECRET, undefined);
    const tx = await client.getTxByKey(deposit.idempotencyKey);
    expect(tx?.id).toBe(posted.id);
    expect(tx?.idempotencyKey).toBe(deposit.idempotencyKey);
    expect(tx?.hash).toBe(posted.hash);
    expect(tx?.module).toBe(deposit.module);
    expect(tx?.reason).toBe(deposit.reason);
  });

  it('throws when txByKey returns an empty object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } })),
    );
    const client = createLedgerClient('http://ledger.test', SECRET, undefined);
    await expect(client.getTxByKey('order.hold:missing-shape')).rejects.toThrow(/malformed/);
  });
});

describe('createLedgerClient timeout', () => {
  it('aborts every ledger call and a timeout is unknown, never a refusal', async () => {
    expect(LEDGER_CALL_DEADLINE_MS).toBe(25_000);

    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
        if (!(init?.signal instanceof AbortSignal)) throw new Error('ledger call has no timeout signal');
        signals.push(init.signal);
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }),
    );
    const client = createLedgerClient('http://ledger.test', SECRET, undefined);
    const postErr = await client
      .postRecipe({ recipe: 'sweepFeesToRewards', input: { windowId: 'timeout', sourceModule: 'trade', assetId: 'USDT', amount: '1' } })
      .then(() => {
        throw new Error('post resolved');
      })
      .catch((err: unknown) => err);
    expect(postErr).toBeInstanceOf(DOMException);
    expect((postErr as DOMException).name).toBe('TimeoutError');
    expect(provesPostNotCommitted(postErr)).toBe(false);

    await expect(client.balance(userAvailable(USER, 'USDT'))).rejects.toMatchObject({ name: 'TimeoutError' });
    await expect(client.getTxByKey('order.hold:timeout')).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(signals).toHaveLength(9);
    expect(signals.every((signal) => signal.aborted === false)).toBe(true);
  });
});
