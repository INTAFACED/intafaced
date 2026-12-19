// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';

import { TestSessionProvider } from '../../session';
import { TestMoney } from './TestMoney';

const ADDRESS = '0x7a3e00000000000000000000000000000000c91e';
const arrived: { value: unknown[] } = { value: [] };
const asked: string[] = [];
const gift: { answer: unknown } = { answer: { ok: true, data: { gift: null } } };
const records: string[] = [];

const api = {
  call: async (record: { name: string }) => {
    records.push(record.name);
    return gift.answer;
  },
  rest: async (path: string, _schema: unknown, opts?: { query?: Record<string, string | undefined> }) => {
    if (path === '/venue/arrivals') {
      asked.push(opts?.query?.owner ?? '');
      return { ok: true, data: { venueId: 'hyperliquid', asOf: '2026-12-12T06:37:00.000Z', value: arrived.value } };
    }
    throw new Error(`unexpected ${path}`);
  },
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function shown() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: null, api }}>
        <TestMoney address={ADDRESS} api={api as never} />
      </TestSessionProvider>,
    ),
  );
  await act(async () => {});
  const stages = [...host.querySelectorAll('.app-track li')].map((li) => ({
    label: li.textContent,
    state: li.className || 'next',
    current: li.getAttribute('aria-current'),
  }));
  const text = host.textContent ?? '';
  const note = host.querySelector('[role="status"]')?.textContent ?? null;
  root.unmount();
  host.remove();
  return { stages, text, note };
}

const reported = (state: string, retrying = false) => {
  gift.answer = { ok: true, data: { gift: { state, retrying, at: '2026-12-13T08:00:00.000Z' } } };
};
const states = async () => (await shown()).stages.map((stage) => stage.state);

afterEach(() => {
  arrived.value = [];
  asked.length = 0;
  records.length = 0;
  gift.answer = { ok: true, data: { gift: null } };
});

describe('You’re in: the 25 USDC track reads each stage', () => {
  // Catches: the drawn Sent / Confirming / In bar missing from You're in, or claiming the money landed before the venue
  // lists it; the journeys read the heading, not the bar.
  it('keeps the first stage in progress until anything is read, then marks all three done once the venue lists it', async () => {
    const waiting = await shown();
    expect(asked).toEqual([ADDRESS]);
    expect(records).toEqual(['protocol.testGift.status']);
    expect(waiting.text).toContain('25 USDC is on its way to your trading account');
    expect(waiting.text).not.toMatch(/\btest\b/i);
    expect(waiting.stages).toEqual([
      { label: 'Sent', state: 'app-track--now', current: 'step' },
      { label: 'Confirming', state: 'next', current: null },
      { label: 'In your trading account', state: 'next', current: null },
    ]);
    expect(waiting.note).toBeNull();

    arrived.value = [
      { arrivalId: 'transfer:0x1', kind: 'transfer_in', asset: 'USDC-PERP', amount: '25', arrivedAt: '2026-12-12T06:37:00.000Z' },
    ];
    const landed = await shown();
    expect(landed.text).toContain('25 USDC is in your trading account');
    expect(landed.text).not.toMatch(/\btest\b/i);
    expect(landed.stages.map((stage) => stage.state)).toEqual(['app-track--done', 'app-track--done', 'app-track--done']);
    expect(landed.stages.some((stage) => stage.current)).toBe(false);
  });

  // Catches: Sent and Confirming drawn but never moved by a read: the track sat on Sent until the money landed, whatever
  // the beta box had done.
  it('moves through Sent and Confirming from the beta box’s reports', async () => {
    reported('queued');
    expect(await states()).toEqual(['app-track--now', 'next', 'next']);
    reported('sent');
    expect(await states()).toEqual(['app-track--done', 'app-track--now', 'next']);
    reported('accepted');
    expect(await states()).toEqual(['app-track--done', 'app-track--done', 'app-track--now']);
  });

  // Catches: a failed send left looking like it is on its way, or an unread send state passed off as a stage.
  it('says when the send failed or cannot be read, and claims no stage it did not read', async () => {
    reported('failed', true);
    const retrying = await shown();
    expect(retrying.stages.map((stage) => stage.state)).toEqual(['app-track--now', 'next', 'next']);
    expect(retrying.note).toBe('The send did not go through. It is tried again in a few minutes.');

    reported('failed', false);
    expect((await shown()).note).toBe('The send did not go through, and it is not tried again.');

    gift.answer = { ok: false, error: { kind: 'error', status: 503, message: 'down' } };
    const unread = await shown();
    expect(unread.stages.map((stage) => stage.state)).toEqual(['app-track--now', 'next', 'next']);
    expect(unread.note).toBe('Where the send stands cannot be read right now.');
  });
});
