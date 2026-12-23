import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { standing } from './standing';
import { movingPart, type VenueRead, type WithdrawalsRead } from './standing-data';
import { whereCopy } from './where-it-sits-copy';
import { MovingNow } from './WhereSide';
import { venueWithdrawalLines } from './activity-sources';
import { WhereTiles } from './WhereTiles';
import { walletTokens } from './where-it-sits';

const AS_OF = '2026-12-13T01:40:00.000Z';
const OWNER = '0x00000000000000000000000000000000000000aa';
const PRICES = { published: true, source: 'TEST prices', asOf: AS_OF, test: true, prices: [{ asset: 'USDC', usd: '1' }] } as never;
const VENUE: VenueRead = { asOf: AS_OF, rows: [], vaults: { read: false, notOffered: false }, staking: { read: false, detail: '' } };
const HELD_BACK: WithdrawalsRead = {
  asOf: AS_OF,
  value: [
    {
      nonce: '1765589980000',
      asset: 'USDC-PERP',
      amount: '12.49',
      destination: OWNER,
      status: 'pending',
      fee: { known: false },
      networkFee: { known: false },
      askedAt: AS_OF,
    },
  ],
};
const PAID: WithdrawalsRead = { asOf: AS_OF, value: [{ ...HELD_BACK.value[0]!, status: 'done' }] };

function totalOf(withdrawals: WithdrawalsRead | null) {
  const moving = movingPart({ data: withdrawals, failure: null });
  return standing(
    [
      { id: 'wallet', label: 'TEST chain', read: { state: 'read', asOf: AS_OF, rows: [] } },
      { id: 'venue', label: 'TEST venue', read: { state: 'read', asOf: AS_OF, rows: [{ asset: 'USDC-PERP', amount: '12.50' }] } },
      ...(moving ? [{ id: 'moving' as const, label: 'TEST venue', read: moving }] : []),
    ],
    PRICES,
    'USD',
  );
}

function page(withdrawals: WithdrawalsRead, failure: { message: string } | null = null) {
  const { t } = whereCopy.forLocale('en');
  const html = renderToString(
    <>
      <MovingNow deposits={{ status: 'ready', data: { value: [] } }} withdrawals={{ data: withdrawals, failure }} t={t} />
      <WhereTiles
        standing={totalOf(withdrawals)}
        venue={{ data: VENUE, failure: null }}
        wallet={[{ chainId: 421614, name: 'TEST chain', data: { ok: false }, unlisted: false, asked: true }]}
        partner={{ state: 'none' }}
        partnerAccount={{ state: 'none' }}
        deposits={{ status: 'ready', data: { value: [] } }}
        withdrawals={{ data: withdrawals, failure }}
        hidden={false}
        t={t}
      />
    </>,
  );
  const win = new Window({ url: 'https://example.test/money' });
  win.document.body.innerHTML = html;
  return win.document;
}

describe('#15557: a withdrawal the venue has taken but not paid stays on Money until it lands', () => {
  // Catches: the total dropping a withdrawal the venue took but has not paid, as it did for 5 minutes on the beta; each balance read alone is right, so only the sum shows it.
  it('the total still counts it, as its own part on its way to the wallet; once paid it leaves the total', () => {
    expect(totalOf(null)).toMatchObject({ reading: true, totalUsd: null, valuation: null });
    expect(movingPart({ data: null, failure: { message: 'unavailable' } })).toBeNull();
    const held = totalOf(HELD_BACK);
    expect(held.totalUsd).toBe('24.99');
    expect(held.parts.find((p) => p.id === 'moving')).toMatchObject({ state: 'read', valueUsd: '12.49' });
    expect(totalOf(PAID).totalUsd).toBe('12.50');
    expect(totalOf(PAID).parts.some((p) => p.id === 'moving')).toBe(false);
  });

  // Catches: Moving now saying nothing is moving while a withdrawal is on its way; it read deposits only, and no type ties it to withdrawals.
  it('Moving now shows the outgoing amount, its stage and where it is going, never "nothing is on its way"', () => {
    const doc = page(HELD_BACK);
    const moving = doc.querySelector('[data-testid="assets-moving"]')!;
    expect(moving.textContent).not.toContain('Nothing is on its way');
    const out = moving.querySelector('[data-testid="assets-moving-out"]')!;
    expect(out.getAttribute('data-withdrawal-status')).toBe('pending');
    expect(out.textContent).toContain('12.49 USDC-PERP');
    expect(out.textContent).toContain('Out to your wallet');
    expect(out.textContent).toContain('To 0x0000');
    expect(out.querySelector('[aria-current="step"]')?.textContent).toBe('Venue paying it out');
  });

  // Catches: the Moving tile leaving out money on its way to the wallet, so its share and sentence disagree with Moving now.
  it('the Moving tile counts it and says where it is going', () => {
    const tile = page(HELD_BACK).querySelector('[data-tile="moving"]')!;
    expect(tile.getAttribute('data-value-usd')).toBe('12.49');
    expect(tile.textContent).toContain('12.49 USDC from the venue to your wallet');
  });

  // Catches: a retained pending withdrawal surviving a refresh error or being reported as settled.
  it('stops counting and displaying retained transfers until the venue answers again', () => {
    const failure = { message: 'offline' };
    expect(movingPart({ data: HELD_BACK, failure })).toEqual({ state: 'unread' });
    const doc = page(HELD_BACK, failure);
    expect(doc.querySelector('[data-testid="assets-moving-out"]')).toBeNull();
    expect(doc.querySelector('[data-testid="assets-moving"]')!.textContent).not.toContain('Nothing is on its way');
    const tile = doc.querySelector('[data-tile="moving"]')!;
    expect(tile.textContent).toContain('Transfer status unavailable');
    expect(tile.getAttribute('data-value-usd')).toBe('');
    expect(page(HELD_BACK).querySelector('[data-tile="moving"]')!.getAttribute('data-value-usd')).toBe('12.49');
  });

  // Catches: a pending withdrawal shown as completed or dropped from Activity; the state map is a plain record no other test reads for pending.
  it('Activity lists it as pending while the venue has not paid it, then completed', () => {
    expect(venueWithdrawalLines(HELD_BACK.value, 'TEST venue')).toMatchObject([
      { kind: 'withdrawal', direction: 'out', amount: '12.49', state: 'pending', detail: { destination: OWNER } },
    ]);
    expect(venueWithdrawalLines(PAID.value, 'TEST venue')[0]?.state).toBe('completed');
  });

  // Catches: a withdrawal whose answer was lost added to the total while the trading account still holds it, and one that is hours late shown as if on time (#16523).
  it('one without an answer is shown but not counted, and a late one says so', () => {
    const lost: WithdrawalsRead = { asOf: AS_OF, value: [{ ...HELD_BACK.value[0]!, unanswered: true }] };
    expect(movingPart({ data: lost, failure: null })).toBeNull();
    expect(totalOf(lost).totalUsd).toBe('12.50');
    const doc = page(lost);
    expect(doc.querySelector('[data-testid="assets-moving-out"]')!.textContent).toContain('no answer from the venue yet');
    expect(doc.querySelector('[data-tile="moving"]')!.getAttribute('data-value-usd')).not.toBe('12.49');
    const late = page(HELD_BACK).querySelector('[data-testid="assets-moving-out"]')!;
    expect(late.textContent).toContain('Taking longer than usual');
    const now = Date.parse(AS_OF) + 60_000;
    expect(venueWithdrawalLines(HELD_BACK.value, 'TEST venue', now)[0]?.detail).not.toHaveProperty('slow');
    expect(venueWithdrawalLines(lost.value, 'TEST venue', now)[0]?.detail).toMatchObject({ slow: 'unanswered' });
  });

  // Catches: money that arrived as the token the fast way pays, or on its other network, missing from the wallet and the total.
  it('the wallet looks for every coin a withdrawal can arrive as on the network it reads', () => {
    const deposit = { chainId: 421614, token: `0x${'11'.repeat(20)}`, tokenDecimals: 6, address: OWNER, asset: 'USDC-PERP' };
    const pays = (chainId: number, token: string) => ({ chainId, network: 'TEST chain', token, tokenDecimals: 6 });
    const payouts = [pays(421614, deposit.token), pays(421614, `0x${'22'.repeat(20)}`), pays(84532, `0x${'33'.repeat(20)}`)];
    const on = (chainId: number) =>
      walletTokens(null, { status: 'failed' }, { chainId, deposit, payouts })!.map((token) => [token.symbol, token.address]);
    expect(on(421614)).toEqual([
      ['USDC', deposit.token],
      ['USDC', payouts[1]!.token],
    ]);
    expect(on(84532)).toEqual([['USDC', payouts[2]!.token]]);
  });

  // Catches: a paid withdrawal still shown as moving or counted twice, once in the wallet and once on its way.
  it('once the venue reports it paid, Moving now and the tile no longer show it', () => {
    const doc = page(PAID);
    expect(doc.querySelector('[data-testid="assets-moving-out"]')).toBeNull();
    expect(doc.querySelector('[data-testid="assets-moving"]')!.textContent).toContain(
      'Nothing is on its way into or out of your venue account.',
    );
  });
});
