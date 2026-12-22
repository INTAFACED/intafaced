// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legendRowsShown, PaneLabels } from './PaneLabels';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.unstubAllGlobals());

describe('the indicator panes’ labels', () => {
  // Catches: a long legend covers a quarter of the candles, or folds three rows into two and a key that take the same room; no type or other test ties the rows to the plot's height.
  it.each([
    { rows: 2, plot: 200, shown: 2 },
    { rows: 3, plot: 200, shown: 3 },
    { rows: 4, plot: 399, shown: 2 },
    { rows: 4, plot: 400, shown: 4 },
    { rows: 9, plot: 500, shown: 2 },
    { rows: 9, plot: undefined, shown: 9 },
  ])('$rows studies over a plot $plot high show $shown by name', ({ rows, plot, shown }) => {
    expect(legendRowsShown(rows, plot)).toBe(shown);
  });

  // Catches: the folded studies can't be read at all, or the count beside the plus is of every study instead of the ones left out; the fold's rule above says how many, not what the key does.
  it('a crowded legend names two studies and says how many more, and its key shows them all', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    const element = document.createElement('div');
    document.body.append(element);
    const root = createRoot(document.createElement('div'));
    const onPrice = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id, values: [], keys: <i /> }));
    await act(async () =>
      root.render(
        <PaneLabels element={element} heights={() => [300]} labels={[]} onPrice={onPrice} more={(count) => `+${count} indicators`} />,
      ),
    );
    const named = () => [...element.querySelectorAll('.st-pane-label-name')].map((el) => el.textContent);
    const more = element.querySelector<HTMLButtonElement>('[data-testid="study-price-more"]')!;
    expect([named(), more.textContent, more.getAttribute('aria-expanded')]).toEqual([['a', 'b'], '+3 indicators', 'false']);
    await act(async () => more.click());
    expect([named(), more.textContent, more.getAttribute('aria-expanded')]).toEqual([['a', 'b', 'c', 'd', 'e'], '+3 indicators', 'true']);
    await act(async () => root.unmount());
  });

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
