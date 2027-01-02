// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../../base/known.ts';
import type { GetPaidPart, Shop, WebPart } from '../../../plug/rooms/get-paid.ts';
import { HereIs, type Here } from './kit.tsx';
import { WebPage } from './web.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const MINE = `0x${'a'.repeat(40)}`,
  OTHER = `0x${'1'.repeat(40)}`;

// Catches: a seller who copies somebody else's wallet into their shop, because nothing says that it isn't the one that is open here.
it.each([
  ['their own wallet', MINE, 'Pays your wallet that ends in AAAAAA.'],
  ['another one', OTHER, 'This pays your wallet that ends in 111111. Another one is open here.'],
])('a new shop says beside its key whom it pays: %s', async (_, wallet, says) => {
  const host = document.createElement('div'),
    shop = partial<Shop>({ id: 's', name: 'Corner', site: 'https://shop.example', wallet }),
    here = partial<Here>({
      engine: partial<GetPaidPart>({
        wallet: { read: () => MINE, watch: () => () => undefined },
        web: partial<WebPart>({
          orders: still({ is: 'known' as const, value: { orders: [] }, at: 1 }),
          shops: still({ is: 'known' as const, value: { shops: [] }, at: 1 }),
          connect: async () => ({ done: { shop, key: 'made-up', address: 'https://app.example' } }),
        }),
      }),
      Box: ({ children }) => <section>{children}</section>,
    });
  act(() =>
    createRoot(host).render(
      <HereIs.Provider value={here}>
        <WebPage />
      </HereIs.Provider>,
    ),
  );
  const write = (name: string, words: string) =>
    act(async () => {
      const field = host.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, words);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  await write('Shop name', 'Corner');
  await write('Shop address', 'https://shop.example');
  await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(host.textContent).toContain(wallet);
  expect(host.textContent).toContain(says);
});
