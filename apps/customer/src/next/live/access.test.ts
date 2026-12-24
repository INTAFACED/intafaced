// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../../shared/api';
import { createAccess } from './access';

const OWNER = '0x00000000000000000000000000000000000000aa';
const settle = () => new Promise((go) => setTimeout(go, 20));

/** An exchange that answers everything at once, except what the test holds back: whether this tab may trade. */
function stand() {
  const waiting: { answer: (allowed: boolean) => void }[] = [];
  let agent = '';
  const rest = vi.fn((path: string, _schema: unknown, opts: { body?: { agentAddress?: string } } = {}) => {
    const ok = (data: unknown) => Promise.resolve({ ok: true, data });
    if (path === '/venue/status')
      return ok({ enabled: true, available: true, chainId: 1, tradesSignedBy: 'session_key', venue: { id: 'TEST' }, builder: null });
    if (path === '/venue/session')
      return new Promise((go) => {
        const answer = (allowed: boolean) => {
          const current = { sessionId: 's1', actionKey: 'k1', agentAddress: agent, validUntil: null, state: 'live' };
          go({ ok: true, data: { venueId: 'TEST', owner: OWNER, current: allowed ? current : null, asOf: '' } });
        };
        waiting.push({ answer });
      });
    if (path === '/venue/session/start') {
      agent =
        JSON.stringify(opts.body)
          .match(/0x[0-9a-f]{40}/gi)
          ?.find((one) => one !== OWNER) ?? '';
      const typedData = { domain: {}, types: {}, primaryType: 'Agent', message: {} };
      const signer = { role: 'owner', address: OWNER };
      const prepared = { venueId: 'TEST', signer, nonce: '1', venueClientOrderId: null, typedData, digest: `0x${'1'.repeat(64)}` };
      return ok({ actionKey: 'k1', reused: false, signed: false, lastOutcome: null, sessionId: 's1', prepared });
    }
    if (path.includes('submit')) return ok({ outcome: { definite: true, accepted: true, order: null } });
    return ok({ approved: true });
  });
  const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0x1' as const }));
  const watch = () => () => {};
  const access = createAccess(
    { userId: () => 'TEST person', api: () => ({ rest }) as unknown as ApiClient, watch },
    { address: () => OWNER, sign, watch },
  );
  const missing = () => {
    const now = access.now.read();
    return 'value' in now ? now.value.missing.map((one) => one.what) : null;
  };
  return { access, sign, waiting, missing };
}

describe('a permission that was just given', () => {
  // Catches: "Allow trading" back after the wallet signed, so that a second press signs again and replaces the session (#17263);
  // only the order of the answers does it, which no type sees and a browser walk meets only on a slow page.
  it.each([
    ['is not answered yet', null],
    ['is answered late, from before the exchange showed it', false],
  ])('is not asked for again when a look that began meanwhile %s', async (_, late) => {
    const { access, sign, waiting, missing } = stand();
    const first = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(1));
    waiting[0]!.answer(false);
    await first;
    expect(missing()).toEqual(['trading']);

    const pressed = access.allow('trading');
    await vi.waitFor(() => expect(waiting).toHaveLength(2));
    const look = access.look();
    await vi.waitFor(() => expect(waiting).toHaveLength(3));
    waiting[1]!.answer(true);
    expect(await pressed).toBeNull();
    expect(missing()).toEqual([]);

    if (late === null) return;
    waiting[2]!.answer(late);
    await look;
    await settle();
    expect(missing()).toEqual([]);
    expect(access.acting().session()?.live).toBeTruthy();
    expect(sign).toHaveBeenCalledTimes(1);
  });

  // Catches: a session that ended still shown as allowed, if a yes were kept against every later question.
  it('is asked for again once a later look says that it ended', async () => {
    const { access, waiting, missing } = stand();
    const answerNext = async (count: number, allowed: boolean) => {
      await vi.waitFor(() => expect(waiting).toHaveLength(count));
      waiting[count - 1]!.answer(allowed);
    };
    await Promise.all([access.look(), answerNext(1, false)]);
    await Promise.all([access.allow('trading'), answerNext(2, true)]);
    expect(missing()).toEqual([]);
    await Promise.all([access.look(), answerNext(3, false)]);
    expect(missing()).toEqual(['trading']);
  });
});
