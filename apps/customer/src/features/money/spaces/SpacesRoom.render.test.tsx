// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BANK_TRANSFERS_CREATE } from '@intafaced/contracts/bank-transfers-2-procedures';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { ActionSpec } from '../components';
import type { Space } from '../client';

/**
 * A new space is funded from the Spaces page: a named space has its own Add money from Main and Move to Main, each the
 * one transfer between the two in the same asset.
 */

const USDC = asAssetId('USDC');
const OWNER = '99999999-9999-4999-8999-999999999999';
const MAIN = '11111111-1111-4111-8111-111111111111';
const RESERVE = '22222222-2222-4222-8222-222222222222';
const space = (id: string, kind: 'primary' | 'named', name: string, balance: string): Space => ({
  id,
  kind,
  name,
  assetId: USDC,
  balance,
  goalTarget: kind === 'named' ? '200' : null,
  lockedUntil: null,
  unlocksAt: null,
  unlockRequestedAt: null,
  billsPot: null,
  heldAt: null,
  ledgerAccount: {
    kind: 'available',
    assetId: USDC,
    ownerType: kind === 'primary' ? 'user' : 'subaccount',
    ownerId: kind === 'primary' ? OWNER : id,
  },
});
let spaces: Space[];

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../components', async (original) => ({
  ...(await original<typeof import('../components')>()),
  useSpaces: () => ({ resource: { status: 'ready', data: spaces }, reload: () => undefined }),
  useBankRecord: () => ({ resource: { status: 'ready', data: [] }, reload: () => undefined }),
}));
vi.mock('../holdings', async (original) => ({
  ...(await original<typeof import('../holdings')>()),
  useHoldings: () => ({ resource: { status: 'ready', data: { assets: ['USDC'] } }, reload: () => undefined }),
}));
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: OWNER, api: {} }),
}));
// The sections under the spaces read their own records; they are not what this test is about.
vi.mock('./IncomeSorter', () => ({ IncomeSorter: () => null }));
vi.mock('./InstantSavings', () => ({ InstantSavings: () => null }));
vi.mock('./SharedPots', () => ({ SharedPots: () => null }));
vi.mock('./SpaceInflows', () => ({ SpaceInflows: () => null }));
import { SpacesRoom } from './SpacesRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;

beforeEach(() => {
  spaces = [space(MAIN, 'primary', 'Main', '1000'), space(RESERVE, 'named', 'Margin reserve', '0')];
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

function render(search: string) {
  const opened: ActionSpec[] = [];
  root = createRoot(host);
  act(() => root!.render(<SpacesRoom open={(spec) => opened.push(spec)} search={search} />));
  return opened;
}
const buttons = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].filter((button) => button.textContent?.trim() === name);

describe('Spaces: moving money into and out of a named space', () => {
  // Catches: a named space whose actions move nothing into it, or a move sent the wrong way round between Main and the space (#14894); the actions are free markup and both ids are plain strings, so no type or schema holds either.
  it('on the space’s own page, Add money moves from Main into it and Move to Main moves it back', () => {
    const opened = render(`?space=${RESERVE}`);
    const page = host.querySelector('[data-testid="money-selected-space"]')!;
    const add = buttons(page, 'Add money');
    const back = buttons(page, 'Move to Main');
    expect(add).toHaveLength(1);
    expect(back).toHaveLength(1);

    act(() => add[0]!.click());
    act(() => back[0]!.click());
    expect(opened.map((spec) => spec.record)).toEqual([BANK_TRANSFERS_CREATE, BANK_TRANSFERS_CREATE]);
    const [into, out] = opened.map((spec) => spec.input({ amount: '200' }, 'request-1'));
    expect(into).toEqual({ fromSpaceId: MAIN, toSpaceId: RESERVE, amount: '200', transferId: 'request-1' });
    expect(out).toEqual({ fromSpaceId: RESERVE, toSpaceId: MAIN, amount: '200', transferId: 'request-1' });
    // Checked against the balances last read: Main holds 1,000, the new space holds nothing yet.
    expect(opened[0]!.validate!(into!)).toBeNull();
    expect(opened[1]!.validate!(out!)).not.toBeNull();
  });

  // Catches: the list row losing the moves or offering them on Main itself, a move from Main to Main that the bank refuses; the row's actions are free markup that no other test reads.
  it('in the list, a named space has both moves and Main has neither', () => {
    render('');
    const row = (id: string) => host.querySelector(`[data-space="${id}"]`)!;
    expect(buttons(row(RESERVE), 'Add money')).toHaveLength(1);
    expect(buttons(row(RESERVE), 'Move to Main')).toHaveLength(1);
    expect(buttons(row(MAIN), 'Add money')).toHaveLength(0);
    expect(buttons(row(MAIN), 'Move to Main')).toHaveLength(0);
  });
});
