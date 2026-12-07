// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HISTORY_PROVENANCE, TRADE_HISTORY_BOOK_INTERVAL_UNSET } from '@intafaced/contracts/trade-history';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const world = vi.hoisted(() => ({
  answers: {} as Record<string, unknown>,
}));

vi.mock('../../session', () => ({
  useSession: () => ({
    userId: null,
    api: {
      rest: vi.fn(async (path: string) => {
        const value = world.answers[path];
        if (value && typeof value === 'object' && 'ok' in (value as Record<string, unknown>)) return value;
        return { ok: true, data: value };
      }),
    },
  }),
}));

import { DataDownloadsRoom } from './DataDownloadsRoom';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  world.answers = {};
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function mountAndFlush() {
  await act(async () => {
    root.render(<DataDownloadsRoom />);
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('DataDownloadsRoom (RC-cex-spot-05; J-cex-spot-15 #10)', () => {
  it('shows the honest book-unset notice when book snapshots interval is blank', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    world.answers = {
      '/history/datasets': {
        datasets: [
          {
            id,
            key: 'history:BTC/USDT:trades:2026-11-24',
            symbol: 'BTC/USDT',
            kind: 'trades',
            day: '2026-11-24',
            windowStart: '2026-11-24T00:00:00.000Z',
            windowEnd: '2026-11-25T00:00:00.000Z',
            schemaVersion: '1',
            format: 'ndjson',
            compression: 'gzip',
            rowCount: 10,
            byteLength: 512,
            sha256: 'c'.repeat(64),
            firstSequence: 1,
            lastSequence: 10,
            completenessPct: '100.00',
            gaps: [],
            provenance: HISTORY_PROVENANCE,
            generatedAt: '2026-11-24T00:05:00.000Z',
            supersededBy: null,
            corrections: [],
            downloadPath: `/api/v1/history/datasets/${id}/download`,
          },
        ],
        bookIntervalMs: null,
        bookSnapshotsStatus: 'unset',
        bookSnapshotsCode: TRADE_HISTORY_BOOK_INTERVAL_UNSET,
      },
      '/history/schemas': { provenance: HISTORY_PROVENANCE, schemas: [] },
    };
    await mountAndFlush();
    const note = host.querySelector('[data-testid="history-book-unset"]');
    expect(note).not.toBeNull();
    expect(note?.textContent).toContain(TRADE_HISTORY_BOOK_INTERVAL_UNSET);
  });
});
