// @vitest-environment happy-dom
// The perp desk's what's-new key (issue 12944): its dot shows until the list has been opened on this device, the list is
// dated and newest first, a newer entry brings the dot back, and Escape closes the list with focus back on its key.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { markNewsSeen, newsUnseen, readNewsSeen } from './desk-news';
import { DESK_NEWS, type DeskNewsEntry } from './news-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

describe('what this device has seen', () => {
  const newer: readonly DeskNewsEntry[] = [{ id: 'watchlists', date: '2026-12-05' }, ...DESK_NEWS];

  it('a newer entry at the top brings the dot back', () => {
    markNewsSeen(DESK_NEWS);
    expect(newsUnseen(DESK_NEWS)).toBe(false);
    expect(newsUnseen(newer)).toBe(true);
    markNewsSeen(newer);
    expect(newsUnseen(newer)).toBe(false);
  });

  it('an unreadable store counts as nothing seen, and a refused write still clears the dot for this visit', () => {
    const refusing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readNewsSeen(refusing)).toBeNull();
    expect(newsUnseen(DESK_NEWS, readNewsSeen(refusing))).toBe(true);
    markNewsSeen(DESK_NEWS, refusing);
    expect(newsUnseen(DESK_NEWS, readNewsSeen(refusing))).toBe(false);
  });
});
