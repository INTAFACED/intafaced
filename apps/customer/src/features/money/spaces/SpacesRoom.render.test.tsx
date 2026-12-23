// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BANK_TRANSFERS_CREATE } from '@intafaced/contracts/bank-transfers-2-procedures';
import { asAssetId } from '@intafaced/contracts/asset-id';
import type { ActionSpec } from '../components';
import type { Space } from '../client';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { SpacesRoom } from './SpacesRoom';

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
  act(() =>
    root!.render(
      <TestResourceProvider
        value={(_load, key) => {
          if (key.includes(':spaces.list:')) return { resource: { status: 'ready', data: spaces as never }, reload: () => undefined };
          if (key.endsWith(':holdings'))
            return { resource: { status: 'ready', data: { assets: ['USDC'] } as never }, reload: () => undefined };
          if (key.includes(':transfers.') || key.includes(':bank'))
            return { resource: { status: 'ready', data: [] as never }, reload: () => undefined };
          return { resource: { status: 'loading' }, reload: () => undefined };
        }}
      >
        <TestSessionProvider value={{ userId: OWNER, api: {} }}>
          <SpacesRoom open={(spec) => opened.push(spec)} search={search} />
        </TestSessionProvider>
      </TestResourceProvider>,
    ),
  );
  return opened;
}
const buttons = (scope: ParentNode, name: string) =>
  [...scope.querySelectorAll('button')].filter((button) => button.textContent?.trim() === name);

describe('Spaces: moving money into and out of a named space', () => {
  // Catches: a named space whose actions move nothing into it, or a move sent the wrong way round between Main and the space; the actions are free markup and both ids are plain strings, so no type or schema holds either.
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
    expect(opened[0]!.validate!(into!)).toBeNull();
    const amount = opened[0]!.fields![0]!.validate!;
    expect([amount('0'), amount('-1'), amount('1e3')]).not.toContain(null);
    expect(amount('200')).toBeNull();
    expect(opened[1]!.validate!(out!)).not.toBeNull();
  });

  // Catches: a locked space's money offered to the bank as a move; the lock is a plain date string, so no type holds it.
  it('a locked space is refused for being locked, before anything is sent', () => {
    spaces[1] = { ...spaces[1]!, balance: '500', lockedUntil: new Date(Date.now() + 86_400_000).toISOString() };
    const opened = render(`?space=${RESERVE}`);
    act(() => buttons(host.querySelector('[data-testid="money-selected-space"]')!, 'Move to Main')[0]!.click());
    expect(opened[0]!.validate!(opened[0]!.input({ amount: '200' }, 'request-1'))).toContain('locked');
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
