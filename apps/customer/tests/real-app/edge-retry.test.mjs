import { describe, expect, it } from 'vitest';
import { untilEdgeAnswers } from './edge-retry.mjs';

// A runner stall made Edge's identity read miss its cap, and J-cex-spot-17 #1's POST /api/v1/venue/preview
// was answered 503 edge.authority_unavailable (retry-after 1) twice; Edge forwarded nothing. Replayed below.
const REFUSED = { status: 503, body: { code: 'edge.authority_unavailable' }, retryAfter: '1' };
const { retryAfter: _, ...REFUSED_ANSWER } = REFUSED;
const PREVIEW = { status: 200, body: { value: { role: 'maker' } } };

/** A door that refuses `refusals` times, then answers `answer`; counts the sends and the waits. */
function door(refusals, answer = PREVIEW) {
  const seen = { sends: 0, waits: [] };
  return {
    seen,
    send: async () => (seen.sends++ < refusals ? REFUSED : answer),
    wait: async (ms) => {
      seen.waits.push(ms);
    },
  };
}

describe('untilEdgeAnswers', () => {
  it('sends the preview again after the refusal and returns its answer, as #14203 needed', async () => {
    const d = door(2);
    await expect(untilEdgeAnswers(d.send, { wait: d.wait })).resolves.toEqual(PREVIEW);
    expect(d.seen).toEqual({ sends: 3, waits: [1000, 1000] });
  });

  it('answers at once, with no wait, when Edge answers the first send', async () => {
    const d = door(0);
    await expect(untilEdgeAnswers(d.send, { wait: d.wait })).resolves.toEqual(PREVIEW);
    expect(d.seen).toEqual({ sends: 1, waits: [] });
  });

  it('returns the last refusal after four sends, so a real outage still fails the step', async () => {
    const d = door(99);
    await expect(untilEdgeAnswers(d.send, { wait: d.wait })).resolves.toEqual(REFUSED_ANSWER);
    expect(d.seen.sends).toBe(4);
  });

  it('never resends any other answer, a 503 with another code included', async () => {
    for (const other of [
      { status: 503, body: { code: 'trade.venue_busy' }, retryAfter: '1' },
      { status: 401, body: { code: 'auth.unauthorized' } },
      { status: 400, body: { code: 'edge.authority_unavailable' } },
    ]) {
      const d = door(0, other);
      await expect(untilEdgeAnswers(d.send, { wait: d.wait })).resolves.toEqual({ status: other.status, body: other.body });
      expect(d.seen.sends).toBe(1);
    }
  });

  it('waits the seconds Edge names, never more than five', async () => {
    let n = 0;
    const waits = [];
    const send = async () => (n++ === 0 ? { ...REFUSED, retryAfter: '30' } : PREVIEW);
    await untilEdgeAnswers(send, { wait: async (ms) => waits.push(ms) });
    expect(waits).toEqual([5000]);
  });
});
