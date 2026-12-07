import { describe, expect, it } from 'vitest';
import { clearView, DEFAULT_VIEW, readView, viewKey, writeView, type ViewState, type ViewStorage } from './view-state';

function memory(initial: Record<string, string> = {}): ViewStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => void (data[key] = value),
    removeItem: (key) => void delete data[key],
  };
}
const throwing: ViewStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('quota');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

const saved: ViewState = {
  tab: 'favorites',
  chip: 'gainers',
  quote: 'USDC',
  status: 'all',
  sort: { columnId: 'spread', direction: 'asc' },
  density: 'compact',
};

describe('viewKey', () => {
  it('is per signed-in user, guest otherwise', () => {
    expect(viewKey('u1')).toBe('markets-view:u1');
    expect(viewKey(null)).toBe('markets-view:guest');
  });
});

describe('saved view', () => {
  it('round trips every field', () => {
    const storage = memory();
    expect(writeView(storage, viewKey('u1'), saved)).toBe(true);
    expect(readView(storage, viewKey('u1'))).toEqual(saved);
  });
  it('keeps users apart', () => {
    const storage = memory();
    writeView(storage, viewKey('u1'), saved);
    expect(readView(storage, viewKey('u2'))).toEqual(DEFAULT_VIEW);
  });
  it('falls back to the default on corrupt JSON', () => {
    expect(readView(memory({ k: '{not json' }), 'k')).toEqual(DEFAULT_VIEW);
    expect(readView(memory({ k: 'null' }), 'k')).toEqual(DEFAULT_VIEW);
    expect(readView(memory({ k: '42' }), 'k')).toEqual(DEFAULT_VIEW);
  });
  it('never throws when storage throws', () => {
    expect(readView(throwing, 'k')).toEqual(DEFAULT_VIEW);
    expect(writeView(throwing, 'k', saved)).toBe(false);
    expect(() => clearView(throwing, 'k')).not.toThrow();
  });
});
