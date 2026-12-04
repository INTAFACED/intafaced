// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaneLabels } from './PaneLabels';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.unstubAllGlobals());

describe('the indicator panes’ labels', () => {
  it('watch the chart’s box with one observer, drawn again when it reports, never once a frame', async () => {
    const made: Array<() => void> = [];
    const observe = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(report: () => void) {
          made.push(report);
        }
        observe = observe;
        disconnect = vi.fn();
      },
    );
    const element = document.createElement('div');
    document.body.append(element);
    const heights = [300, 100];
    const root = createRoot(document.createElement('div'));
    const labels = [{ id: 'rsi', name: 'RSI 14', values: [{ name: 'RSI', text: '44.50' }] }];
    await act(async () => root.render(<PaneLabels element={element} heights={() => heights} labels={labels} />));
    const label = element.querySelector<HTMLElement>('.st-pane-label')!;
    expect(label.textContent).toBe('RSI 1444.50');
    expect(label.style.insetBlockStart).toBe('301px');

    heights[0] = 400;
    await act(async () => made[0]!());
    await act(async () => made[0]!());
    await act(async () => root.render(<PaneLabels element={element} heights={() => heights} labels={labels} />));
    expect(element.querySelector<HTMLElement>('.st-pane-label')!.style.insetBlockStart).toBe('401px');
    expect(made).toHaveLength(1);
    expect(observe).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });
});
