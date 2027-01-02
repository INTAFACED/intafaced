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
    agreeInto = vi.fn<GetPaidPart['agreeInto']>(async () => ({ done: into })),
    stopInto = vi.fn<GetPaidPart['stopInto']>(async () => ({ done: into })),
    pauseLinks = vi.fn<GetPaidPart['pauseLinks']>(async () => ({ done: into })),
    here = partial<Here>({
      engine: partial<GetPaidPart>({
        wallet: { read: () => open, watch: () => () => undefined },
        doing: still({ is: 'known' as const, value: null, at: 1 }),
        otherWallet,
        payInto,
        payIntoOurs,
        agreeInto,
        stopInto,
        pauseLinks,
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
    agreeInto,
    stopInto,
    pauseLinks,
    press: (words: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === words)?.click()),
  };
}

// Catches: a press that changes where the money goes before anybody has read what becomes of their links.
it('says what becomes of the open links before the wallet is asked, and stays as it was after a no', async () => {
  const { host, payInto, press } = draw({ wallet: OURS, own: false, seller: 'maya' }, OWN);
  expect(host.querySelector('code')?.textContent).toBe(OURS);
  await press('Use 0xaaaa…aaaa instead');
  expect(host.textContent).toContain(
    'for 24 more hours, and you can stop the change until then.After that, your 2 open links stop working and say so. New links pay the new wallet.',
  );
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

const next = { id: 'n', wallet: OWN, own: true, askedAt: '2027-01-02T10:05:00.000Z', counts: new Date(2027, 0, 3, 10, 5).toISOString() };
// Catches: a seller who can’t see where their sales are about to go, needs more than one press to stop it, or says yes with the wrong wallet.
it('a wallet that waits is named with its time, one press stops it, and only the wallet of now can agree', async () => {
  const waiting: PaidInto = { wallet: OURS, own: false, seller: 'maya', next };
  const { host, stopInto, agreeInto, otherWallet, press } = draw(waiting, OWN);
  expect([...host.querySelectorAll('code')].map((c) => c.textContent)).toEqual([OURS, OWN]);
  expect(host.textContent).toContain('From 3 Jan, 10:05');
  expect(host.textContent).not.toContain('instead');
  await press('Open 0x1111…1111 to use it now');
  expect([otherWallet.mock.calls.length, agreeInto.mock.calls.length]).toEqual([1, 0]);
  await press('Stop this change');
  expect(stopInto).toHaveBeenCalledWith(next);
  const now = draw(waiting, OURS);
  await now.press('Use it now');
  expect(now.agreeInto).toHaveBeenCalledWith(next);
});
it('links are paused and resumed with one press, also while another wallet waits', async () => {
  const on = draw({ wallet: OURS, own: false, seller: 'maya', next }, null);
  await on.press('Pause all my links');
  expect(on.pauseLinks).toHaveBeenCalledWith(true);
  const off = draw({ wallet: OURS, own: false, seller: 'maya', pausedAt: next.askedAt }, null);
  expect(off.host.textContent).toContain('Your links are paused. They take no payments until you resume them.');
  await off.press('Resume my links');
  expect(off.pauseLinks).toHaveBeenCalledWith(false);
});

// Catches: a seller with real money who is offered the wallet that no refund can leave, or who isn't told why there is no link yet.
it('with real money the wallet that the app made is no choice, and the page says what to do first', async () => {
  const before = draw({ wallet: OURS, own: false, seller: 'maya', ownOnly: true }, null);
  expect(before.host.textContent).toContain('Open a wallet of your own, such as MetaMask.');
  expect(before.host.textContent).not.toContain(OURS);
  await before.press('Use another wallet');
  expect(before.otherWallet).toHaveBeenCalledTimes(1);
  const set = draw({ wallet: OWN, own: true, seller: 'maya', ownOnly: true }, OWN);
  expect(set.host.textContent).toContain(OWN);
  expect(set.host.textContent).not.toContain('Use my INTAFACED wallet');
});
