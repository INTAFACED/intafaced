// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { usePolled } from './use-polled';

type Reply = ReturnType<typeof usePolled<number>>;

let root: Root;
let host: HTMLDivElement;
const seen: Reply[] = [];
let rerender: (() => void) | null = null;

function Probe({ load, tick }: { load: () => Promise<ApiResult<number>>; tick: number }) {
  seen.push(usePolled(load, 'k', 60_000));
  return <span data-tick={tick} />;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  seen.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  rerender = null;
});

describe('usePolled', () => {
  it('hands back the same reply and reload until a read changes it', async () => {
    let value = 1;
    const load = () => Promise.resolve<ApiResult<number>>({ ok: true, data: value });
    let tick = 0;
    rerender = () => root.render(<Probe load={load} tick={++tick} />);
    await act(async () => rerender?.());
    const first = seen.at(-1)!;
    expect(first.data).toBe(1);

    act(() => rerender?.());
    const again = seen.at(-1)!;
    expect(again).toBe(first);
    expect(again.reload).toBe(first.reload);

    value = 2;
    await act(async () => first.reload());
    const after = seen.at(-1)!;
    expect(after.data).toBe(2);
    expect(after).not.toBe(first);
    expect(after.reload).toBe(first.reload);
  });
});
