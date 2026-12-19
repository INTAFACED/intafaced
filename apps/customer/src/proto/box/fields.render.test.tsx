// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { keepWord, setMine } from './mine';
import { demoSetPositions, getWorld } from './store';
import { back, boxClock, closeBox, getUi, leftOpen, openBox, setQuery } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function seed() {
  const w = getWorld();
  w.ready = true;
  w.coins = [
    { coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0.025', volume: '5000000' },
    { coin: 'ETH', name: 'Ethereum', perp: 'ETH-PERP', spot: 'ETH-USDC', last: '3000', change: '0.01', volume: '4000000' },
  ];
  w.positions = [];
  w.orders = [];
  w.cash = { spot: '2500', futures: '1500' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
}

describe('fields beside the search line', () => {
  let host: HTMLDivElement;
  let root: Root;
  const sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal('fetch', (url: string) => {
      sent.push(url);
      return new Promise(() => undefined);
    });
    seed();
    setMine({ recent: [], words: [], uses: {} });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
  });
  afterEach(() => {
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const doc = () => host.ownerDocument;
  const search = () => doc().querySelector<HTMLInputElement>('.bx-in input[role="combobox"]')!;
  const press = (key: string, more: KeyboardEventInit = {}) =>
    act(
      () =>
        void (doc().activeElement ?? search()).dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }),
        ),
    );
  const put = (text: string, el = doc().activeElement as HTMLInputElement) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
      el.setSelectionRange(text.length, text.length);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  const at = () => {
    const el = doc().activeElement as HTMLElement | null;
    return el === search() ? 'search' : (el?.dataset.field ?? el?.tagName ?? 'nothing');
  };
  const fields = () => [...doc().querySelectorAll<HTMLElement>('.bx-in [data-field]')].map((x) => x.dataset.field);
  const field = (id: string) => doc().querySelector<HTMLInputElement>(`.bx-in [data-field="${id}"]`)!;
  const marked = () => {
    const el = doc().activeElement as HTMLInputElement;
    return [el.selectionStart, el.selectionEnd];
  };
  const selected = () => doc().querySelector('#bx-list [aria-selected="true"]')?.textContent;
  const view = () => getUi().stack.at(-1)!;
  const orders = () => sent.filter((u) => u.includes('/__demo/'));
  const hint = () => doc().querySelector<HTMLButtonElement>('.bx-in [data-bx="tab"]');
  const ask = (text: string) => {
    act(() => openBox());
    put(text, search());
    act(() => search().setSelectionRange(text.length, text.length));
    expect(at()).toBe('search');
  };

  // Catches: an amount typed beside the search line coming back after the box closes, by the kept search, history or a left-open draft
  it('never keeps an amount typed beside the search line: empty again within 10 s and after 95 s, no draft offered, nothing sent', () => {
    const realNow = boxClock.now;
    let now = 1_000_000;
    boxClock.now = () => now;
    try {
      ask('buy btc');
      press('Tab');
      expect(at()).toBe('amount');
      put('50');
      expect(field('amount').value).toBe('50');
      act(() => closeBox());

      now += 5_000;
      act(() => openBox());
      expect(field('amount')?.value ?? '').toBe('');
      expect(leftOpen()).toBeNull();
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      act(() => closeBox());

      now += 95_000;
      act(() => openBox());
      expect(getUi().query).toBe('');
      press('ArrowUp');
      expect(getUi().query).toBe('buy btc');
      expect(field('amount')?.value ?? '').toBe('');
      expect(leftOpen()).toBeNull();
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      expect(orders()).toEqual([]);
    } finally {
      boxClock.now = realNow;
    }
  });

  // Catches: Tab leaving the row for another button, or Shift Tab not reaching the last field
  it('kb.app-2ec3a0bd0f: Tab goes to the first empty field of the chosen row, Shift Tab to the last, and nothing opens', () => {
    ask('buy bitcoin');
    expect(fields()).toEqual(['amount', 'unit']);
    press('Tab');
    expect(at()).toBe('amount');
    press('Tab', { shiftKey: true });
    press('Tab', { shiftKey: true });
    expect(at()).toBe('unit');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: the right key opening the action menu on a row that has fields
  it('kb.app-3bdad32a10: the right key at the end of the text goes to the first field, and inside the text only moves the cursor', () => {
    ask('buy bitcoin');
    act(() => search().setSelectionRange(2, 2));
    press('ArrowRight');
    expect(at()).toBe('search');
    act(() => search().setSelectionRange(11, 11));
    press('ArrowRight');
    expect(at()).toBe('amount');
    expect(getUi().menu).toBeNull();
  });

  // Catches: a way in that works once only
  it('kb.app-31f2f84169: right and Tab go to the first field each time, Shift Tab to the last', () => {
    ask('buy bitcoin');
    press('ArrowRight');
    expect(at()).toBe('amount');
    press('Tab', { shiftKey: true });
    expect(at()).toBe('search');
    press('Tab');
    expect(at()).toBe('amount');
    press('Tab', { shiftKey: true });
    press('Tab', { shiftKey: true });
    expect(at()).toBe('unit');
  });

  // Catches: the cursor lost past the first or last field, or the search text not marked
  it('kb.app-42b4e138e4: back from the first field marks the search text; Tab from the last returns to it, the right key stays', () => {
    ask('buy bitcoin');
    press('Tab');
    press('Tab', { shiftKey: true });
    expect([at(), marked()]).toEqual(['search', [0, 11]]);
    press('Tab', { shiftKey: true });
    press('ArrowRight');
    expect(at()).toBe('unit');
    press('Tab');
    expect([at(), marked()]).toEqual(['search', [0, 11]]);
  });

  // Catches: up and down moving the list under a field, or left and right stuck inside it
  it('kb.app-d9c688ae83: left and right go on past a field’s ends, and up and down leave the list alone', () => {
    ask('buy bitcoin');
    const row = selected();
    press('Tab');
    put('100');
    press('ArrowDown');
    press('ArrowUp');
    expect([at(), selected()]).toEqual(['amount', row]);
    act(() => field('amount').setSelectionRange(1, 1));
    press('ArrowRight');
    press('ArrowLeft');
    expect(at()).toBe('amount');
    act(() => field('amount').setSelectionRange(3, 3));
    press('ArrowRight');
    expect(at()).toBe('unit');
    press('ArrowLeft');
    expect(at()).toBe('amount');
    act(() => field('amount').setSelectionRange(0, 0));
    press('ArrowLeft');
    expect(at()).toBe('search');
  });

  // Catches: typing after coming back adding to the old amount (100 becoming 10050)
  it('kb.app-28a263c6fe: a field that gets the cursor has its text marked', () => {
    ask('buy bitcoin');
    press('Tab');
    put('100');
    press('Tab');
    press('Tab', { shiftKey: true });
    expect([at(), field('amount').value, marked()]).toEqual(['amount', '100', [0, 3]]);
  });

  // Catches: Enter doing nothing, or opening something, while a field is missing
  it('kb.app-9db69a0130: Enter goes to the first missing field; there it says what is missing; filled in, it runs the row', () => {
    ask('buy bitcoin');
    press('Tab', { shiftKey: true });
    press('Enter');
    expect(at()).toBe('amount');
    expect(getUi().toasts).toEqual([]);
    press('Enter');
    expect(at()).toBe('amount');
    expect(getUi().toasts.at(-1)).toMatchObject({ tone: 'error', sub: 'Type an amount first.' });
    put('100');
    press('Enter');
    expect(view()).toEqual({ v: 'review', spec: { form: 'trade', side: 'buy', coin: 'BTC', amount: '100', unit: 'usdc' } });
  });

  // Catches: Tab going to a field that is already filled
  it('kb.app-e5ecc5c6bc: from the search line: Tab the first empty one, or the first when all are filled; Enter the first missing one', () => {
    ask('conv');
    expect(fields()).toEqual(['from', 'to', 'amount']);
    press('Tab');
    expect(at()).toBe('from');
    press('ArrowDown');
    press('Tab', { shiftKey: true });
    press('Tab');
    expect(at()).toBe('to');
    press('Tab', { shiftKey: true });
    press('Tab', { shiftKey: true });
    press('Enter');
    expect(at()).toBe('to');
    press('ArrowDown');
    press('Tab');
    put('50');
    press('Tab');
    expect(at()).toBe('search');
    press('Tab');
    expect(at()).toBe('from');
  });

  // Catches: Esc in a field throwing the search away
  it('kb.app-221f6de940: Esc in a field returns to the search text, and with an empty search line it closes the window', () => {
    ask('buy bitcoin');
    press('Tab');
    press('Escape');
    expect([at(), marked(), getUi().open]).toEqual(['search', [0, 11], true]);
    act(() => setQuery(''));
    for (let i = 0; i < 12 && !fields().length; i += 1) press('ArrowDown');
    expect(getUi().query).toBe('');
    expect(fields()).toEqual(['from', 'amount']);
    press('Tab');
    expect(at()).toBe('from');
    press('Escape');
    expect(getUi().open).toBe(false);
  });

  // Catches: up and down in a choice moving the list, opening the choices, or running past the ends
  it('kb.app-0fdc683b8e: up and down step through a choice with its list closed, and stop at the ends', () => {
    ask('move');
    const row = selected();
    press('Tab');
    const seen = [field('from').textContent];
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp']) {
      press(key);
      seen.push(field('from').textContent);
    }
    expect(seen).toEqual(['From', 'Spot to Futures', 'Futures to Spot', 'Futures to Spot', 'Spot to Futures']);
    expect(doc().querySelector('.bx-choices')).toBeNull();
    expect(selected()).toBe(row);
  });

  // Catches: Enter opening the choices in place of going on, or letters doing nothing
  it('kb.app-67d2332132: Space or a letter opens the choices; Enter, left and right never do', () => {
    ask('conv');
    press('Tab');
    const list = () => doc().querySelectorAll('.bx-choices [role="option"]').length;
    press('ArrowRight');
    expect([at(), list()]).toEqual(['to', 0]);
    press('ArrowLeft');
    press('Enter');
    expect([at(), list()]).toEqual(['from', 0]);
    press(' ');
    expect(list()).toBe(3);
    press('Escape');
    expect([at(), list(), getUi().open]).toEqual(['from', 0, true]);
    press('e');
    expect(list()).toBe(1);
    press('Enter');
    expect([at(), list(), field('from').textContent]).toEqual(['from', 0, 'ETH']);
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: a fourth field, or Tab not coming round after the third
  it('kb.app-390db645ac: a row shows three fields at most, and Tab comes back to the search line after the last', () => {
    ask('conv');
    const seen = ['1', '2', '3', '4'].map(() => (press('Tab'), at()));
    expect(seen).toEqual(['from', 'to', 'amount', 'search']);
  });

  // Catches: one press of the right key jumping into a field while the kept text is still marked
  it('kb.app-06a01eb980: opened again with its text marked, the first right key only unmarks it', () => {
    ask('buy bitcoin');
    act(() => closeBox());
    act(() => openBox());
    expect([at(), marked()]).toEqual(['search', [0, 11]]);
    press('ArrowRight');
    expect(at()).toBe('search');
    act(() => search().setSelectionRange(11, 11));
    press('ArrowRight');
    expect(at()).toBe('amount');
  });

  // Catches: a short word and a space still opening the form over the list
  it('kb.app-3e307a8f9f: a short word and a space puts the cursor in the first empty field', () => {
    keepWord('gc', 'buy', 'coin:BTC');
    ask('gc');
    put('gc ');
    expect([at(), getUi().stack, getUi().query]).toEqual(['amount', [{ v: 'list' }], 'gc']);
  });

  // Catches: no hint, or a hint that does something else than Tab
  it('kb.app-32d8b5cd88 kb.app-9393d586b8: the Tab hint goes to the fields of a row that has them, and runs a row that has none', () => {
    ask('buy bitcoin');
    expect(hint()?.textContent).toContain('Tab');
    act(() => hint()!.click());
    expect(at()).toBe('amount');
    put('deposit', search());
    expect(fields()).toEqual([]);
    act(() => hint()!.click());
    expect(view()).toMatchObject({ v: 'form', spec: { form: 'deposit' } });
    expect(orders()).toEqual([]);
  });

  // Catches: a click before the rows arrive acting on an old row, or being lost
  it('kb.app-7155679996: a click on the Tab hint before the rows are there waits for them', () => {
    getWorld().ready = false;
    act(() => demoSetPositions([]));
    ask('deposit');
    act(() => hint()!.click());
    expect(view().v).toBe('list');
    getWorld().ready = true;
    act(() => demoSetPositions([]));
    expect(view()).toMatchObject({ v: 'form', spec: { form: 'deposit' } });
  });

  describe('money', () => {
    const fill = () => {
      ask('buy bitcoin');
      press('Tab');
      put('100');
    };

    // Catches: Enter in a filled field sending the order without its review
    it('Enter with every field filled opens the review and sends nothing, also when Enter is held or pressed again', () => {
      const before = JSON.stringify(getWorld().held);
      fill();
      press('Enter');
      press('Enter', { repeat: true });
      press('Enter');
      expect(view().v).toBe('review');
      expect(getUi().host.phase).toBe('idle');
      expect(orders()).toEqual([]);
      expect(JSON.stringify(getWorld().held)).toBe(before);
    });

    // Catches: the review's own key doing anything while the cursor is still in a field
    it('Command Enter or Control Enter in a field sends nothing and opens nothing', () => {
      fill();
      for (const key of [{ metaKey: true }, { ctrlKey: true }]) press('Enter', key);
      press('Tab');
      for (const key of [{ metaKey: true }, { ctrlKey: true }]) press('Enter', key);
      expect(getUi().stack).toEqual([{ v: 'list' }]);
      expect(orders()).toEqual([]);
    });

    // Catches: an amount nobody typed, left from another row, an earlier opening or a kept draft
    it('an amount always starts empty: on another row, and after the box was closed', () => {
      fill();
      act(() => setQuery('buy ethereum'));
      expect(field('amount').value).toBe('');
      act(() => setQuery('buy bitcoin'));
      expect(field('amount').value).toBe('');
      press('Tab');
      put('100', field('amount'));
      act(() => closeBox());
      act(() => openBox());
      expect(getUi().query).toBe('buy bitcoin');
      expect(field('amount').value).toBe('');
    });

    // Catches: a field reading an unclear number in its own way
    it('refuses an unclear amount in the field, and reads a clear one as the search line does', () => {
      ask('buy bitcoin');
      press('Tab');
      for (const unclear of ['1 000', '1,00,0', '0,100,5', '1.2.3', '10 20', '-5', 'all']) {
        put(unclear);
        press('Enter');
        expect([unclear, at(), getUi().stack.length]).toEqual([unclear, 'amount', 1]);
        expect(getUi().toasts.at(-1)?.sub).toContain(unclear);
        expect(field('amount').getAttribute('aria-invalid')).toBe('true');
      }
      put('0');
      press('Enter');
      expect(getUi().stack.length).toBe(1);
      put('$1,000.50');
      press('Enter');
      expect(view()).toMatchObject({ v: 'review', spec: { amount: '1000.5', unit: 'usdc' } });
    });

    // Catches: 100 USDC becoming 100 BTC by one press of the down key, or $5 read as 5 BTC
    it('changing what an amount is counted in empties it, and dollars are refused when it is counted in coins', () => {
      fill();
      press('Tab');
      press('ArrowDown');
      expect(field('unit').textContent).toBe('BTC');
      expect(field('amount').value).toBe('');
      press('Enter');
      expect(at()).toBe('amount');
      put('$5');
      press('Enter');
      expect(getUi().stack.length).toBe(1);
      put('0.01');
      press('Enter');
      expect(view()).toMatchObject({ v: 'review', spec: { amount: '0.01', unit: 'coin' } });
      act(() => back());
      expect(orders()).toEqual([]);
    });

    // Catches: converting a coin into itself, or an amount of one coin kept for another
    it('convert never offers the same coin twice, and a new From empties the amount', () => {
      ask('conv');
      press('Tab');
      press('ArrowDown');
      press('Tab');
      press(' ');
      expect([...doc().querySelectorAll('.bx-choices b')].map((x) => x.textContent)).toEqual(['BTC · Bitcoin', 'ETH · Ethereum']);
      press('Enter');
      press('Tab');
      put('50');
      press('Tab', { shiftKey: true });
      press('Tab', { shiftKey: true });
      press('ArrowDown');
      expect([field('from').textContent, field('to').textContent, field('amount').value]).toEqual(['BTC', 'To', '']);
      expect(orders()).toEqual([]);
    });
  });
});
