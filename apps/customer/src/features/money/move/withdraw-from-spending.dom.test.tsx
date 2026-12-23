// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';
import { MoveMoneySheet } from './MoveMoneySheet';

const OWNER = '0x1111111111111111111111111111111111111111';
const AT = '2026-12-13T00:00:00.000Z';
const TX = `0x${'ab'.repeat(32)}`;
type Asked = { moveId: string; amount: string; wallet: string; direction?: string; walletSignature: string; stepUpApprovalId: string };

function world(kept: Partial<Asked>[] = [], trading = '0') {
  const server = { approved: [] as { fields: Record<string, string> }[], asked: [] as Asked[], lose: 1, signed: [] as string[] };
  const move = (m: Partial<Asked>, status: 'opening' | 'sent') => ({
    id: m.moveId,
    direction: 'out',
    assetId: 'USDC',
    amount: m.amount,
    wallet: OWNER,
    status,
    partner: 'TEST partner bank',
    partnerRef: status === 'sent' ? 'ref-1' : null,
    partnerFee: '0',
    deliveryTx: status === 'sent' ? TX : null,
    depositTx: null,
    depositConfirmed: false,
    createdAt: AT,
    sentAt: status === 'sent' ? AT : null,
    depositAt: null,
  });
  const known: Record<string, (input: never) => unknown> = {
    'bank.spaces.list': () => [
      {
        id: 's1',
        kind: 'primary',
        assetId: 'USDC',
        balance: '1000',
        heldAt: { label: 'TEST partner bank', asOf: AT, figure: { state: 'known' } },
      },
    ],
    'bank.payYourself.summary': () => ({ partnerFee: '0', payIn: { unset: true }, realised: { unread: true }, credits: [] }),
    'bank.ownMoves.list': () => kept.map((m) => move(m, 'opening')),
    'bank.ownMoves.message': (input: { direction: string; moveId: string }) => ({ message: `${input.direction} ${input.moveId}` }),
    'identity.factorStatus': () => ({ authenticator: { on: true }, passkeys: { count: 0 } }),
    'identity.stepUp.begin': (input) => {
      server.approved.push(input);
      return { challengeId: '00000000-0000-4000-8000-0000000000c1', totp: true, webauthn: null };
    },
    'identity.stepUp.complete': () => ({ stepUpApprovalId: `approval-${server.approved.length}` }),
  };
  const api = {
    canWrite: () => true,
    call: async (record: { name: string }, input: never) => {
      if (record.name === 'bank.ownMoves.toWallet') {
        server.asked.push(input);
        if (server.lose-- > 0) return { ok: false, reason: 'uncertain', message: 'No answer arrived.' };
        return { ok: true, data: move(input, 'sent') };
      }
      return known[record.name]
        ? { ok: true, data: known[record.name]!(input) }
        : { ok: false, reason: 'error', message: `unread ${record.name}` };
    },
    rest: async (path: string) => {
      if (path === '/venue/status')
        return {
          ok: true,
          data: { enabled: true, available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } },
        };
      if (path === '/venue/account-summary') return { ok: true, data: { asOf: AT, value: { asset: 'USDC' } } };
      if (path === '/venue/balances')
        return {
          ok: true,
          data: { asOf: AT, value: [{ asset: 'USDC', free: trading, locked: '0', total: trading, withdrawable: trading }] },
        };
      return { ok: false, reason: 'error', message: `unread ${path}` };
    },
  };
  const sign = async (request: { kind: string; message: string }) => {
    server.signed.push(request.message);
    return { status: 'signed', signature: `0x${'cd'.repeat(65)}` };
  };
  return { server, api, sign };
}

async function open({ api, sign }: ReturnType<typeof world>, amount?: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const settle = () =>
    act(async () => {
      for (let turn = 0; turn < 60; turn++) await Promise.resolve();
    });
  await act(async () =>
    root.render(
      <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: 421614, guard: null, wallets: [], sign } as never}>
        <TestSessionProvider value={{ session: null, userId: 'TEST-user', api } as never}>
          <MoveMoneySheet start="withdraw" amount={amount} onClose={() => undefined} />
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
  await settle();
  const says = () => host.textContent ?? '';
  const press = async (name: RegExp) => {
    const button = [...host.querySelectorAll('button')].find((each) => name.test(each.textContent ?? ''));
    if (!button) throw new Error(`no button ${name}: ${says()}`);
    await act(async () => button.click());
    await settle();
  };
  const confirm = async () => {
    const field = host.querySelector<HTMLInputElement>('input[name="step-up-code"], [data-testid="step-up-confirm"] input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '123456');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(/^Confirm$/);
  };
  return { says, press, confirm, close: () => (act(() => root.unmount()), host.remove()) };
}

// Catches: "Withdrawable now 1,000" beside a Withdraw that can only take 0.00 from the trading account, and a lost answer
// asked again as a new withdrawal, which pays twice (#16243).
it('withdraws what is in Spending when trading holds nothing, and a lost answer is asked again as the same withdrawal', async () => {
  const w = world();
  const sheet = await open(w);
  expect(sheet.says()).toContain('1,000.00 available in your spending account');
  expect(sheet.says()).toContain('0x1111…1111');
  await sheet.press(/^100$/);
  await sheet.press(/^Withdraw 100(\.00)? USDC$/);
  await sheet.confirm();

  expect(sheet.says()).toContain('the same withdrawal is never sent twice');
  await sheet.press(/^Check again$/);
  expect(sheet.says()).toContain('Sent to your wallet');
  expect(sheet.says()).toContain('0x1111…1111');
  expect(w.server.asked).toHaveLength(2);
  expect(w.server.asked[1]).toEqual(w.server.asked[0]);
  expect(w.server.asked[0]).toMatchObject({ amount: '100', wallet: OWNER, direction: 'out', stepUpApprovalId: 'approval-1' });
  expect(w.server.approved[0]!.fields).toMatchObject({ direction: 'out', moveId: w.server.asked[0]!.moveId, amount: '100' });
  expect(w.server.signed).toEqual([`out ${w.server.asked[0]!.moveId}`]);
  sheet.close();
});

// Catches: a withdrawal whose tab closed before the answer, forgotten or offered only as a new one.
it('a withdrawal left without an answer is offered again under its own id', async () => {
  const id = '00000000-0000-4000-8000-000000000007';
  const w = world([{ moveId: id, amount: '40' }]);
  w.server.lose = 0;
  const sheet = await open(w);
  await sheet.press(/^Finish withdrawing 40(\.00)? USDC$/);
  await sheet.confirm();
  expect(w.server.asked).toEqual([expect.objectContaining({ moveId: id, amount: '40', direction: 'out' })]);
  expect(sheet.says()).toContain('Sent to your wallet');
  sheet.close();
});

// Catches: "withdraw 5" from the search window opening an empty form, taking from the account that holds nothing, or
// asking for a withdrawal before the person has pressed anything (intafaced#16664).
it('opened with an amount, it is filled in from the account that holds money, and nothing is asked for yet', async () => {
  const w = world();
  const sheet = await open(w, '5');
  expect(sheet.says()).toContain('1,000.00 available in your spending account');
  expect(sheet.says()).toMatch(/Withdraw 5(\.00)? USDC/);
  expect(w.server.approved).toEqual([]);
  expect(w.server.asked).toEqual([]);
  expect(w.server.signed).toEqual([]);
  sheet.close();
});

// Catches: the From list saying "Not known" for the trading account right after the sheet showed what it holds (#16857).
it('the From list shows the amount the sheet shows for each account', async () => {
  const sheet = await open(world([], '25'));
  expect(sheet.says()).toContain('25.00 available in your trading account');
  await sheet.press(/^Trading account/);
  expect(sheet.says()).toMatch(/Trading account25\.00 USDC(?!\d)/);
  expect(sheet.says()).toContain('Spending account1,000.00 USDC · At TEST partner bank');
  expect(sheet.says()).not.toContain('Not known');
  await sheet.press(/^Spending account/);
  expect(sheet.says()).toContain('1,000.00 available in your spending account');
  sheet.close();
});
