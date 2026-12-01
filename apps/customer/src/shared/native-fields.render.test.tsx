// @vitest-environment happy-dom
import { act, StrictMode, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useNativeFields } from './native-fields';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  host.remove();
});

function Form({ values }: { values: Record<string, string> | null }) {
  const box = useRef<HTMLDivElement>(null);
  useNativeFields(box, () => values);
  return (
    <div ref={box}>
      <input name="amount" defaultValue="" />
      <select name="asset" defaultValue="">
        <option value="" />
        <option value="TEST">TEST</option>
      </select>
    </div>
  );
}

describe('useNativeFields', () => {
  it('fills each field by name when shown, and blanks every field once the form leaves', () => {
    act(() => root.render(<Form values={{ amount: '12.5', asset: 'TEST' }} />));
    const amount = host.querySelector<HTMLInputElement>('input')!;
    const asset = host.querySelector<HTMLSelectElement>('select')!;
    expect(amount.value).toBe('12.5');
    expect(asset.value).toBe('TEST');
    act(() => root.unmount());
    expect(amount.value).toBe('');
    expect(asset.value).toBe('');
  });

  it('leaves the fields as they are when there are no values to give back', () => {
    act(() => root.render(<Form values={null} />));
    const amount = host.querySelector<HTMLInputElement>('input')!;
    amount.value = 'typed';
    act(() => root.render(<Form values={null} />));
    expect(amount.value).toBe('typed');
    act(() => root.unmount());
  });

  it('gives the values back after a development replay blanked them', () => {
    act(() =>
      root.render(
        <StrictMode>
          <Form values={{ amount: '7' }} />
        </StrictMode>,
      ),
    );
    expect(host.querySelector<HTMLInputElement>('input')!.value).toBe('7');
    act(() => root.unmount());
  });
});
