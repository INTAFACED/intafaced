// @vitest-environment happy-dom
// The perp desk's what's-new key (issue 12944): its dot shows until the list has been opened on this device, the list is
// dated and newest first, a newer entry brings the dot back, and Escape closes the list with focus back on its key.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DeskNews } from './DeskNews';
import { markNewsSeen, NEWS_SEEN_KEY, newsUnseen, readNewsSeen } from './desk-news';
import { DESK_NEWS, deskNewsCopy, type DeskNewsEntry } from './news-copy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <div className="pd">
      <DeskNews open={open} setOpen={setOpen} />
    </div>
  );
}

const draw = () => act(() => root.render(<Harness />));
const key = () => host.querySelector<HTMLButtonElement>('[data-testid="perps-news-key"]')!;
const list = () => host.querySelector<HTMLElement>('[data-testid="perps-news"]');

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

describe('the what’s-new key', () => {
  it('shows its dot with nothing opened on this device, and says so to a screen reader', () => {
    draw();
    expect(key().classList.contains('has-dot')).toBe(true);
    expect(key().getAttribute('aria-label')).toBe('What’s new, unread');
    expect(key().getAttribute('aria-expanded')).toBe('false');
    expect(list()).toBeNull();
  });

  it('opens a dated list, newest first, notes the newest entry, and the dot goes and stays gone after a reload', () => {
    draw();
    act(() => key().click());
    const box = list()!;
    expect(box.getAttribute('role')).toBe('dialog');
    expect(key().getAttribute('aria-expanded')).toBe('true');
    expect(key().getAttribute('aria-controls')).toBe(box.id);
    expect(box.querySelector('h2')!.textContent).toBe('What’s new on the desk');
    const entries = [...box.querySelectorAll('li')];
    expect(entries.map((li) => li.getAttribute('data-testid'))).toEqual(DESK_NEWS.map((e) => `perps-news-${e.id}`));
    expect(entries[0]!.querySelector('time')!.getAttribute('dateTime')).toBe(DESK_NEWS[0]!.date);
    expect(entries[0]!.querySelector('time')!.textContent).toBe('Dec 4, 2026');
    expect(entries[0]!.querySelector('h3')!.textContent).toBe('The desk opens on its chart');
    expect(localStorage.getItem(NEWS_SEEN_KEY)).toBe(DESK_NEWS[0]!.id);
    expect(key().classList.contains('has-dot')).toBe(false);
    expect(key().getAttribute('aria-label')).toBe('What’s new');

    act(() => root.unmount());
    root = createRoot(host);
    draw();
    expect(key().classList.contains('has-dot')).toBe(false);
  });

  it('closes on Escape and puts focus back on its key', () => {
    draw();
    act(() => key().click());
    expect(document.activeElement).toBe(list());
    act(() => {
      list()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(key());
    expect(key().getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on a press outside it', () => {
    draw();
    act(() => key().click());
    act(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    });
    expect(list()).toBeNull();
  });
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

  it('the list is newest first, each entry dated and worded', () => {
    const dates = DESK_NEWS.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(DESK_NEWS.map((e) => e.id)).size).toBe(DESK_NEWS.length);
    for (const e of DESK_NEWS) {
      expect(Number.isNaN(Date.parse(`${e.date}T00:00:00Z`))).toBe(false);
      expect(deskNewsCopy.t(`${e.id} title`)).not.toBe(`${e.id} title`);
      expect(deskNewsCopy.t(`${e.id} body`)).not.toBe(`${e.id} body`);
    }
  });
});
