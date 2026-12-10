// @vitest-environment happy-dom
// Issue 14896: an empty offer board was a dead end (no way to post, nowhere to fund), and Asset was a blank text box.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../app/beta-volt';
import { betaHidden } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import betaScreens from '../../app/beta-screens.json';
import type { PersonalPayApi } from './pay-api';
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

/** A pay client whose board has no offers at all, and the other reads the board makes answered empty. */
const payOf = (fake: Partial<PersonalPayApi>): PersonalPayApi => fake as PersonalPayApi;
const emptyPay = payOf({
  offerPage: async () => ({ ok: true as const, data: { offers: [], nextCursor: null } }),
  fiat: async () => ({ ok: true as const, data: [] }),
  methods: async () => ({ ok: true as const, data: [] }),
});

async function renderBoard() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<P2POffers pay={emptyPay} userId="a0000000-0000-4000-8000-000000000001" mine={false} />));
  return host;
}
/** The links the empty board's notice draws, with their words. */
const nextSteps = (page: HTMLElement) => {
  const notice = page.querySelector('section[aria-label="No offers match"]');
  expect(notice, 'the empty board notice').not.toBeNull();
  return [...notice!.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.textContent]);
};

describe('J-p2p empty offer board (issue 14896)', () => {
  // Catches: an empty board that offers no next step, a dead end for a trader with no counterparty (#14896); the notice's links are free markup, so no type, schema or lint asks for them.
  it('tells the trader what to do next: post an offer, deposit, or convert', async () => {
    expect(nextSteps(await renderBoard())).toEqual([
      ['/uc/ad/create', 'Post your own offer'],
      ['/wallet/venue', 'Deposit from your wallet'],
      ['/trade/convert', 'Convert what you hold'],
    ]);
  });

  // Catches: the beta dropping the posting link with no word on why, or a funding link to a room the beta hides (#14896: /uc/recharge is); beta-links.ts drops hidden links silently, so only a render with the beta's room list shows it.
  it('in the beta, where posting is off, names what posting waits for and keeps deposit and Convert, which the beta shows', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const page = await renderBoard();
    expect(page.textContent).toContain('Posting your own offer waits for a provider that encrypts your payment details.');
    expect(nextSteps(page).map(([href]) => href)).toEqual(['/wallet/venue', '/trade/convert']);
    expect(betaHidden('/wallet/venue')).toBe(false);
    expect(betaHidden('/trade/convert')).toBe(false);
  });

  // Catches: Asset back to a blank text box a first-time trader must know to fill with USDT (#14896); the filter's input type is markup, untouched by the BoardQuery schema.
  it('Asset offers USDT and USDC to pick, not a blank text box', async () => {
    const filters = (await renderBoard()).querySelector('[data-testid="pay-filters"]')!;
    const label = [...filters.querySelectorAll('label')].find((node) => node.textContent?.startsWith('Asset'));
    const picker = label?.querySelector('select');
    expect(picker, 'Asset is a picker').toBeTruthy();
    expect([...picker!.options].map((option) => option.value)).toEqual(['', 'USDT', 'USDC']);
  });
});
