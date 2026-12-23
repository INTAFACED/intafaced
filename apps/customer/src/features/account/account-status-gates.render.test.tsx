// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountStatus } from '@intafaced/contracts/identity-account-status';
import { TestSessionProvider } from '../session';
import { AccountStatusPanel } from './AccountStatus';
import type { LevelGate } from './desk/ladder';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const ACTIVE: AccountStatus = {
  state: 'active',
  reasonCode: null,
  since: null,
  restrictions: [],
  canStill: ['sign_in', 'trade', 'withdraw_to_address'],
  cannot: [],
};

function draw(status: AccountStatus, gates: readonly LevelGate[], held: string | null = null) {
  act(() =>
    root.render(
      <TestSessionProvider>
        <AccountStatusPanel resource={{ status: 'ready', data: status }} reload={() => {}} gates={gates} held={held} />
      </TestSessionProvider>,
    ),
  );
  const items = (id: string) => [...host.querySelectorAll(`[data-testid="${id}"] li`)].map((li) => li.textContent);
  return { can: items('account-status__can'), cannot: items('account-status__cannot'), waits: items('account-status__waits') };
}

describe('account status beside the verification level', () => {
  // Catches: "You can still: Trade, Start a send" and "You cannot: Nothing" beside "Basic unlocks Withdraw, Trade".
  it('an unverified account lists what its level holds back, never "You can still trade" and "You cannot: Nothing"', () => {
    const lists = draw(ACTIVE, [
      { action: 'trade', needs: 'Basic' },
      { action: 'withdraw_to_address', needs: 'Basic' },
    ]);
    expect(lists.can).toEqual(['Sign in']);
    expect(lists.cannot).toEqual([]);
    expect(lists.waits).toEqual([
      'TradeVerification level Basic unlocks it',
      'Start a send to a withdrawal addressVerification level Basic unlocks it',
    ]);
    expect(host.querySelector('[data-testid="account-status__state"]')?.textContent).toContain('some actions wait for your verification');
  });

  // Catches: Account leaves out the screens that refuse this person, or doesn't say which level they already have (#16621).
  it('someone at Basic reads the level they have, and each screen that waits with the level it needs', () => {
    const lists = draw(ACTIVE, [{ screen: 'spaces', needs: 'Full' }], 'You have Basic.');
    expect(lists.can).toEqual(['Sign in', 'Trade', 'Start a send to a withdrawal address']);
    expect(lists.waits).toEqual(['SpacesVerification level Full unlocks it']);
    expect(host.textContent).toContain('You have Basic.');
  });

  // Catches: one action shown twice, once held and once waiting for verification.
  it('a hold already listed under "You cannot" is not listed again as waiting for a level', () => {
    const lists = draw(
      {
        ...ACTIVE,
        state: 'restricted',
        canStill: ['sign_in', 'withdraw_to_address'],
        cannot: [{ action: 'trade', kind: 'capability_off' }],
      },
      [
        { action: 'trade', needs: 'Basic' },
        { action: 'withdraw_to_address', needs: 'Basic' },
      ],
    );
    expect(lists.cannot).toEqual(['Trade']);
    expect(lists.waits).toEqual(['Start a send to a withdrawal addressVerification level Basic unlocks it']);
    expect(lists.can).toEqual(['Sign in']);
  });
});
