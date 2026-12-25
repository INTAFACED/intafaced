// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { SheetIs } from './sheet.tsx';

vi.mock('./add.tsx', () => ({ AddMoney: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));

// Catches: closing a phone sheet changes the market filter underneath it (#18390).
it('absorbs a tap on the leaving panel but lets a drag catch it', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // Keep the exit in flight until the test releases the sheet.
  vi.spyOn(Element.prototype, 'animate').mockImplementation(() => ({ currentTime: 0, cancel() {} }) as Animation);
  const filter = document.createElement('button');
  const clicked = vi.fn();
  filter.onclick = clicked;
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(filter);
  const box = document.createElement('div');
  document.body.append(filter, box);
  const root = createRoot(box);
  const stay = vi.fn(() => true);
  try {
    act(() =>
      root.render(
        <SheetIs
          sheet={{ id: 1, page: { k: 'add' }, line: null, out: true }}
          at={0}
          z={0}
          top
          next={null}
          from={null}
          close={vi.fn()}
          stay={stay}
          gone={vi.fn()}
          under={() => null}
        />,
      ),
    );
    const sheet = box.querySelector('.sh')!;
    const touch = (type: string, clientY: number) => {
      const point = { clientX: 100, clientY };
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperties(event, { touches: { value: type === 'touchend' ? [] : [point] }, changedTouches: { value: [point] } });
      sheet.dispatchEvent(event);
      return event.defaultPrevented;
    };
    touch('touchstart', 100);
    expect(touch('touchend', 100)).toBe(true);
    expect(clicked).not.toHaveBeenCalled();
    expect(stay).not.toHaveBeenCalled();

    touch('touchstart', 100);
    expect(touch('touchmove', 40)).toBe(true);
    touch('touchend', 40);
    expect(stay).toHaveBeenCalledOnce();
    expect(clicked).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    box.remove();
    filter.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
