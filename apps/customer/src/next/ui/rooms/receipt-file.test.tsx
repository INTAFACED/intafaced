// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ReceiptFile } from './receipt-file.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Presses Save in this window, and gives back what stands under the button. */
async function pressed(): Promise<{ says: string; role: string | null }> {
  const host = document.createElement('div'),
    root = createRoot(host);
  act(() => root.render(<ReceiptFile get={async () => ({ done: { name: 'receipt-0a1b2c.pdf', pdf: 'JVBERg==' } })} />));
  await act(async () => host.querySelector('button')!.click());
  const line = host.querySelector('p'),
    is = { says: line?.textContent ?? '', role: line?.getAttribute('role') ?? null };
  expect(host.querySelector('button')!.disabled).toBe(false);
  act(() => root.unmount());
  return is;
}
const link = () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one');
  return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
};

it('hands the receipt to the till app, and says whether the phone has it', async () => {
  const byLink = link();
  let answer = 'saved';
  const keeper = {
    onmessage: null as ((said: { data: unknown }) => void) | null,
    postMessage: vi.fn(() => queueMicrotask(() => keeper.onmessage?.({ data: answer }))),
  };
  vi.stubGlobal('intafacedTill', {});
  vi.stubGlobal('intafacedReceipt', keeper);
  expect(await pressed()).toEqual({ says: 'Saved in Downloads.', role: 'status' });
  expect(keeper.postMessage).toHaveBeenCalledExactlyOnceWith('receipt-0a1b2c.pdf\nJVBERg==');
  answer = 'failed';
  expect(await pressed()).toEqual({ says: 'The receipt couldn’t be saved on this phone. Try again.', role: 'alert' });
  expect(byLink).not.toHaveBeenCalled();
});

it('says so in a till app that can’t save, and a browser saves it as before', async () => {
  const byLink = link();
  vi.stubGlobal('intafacedTill', {});
  expect((await pressed()).says).toContain('This app can’t save files.');
  expect(byLink).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  expect((await pressed()).says).toBe('');
  expect(byLink).toHaveBeenCalledOnce();
});
