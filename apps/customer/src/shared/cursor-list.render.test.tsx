// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from './api';
import { useCursorList, type ListState, type Page } from './cursor-list';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

type Row = { id: string };
const page = (ids: string[], nextCursor: string | null): ApiResult<Page<Row>> => ({
  ok: true,
  data: { items: ids.map((id) => ({ id })), nextCursor },
});
const failed: ApiResult<Page<Row>> = { ok: false, reason: 'error', message: 'no' };

describe('useCursorList', () => {
  it('reads the first page, appends the next without repeats, rereads quietly, and starts again on a new key', async () => {
    const asked: Array<string | undefined> = [];
    let answer = (cursor: string | undefined): ApiResult<Page<Row>> => (cursor ? page(['b', 'c'], null) : page(['a', 'b'], 'p2'));
    let list: { state: ListState<Row>; loadMore: () => void; reload: (quietly?: boolean) => void } | null = null;
    function Probe({ filter }: { filter: string }) {
      list = useCursorList<Row>(
        async (cursor) => {
          asked.push(cursor);
          return answer(cursor);
        },
        filter,
        (row) => row.id,
      );
      return null;
    }
    const ids = () => (list!.state.status === 'ready' ? list!.state.items.map((row) => row.id) : list!.state.status);
    await act(async () => root.render(<Probe filter="all" />));
    expect(ids()).toEqual(['a', 'b']);
    await act(async () => list!.loadMore());
    expect(ids()).toEqual(['a', 'b', 'c']);
    expect(asked).toEqual([undefined, 'p2']);
    // A quiet reread that fails keeps the rows.
    answer = () => failed;
    await act(async () => list!.reload(true));
    expect(ids()).toEqual(['a', 'b', 'c']);
    // A loud one says it failed.
    await act(async () => list!.reload());
    expect(ids()).toBe('failed');
    answer = () => page(['z'], null);
    await act(async () => root.render(<Probe filter="other" />));
    expect(ids()).toEqual(['z']);
  });
});
