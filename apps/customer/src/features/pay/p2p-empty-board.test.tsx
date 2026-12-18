// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../app/beta-volt';
import { betaHidden } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import betaScreens from '../../app/beta-screens.json';
import type { PersonalPayApi } from './pay-api';
import { P2PBoard } from './p2p-board/Board';
import { P2POffers } from './P2POffers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  history.replaceState(null, '', '/p2p');
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

const unread = () => new Promise<never>(() => {});
const part = <T,>(fake: Partial<T>): T => fake as T;
const payOf = (fake: Partial<PersonalPayApi>): PersonalPayApi =>
  new Proxy(fake as PersonalPayApi, { get: (target, key) => Reflect.get(target, key) ?? unread });
const emptyPay = payOf({
  offerPage: async () => ({ ok: true as const, data: { offers: [], nextCursor: null } }),
  fiat: async () => ({ ok: true as const, data: [] }),
  methods: async () => ({ ok: true as const, data: [] }),
  guard: part<PersonalPayApi['guard']>({ status: () => null, restore: unread }),
});

const trader = 'a0000000-0000-4000-8000-000000000001';

async function render(page: ReactNode) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(page));
  return host;
}
async function renderBoard() {
  const page = await render(
    <>
      <P2PBoard pay={emptyPay} userId={trader} />
      <P2POffers pay={emptyPay} userId={trader} />
    </>,
  );
  expect(page.textContent, 'the empty board').toContain('No offers right now');
  const door = page.querySelector<HTMLButtonElement>('button[data-testid="p2p-verification"]');
  expect(door, 'the next steps the empty board used to list are one tap behind its Verification row').not.toBeNull();
  await act(async () => door!.click());
  return page;
}
const nextSteps = (page: HTMLElement) => {
  const steps = page.querySelector('[role="dialog"] [data-testid="p2p-moves"]');
  expect(steps, 'the next steps open on the board itself (project-state decision PR #4839)').not.toBeNull();
  const links = [...steps!.querySelectorAll('a')].map((a) => [a.getAttribute('href')!, a.textContent]);
  expect(
    links.filter(([href]) => betaHidden(href!)),
    'next steps to rooms the beta hides',
  ).toEqual([]);
  return links.filter(([href]) => href !== '/p2p/access');
};

describe('J-p2p empty offer board (issue 14896)', () => {
  // Catches: an empty board that offers no next step, a dead end for a trader with no counterparty; the notice's links are free markup, so no type, schema or lint asks for them.
  it('tells the trader what to do next: post an offer, deposit, or convert', async () => {
    expect(nextSteps(await renderBoard())).toEqual([
      ['/uc/ad/create', 'Post your own offer'],
      ['/wallet/venue', 'Deposit from your wallet'],
      ['/trade/convert', 'Convert what you hold'],
    ]);
  });

  // Catches: the Verification sheet closing itself under the trader when the offers arrive empty and the board changes layout; which subtree React keeps is not visible to a type or lint.
  it('keeps the Verification sheet open, with what was typed, when the offers arrive empty', async () => {
    let arrive = () => {};
    const offers = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const slowPay = payOf({
      offerPage: async () => {
        await offers;
        return { ok: true as const, data: { offers: [], nextCursor: null } };
      },
    });
    const page = await render(<P2PBoard pay={slowPay} userId={trader} />);
    expect(page.textContent).not.toContain('No offers right now');
    await act(async () => page.querySelector<HTMLButtonElement>('[data-testid="p2p-verification"]')!.click());
    const typed = page.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    typed.value = 'half typed';
    await act(async () => arrive());
    expect(page.textContent).toContain('No offers right now');
    expect(page.querySelector('[role="dialog"] input')).toBe(typed);
  });

  // Catches: the beta dropping the posting link with no word on why, or a funding link to a room the beta hides (/uc/recharge is one); beta-links.ts drops hidden links silently, so only a render with the beta's room list shows it.
  it('in the beta, where posting is off, names what posting waits for and keeps deposit and Convert, which the beta shows', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const page = await renderBoard();
    expect(page.textContent).toContain('Posting your own offer waits for a provider that encrypts your payment details.');
    expect(nextSteps(page).map(([href]) => href)).toEqual(['/wallet/venue', '/trade/convert']);
    expect(betaHidden('/wallet/venue')).toBe(false);
    expect(betaHidden('/trade/convert')).toBe(false);
  });

  // Catches: Asset as a blank text box a first-time trader must know to fill with USDT; the filter's input type is markup, untouched by the BoardQuery schema.
  it('Asset offers USDT and USDC to pick, not a blank text box', async () => {
    const filters = (await renderBoard()).querySelector('[data-testid="pay-filters"]')!;
    const label = [...filters.querySelectorAll('label')].find((node) => node.textContent?.startsWith('Asset'));
    const picker = label ? document.getElementById(label.htmlFor) : null;
    expect(picker, 'Asset is a picker').toBeTruthy();
    expect(picker?.tagName).toBe('SELECT');
    expect([...(picker as HTMLSelectElement).options].map((option) => option.value)).toEqual(['', 'USDT', 'USDC']);
  });

  // Catches: the drawn board's Asset pick opening an empty list or a blank box when no offer names a coin; the choices are built at render from the offers read, so no type or schema holds them.
  it('the drawn board offers USDC and USDT in its Asset list, not a blank text box', async () => {
    history.replaceState(null, '', '/p2p?side=sell');
    const page = await render(<P2PBoard pay={emptyPay} userId={trader} />);
    expect([...page.querySelectorAll('button')].map((one) => one.textContent)).toContain('Refresh');
    const row = page.querySelector<HTMLButtonElement>('[data-testid="p2p-verification"]')!;
    await act(async () => row.click());
    expect(page.querySelector('[role="dialog"]')?.textContent).toContain('Open a specific offer');
    await act(async () => page.querySelector<HTMLButtonElement>('[role="dialog"] [aria-label="Close"]')!.click());
    const pick = [...page.querySelectorAll<HTMLButtonElement>('[data-testid="pay-filters"] button')].find((one) =>
      one.textContent?.startsWith('Asset'),
    );
    await act(async () => pick!.click());
    const choices = [...page.querySelectorAll('[role="dialog"] li')].map((one) => one.textContent);
    expect(choices.slice(0, 3)).toEqual(['Any', 'USDC', 'USDT']);
  });
});
