import { describe, expect, it } from 'vitest';
import { confirmWithin, deskPace, WEIGHT_WINDOW_MS, weightWaitMs } from './venue-minute.mjs';

// Catches: a live teardown that closed the position but read the figure from before the close (#16024); no type or lint sees it.
const refused = (seconds) => ({
  refusal: { code: 'venue_down', detail: `info clearinghouseState not sent: the box's venue weight is spent for ${seconds} s more` },
});

/** A position record whose first read answers the open position, the next is refused for `seconds`, then the close shows. */
function readsUntilClosed(seconds, timeoutMs) {
  const answers = [
    { status: 200, body: 'open' },
    { status: 422, body: refused(seconds) },
    { status: 200, body: null },
  ];
  let at = 0;
  let last;
  for (const { status, body } of answers) {
    const wait = weightWaitMs(status, body);
    if (wait !== null) {
      at += wait;
      continue;
    }
    if (at > timeoutMs) break;
    last = body;
  }
  return last;
}

describe('the live venue minute', () => {
  it('a confirmation outlasts the longest refusal, so the close is read', () => {
    expect(readsUntilClosed(60, 30_000)).toBe('open');
    expect(readsUntilClosed(60, confirmWithin('hl-testnet', 30_000))).toBe(null);
  });

  it('a desk opened after another waits until the last one has left the window', async () => {
    const waited = [];
    let now = 5_000;
    const pace = deskPace('hl-testnet', { now: () => now, windowPassed: async (since) => waited.push(since) });
    await pace.ready();
    expect(waited).toEqual([]);
    pace.closed();
    now = 9_000;
    await pace.ready();
    expect(waited).toEqual([5_000]);
  });

  it('a replay and the simulator never wait longer', async () => {
    for (const kind of ['hl-recorded', 'on']) {
      const waited = [];
      const pace = deskPace(kind, { now: () => 1, windowPassed: async (since) => waited.push(since) });
      pace.closed();
      await pace.ready();
      expect(waited).toEqual([]);
      expect(confirmWithin(kind, 30_000)).toBe(30_000);
    }
  });

  it('only a spent minute, at most one window long, is waited out', () => {
    expect(weightWaitMs(422, refused(61))).toBe(WEIGHT_WINDOW_MS + 1_000);
    expect(weightWaitMs(422, refused(62))).toBe(null);
    expect(weightWaitMs(200, refused(3))).toBe(null);
    expect(weightWaitMs(422, { refusal: { code: 'venue_down', detail: 'info meta answered HTTP 500' } })).toBe(null);
  });
});
