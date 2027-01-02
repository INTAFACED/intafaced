// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/known.ts';
import type { GetPaidPart, Morning, Offer, PaidInto } from '../../../plug/rooms/get-paid.ts';
import { HereIs, type Here } from './kit.tsx';
import { PaidIntoPage, PaidIntoRow } from './paid-into.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const OURS = `0x${'1'.repeat(40)}`,
  OWN = `0x${'a'.repeat(40)}`;
const offer = (more: Partial<Offer>): Offer => partial<Offer>({ state: 'open', paid: false, ...more });

function draw(into: PaidInto, open: string | null) {
  const host = document.createElement('div'),
    root = createRoot(host),
    otherWallet = vi.fn(),
    payInto = vi.fn<GetPaidPart['payInto']>(async () => ({ done: into })),
    payIntoOurs = vi.fn<GetPaidPart['payIntoOurs']>(async () => ({ done: into })),
    here = partial<Here>({
      engine: partial<GetPaidPart>({
        wallet: { read: () => open, watch: () => () => undefined },
        doing: still({ is: 'known' as const, value: null, at: 1 }),
        otherWallet,
        payInto,
        payIntoOurs,
      }),
      to: vi.fn(),
      Box: ({ children }) => <section>{children}</section>,
    }),
    // One that is paid, one that ended and one of the wallet before don't change any more.
    offers = [offer({}), offer({}), offer({ paid: true }), offer({ state: 'ended' }), offer({ moved: true })];
  act(() =>
    root.render(
      <HereIs.Provider value={here}>
        <PaidIntoPage into={into} morning={partial<Morning>({ offers })} />
      </HereIs.Provider>,
    ),
  );
  return {
    host,
    otherWallet,
    payInto,
    payIntoOurs,
    press: (words: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)?.click()),
  };
}

// Catches: a press that changes where the money goes before anybody has read what becomes of their links.
it('says what becomes of the open links before the wallet is asked, and stays as it was after a no', async () => {
  const { host, payInto, press } = draw({ wallet: OURS, own: false, seller: 'maya' }, OWN);
  expect(host.querySelector('code')?.textContent).toBe(OURS);
  await press('Use 0xaaaa…aaaa instead');
  expect(host.textContent).toContain('Your 2 open links stop working and say so. New links pay the new wallet.');
  await press('Keep this one');
  expect(payInto).not.toHaveBeenCalled();
  await press('Use 0xaaaa…aaaa instead');
  await press('Use 0xaaaa…aaaa');
  expect(payInto).toHaveBeenCalledTimes(1);
});
it('whoever is paid into their own wallet can go back, and is offered no wallet that is theirs already', async () => {
  const { host, payIntoOurs, otherWallet, press } = draw({ wallet: OWN, own: true, seller: 'maya' }, OWN.toUpperCase().replace('0X', '0x'));
  expect(host.textContent).not.toContain('instead');
  await press('Use another wallet');
  expect(otherWallet).toHaveBeenCalledTimes(1);
  await press('Use my INTAFACED wallet');
  await press('Use my INTAFACED wallet');
  expect(payIntoOurs).toHaveBeenCalledTimes(1);
});
it('the row names the wallet, and asks for one where there is none', () => {
  const words = (into: PaidInto) => {
    const host = document.createElement('div');
    act(() => createRoot(host).render(<PaidIntoRow into={into} press={vi.fn()} />));
    return host.querySelector('small')?.textContent;
  };
  expect(words({ wallet: OWN, own: true, seller: 'maya' })).toBe('Your own wallet, 0xaaaa…aaaa');
  expect(words({ wallet: null, own: false, seller: 'maya' })).toBe('Choose a wallet');
});
