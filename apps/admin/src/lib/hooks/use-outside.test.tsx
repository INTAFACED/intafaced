// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import {
  useBodyData,
  useBodyDataWatch,
  useCommittedRef,
  useEventListener,
  useFocusOnChange,
  useHydrated,
  useInterval,
  useLeaveSignal,
  useMounted,
  useTimeout,
} from './use-outside';
import { useKept } from './use-kept';
import { useLeaveGuard } from './use-leave-guard';
import { useKeptDraft } from './use-kept-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('timers', () => {
  it('runs the latest interval callback and stops on null; a timeout fires once', () => {
    const seen: string[] = [];
    function Probe({ label, ms }: { label: string; ms: number | null }) {
      useInterval(() => seen.push(label), ms);
      useTimeout(() => seen.push(`once:${label}`), ms === null ? null : 1500);
      return null;
    }
    act(() => root.render(<Probe label="a" ms={1000} />));
    act(() => vi.advanceTimersByTime(1000));
    act(() => root.render(<Probe label="b" ms={1000} />));
    act(() => vi.advanceTimersByTime(1000));
    act(() => root.render(<Probe label="c" ms={null} />));
    act(() => vi.advanceTimersByTime(5000));
    expect(seen).toEqual(['a', 'once:b', 'b']);
  });
});

describe('listeners and refs', () => {
  it('listens with the latest handler until unmount, and writes the committed value into a ref', () => {
    const heard: string[] = [];
    const ref = { current: '' };
    function Probe({ label }: { label: string }) {
      useEventListener(window, 'focus', () => heard.push(label));
      useCommittedRef(ref, label);
      return null;
    }
    act(() => root.render(<Probe label="a" />));
    expect(ref.current).toBe('a');
    act(() => root.render(<Probe label="b" />));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(heard).toEqual(['b']);
    expect(ref.current).toBe('b');
    act(() => root.unmount());
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(heard).toEqual(['b']);
    root = createRoot(host);
  });

  it('focuses on mount and again when the key changes', () => {
    function Probe({ prompt }: { prompt: string }) {
      const button = useRef<HTMLButtonElement>(null);
      useFocusOnChange(button, prompt);
      return (
        <>
          <button ref={button}>keep</button>
          <input />
        </>
      );
    }
    act(() => root.render(<Probe prompt="one" />));
    expect(document.activeElement?.textContent).toBe('keep');
    act(() => host.querySelector('input')!.focus());
    act(() => root.render(<Probe prompt="one" />));
    expect(document.activeElement?.tagName).toBe('INPUT');
    act(() => root.render(<Probe prompt="two" />));
    expect(document.activeElement?.textContent).toBe('keep');
  });

  it('marks the body while mounted and drops an undefined mark', () => {
    function Probe({ open }: { open: boolean }) {
      useBodyData({ crmView: 'enquiries', crmDetail: open ? 'open' : undefined });
      return null;
    }
    act(() => root.render(<Probe open />));
    expect(document.body.dataset).toMatchObject({ crmView: 'enquiries', crmDetail: 'open' });
    act(() => root.render(<Probe open={false} />));
    expect(document.body.dataset.crmDetail).toBeUndefined();
    act(() => root.unmount());
    expect(document.body.dataset.crmView).toBeUndefined();
    root = createRoot(host);
  });
});

describe('useKeptDraft', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  it('writes the draft, waits while paused, and clears it once nothing is left to keep', () => {
    function Probe({ note, paused }: { note: string | null; paused: boolean }) {
      useKeptDraft({ enquiryId: id, userId: 'founder', revision: 3, fields: note === null ? null : { note } }, paused, {
        record: null,
        base: null,
      });
      return null;
    }
    act(() => root.render(<Probe note="hello" paused={false} />));
    const stored = () => Object.keys(sessionStorage).filter((key) => sessionStorage.getItem(key)?.includes(id));
    expect(stored().length).toBeGreaterThan(0);
    act(() => root.render(<Probe note={null} paused />));
    expect(stored().length).toBeGreaterThan(0);
    act(() => root.render(<Probe note={null} paused={false} />));
    expect(stored()).toEqual([]);
  });
});

describe('life on screen', () => {
  it('is not hydrated in the server markup, and is in the browser', () => {
    function Probe() {
      return <span>{useHydrated() ? 'live' : 'connecting'}</span>;
    }
    expect(renderToString(<Probe />)).toContain('connecting');
    act(() => root.render(<Probe />));
    expect(host.textContent).toBe('live');
  });

  it('keeps a mounted flag and a leave signal that flip when the desk goes', () => {
    let mounted: { current: boolean } = { current: false };
    let leaving: () => AbortSignal | undefined = () => undefined;
    function Probe() {
      mounted = useMounted();
      leaving = useLeaveSignal();
      return null;
    }
    act(() => root.render(<Probe />));
    expect(mounted.current).toBe(true);
    const signal = leaving()!;
    expect(signal.aborted).toBe(false);
    act(() => root.unmount());
    expect(mounted.current).toBe(false);
    expect(signal.aborted).toBe(true);
    root = createRoot(host);
  });

  it('watches the named body marks only while active', async () => {
    const seen: string[] = [];
    function Probe({ active }: { active: boolean }) {
      useBodyDataWatch(['data-crm-view'], () => seen.push(document.body.dataset.crmView ?? '-'), active);
      return null;
    }
    act(() => root.render(<Probe active={false} />));
    expect(seen).toEqual([]);
    act(() => root.render(<Probe active />));
    expect(seen).toEqual(['-']);
    document.body.dataset.crmView = 'tasks';
    document.body.dataset.other = 'x';
    await act(async () => {
      await Promise.resolve();
    });
    expect(seen).toEqual(['-', 'tasks']);
    act(() => root.render(<Probe active={false} />));
    document.body.dataset.crmView = 'enquiries';
    await act(async () => {
      await Promise.resolve();
    });
    expect(seen).toEqual(['-', 'tasks']);
    delete document.body.dataset.crmView;
    delete document.body.dataset.other;
  });
});

describe('useKept', () => {
  it('shows the value while set and the last one while it is not', () => {
    function Probe({ value }: { value: string | null }) {
      return <span>{useKept(value) ?? 'none'}</span>;
    }
    act(() => root.render(<Probe value={null} />));
    expect(host.textContent).toBe('none');
    act(() => root.render(<Probe value="a" />));
    expect(host.textContent).toBe('a');
    act(() => root.render(<Probe value={null} />));
    expect(host.textContent).toBe('a');
    act(() => root.render(<Probe value="b" />));
    expect(host.textContent).toBe('b');
  });
});

describe('useLeaveGuard', () => {
  it('reports each change of the draft and withdraws it when the desk leaves', () => {
    const reports: string[] = [];
    const report = (dirty: boolean, pending: boolean) => reports.push(`${dirty}:${pending}`);
    function Probe({ dirty, pending }: { dirty: boolean; pending: boolean }) {
      useLeaveGuard(dirty, pending, report);
      return null;
    }
    act(() => root.render(<Probe dirty={false} pending={false} />));
    act(() => root.render(<Probe dirty pending={false} />));
    act(() => root.render(<Probe dirty pending={false} />));
    act(() => root.render(<Probe dirty pending />));
    act(() => root.unmount());
    expect(reports).toEqual(['false:false', 'true:false', 'true:true', 'false:false']);
    root = createRoot(host);
  });
});
