import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApiClient } from '../shared/api';
import { EXACT, PREFIXES, SUFFIXES, classifyRefusal } from './refusal-codes';
import { refusalCopy } from './refusals';

describe('the platform posting freeze on the trade API (DV-errors-02)', () => {
  it('a REST refusal with intafacedCode posting_frozen gets the orders-paused copy, not the account-on-hold one', async () => {
    const api = createApiClient({
      fetch: async () =>
        new Response(JSON.stringify({ code: 'OnMaintenance', message: 'ledger.frozen', intafacedCode: 'posting_frozen' }), { status: 400 }),
    });
    const result = await api.rest('/orders', z.unknown(), { method: 'POST', body: { symbol: 'BTC/USDT' } });
    expect(result).toMatchObject({ ok: false, reason: 'error', code: 'posting_frozen', status: 400 });
    const code = result.ok ? '' : (result.code ?? '');
    expect(classifyRefusal(code)).toBe('ordersPaused');
    expect(refusalCopy(code)).toEqual(refusalCopy('trade.orders_paused'));
    expect(refusalCopy(code).title).toBe('Orders are paused right now');
    expect(classifyRefusal('trade.account_restricted')).toBe('tradingOnHold');
    expect(classifyRefusal('ledger.frozen')).toBe('platformPaused');
    expect(classifyRefusal('identity.account_frozen_self')).toBe('frozenByYou');
    expect(classifyRefusal('trade.account_frozen_self')).toBe('frozenByYou');
    expect(classifyRefusal('agents.identity.owner_frozen_self')).toBe('frozenByYou');
    expect(refusalCopy('identity.account_frozen_self').body).toContain('own wallet and venue account, which only your wallet controls');
  });
});

describe('edge.authority_unavailable', () => {
  it('is a retry, not a sign-out', () => {
    expect(classifyRefusal('edge.authority_unavailable')).toBe('tryAgain');
  });
});

describe('fee refusals (SP-fees-vip-01)', () => {
  it('a blank schedule for the market names the fee schedule, before any hold', () => {
    expect(classifyRefusal('trade.fee_schedule_blank')).toBe('feeScheduleUnset');
    expect(refusalCopy('trade.fee_schedule_blank').title).toBe('Fee schedule not set');
    expect(refusalCopy('trade.fee_schedule_blank').body).toContain('Nothing was held');
  });

  it('a missing product schedule, rebate recipe or minimum-fee recipe reads as not switched on', () => {
    for (const code of ['trade.fee_product_unpublished', 'trade.rebate_recipe_unavailable', 'trade.min_fee_recipe_unavailable']) {
      expect(classifyRefusal(code)).toBe('notSetUp');
    }
  });

  it('maps the order tag, expiry and fee-currency refusals to their own copy', () => {
    expect(classifyRefusal('trade.invalid_tag')).toBe('tagInvalid');
    expect(classifyRefusal('trade.invalid_expiry')).toBe('expiryInvalid');
    expect(classifyRefusal('trade.fee_currency_unsupported')).toBe('optionUnsupported');
  });
});

describe('refusalCopy: the spec table (UI-SPEC §4.3)', () => {
  it('verification refusals point to /verification', () => {
    for (const code of ['kyc.tier_required', 'denied.kyc_required', 'tier.insufficient', 'kyc.anything', 'trade.tier_required']) {
      expect(refusalCopy(code)).toEqual({
        title: 'Verify your identity first',
        body: 'You need a verified account to do this.',
        action: { label: 'Verify now', href: '/verification' },
        reference: 'Ref VER-1',
      });
    }
  });
  it('shows a short reference, never the raw code', () => {
    expect(refusalCopy('denied.screening_fixture').reference).toBe('Ref SCR-1');
    expect(refusalCopy('something.never_seen').reference).toBeUndefined();
    for (const code of ['denied.screening_fixture', 'bank.prices_unavailable', 'denied.region_blocked'])
      expect(refusalCopy(code).reference ?? '').not.toContain(code);
  });
  it('instant buy paused links to Spot for the pair', () => {
    expect(refusalCopy('trade.convert_spread_unset', { pair: 'BTC-USDT' })).toEqual({
      title: 'Instant buy is paused',
      body: "Prices for instant buys aren't set up.",
      action: { label: 'Use Spot', href: '/trade/spot/BTC-USDT' },
    });
    expect(refusalCopy('trade.convert_spread_unset').action?.href).toBe('/trade');
  });
  it('price band: the edges when the screen has them, the rule in words when it does not', () => {
    expect(refusalCopy('trade.price_band', { low: '90.00', high: '110.00' })).toEqual({
      title: 'Price is outside the allowed range',
      body: 'This market takes buy prices up to 110.00 and sell prices down to 90.00 right now. Change the price and try again.',
    });
    expect(refusalCopy('trade.price_band').body).toContain('near the middle of its book');
  });
  it('open-order cap: the cap and the count', () => {
    expect(refusalCopy('trade.operator_throttle', { cap: '20', open: '20' }).body).toBe(
      'You have 20 open orders here and this market allows 20. Cancel one to place another.',
    );
    expect(refusalCopy('trade.limit_max_open_orders').title).toBe('Too many open orders');
  });
  it('insufficient balance fills the blanks, and stays honest without them', () => {
    expect(refusalCopy('ledger.insufficient_funds', { asset: 'USDT', available: '15.11' })).toEqual({
      title: 'Not enough USDT',
      body: 'You have 15.11 USDT available.',
    });
    expect(refusalCopy('bank.insufficient_funds', { asset: 'USDC', available: '2.50' })).toEqual({
      title: 'Not enough USDC',
      body: 'You have 2.50 USDC available.',
    });
    expect(refusalCopy('trade.hold_uncovered').title).toBe('Not enough funds');
    expect(refusalCopy('trade.hold_uncovered').body).not.toMatch(/[{}]/);
  });
  it('a chart window past the published point cap asks for a shorter range', () => {
    expect(classifyRefusal('trade.candles_range_point_cap')).toBe('chartRange');
    expect(refusalCopy('trade.candles_range_point_cap')).toEqual({
      title: 'That chart range is too long',
      body: 'Choose a shorter range and try again.',
    });
  });
  it('anything else uses the last row, with support only when Help is live', () => {
    expect(refusalCopy('something.never_seen')).toEqual({
      title: "This can't be done right now",
      body: 'Try again later. If it keeps happening, contact support.',
    });
    expect(refusalCopy('', {}).title).toBe("This can't be done right now");
    expect(refusalCopy('something.never_seen', { helpHref: '/help' }).action).toEqual({ label: 'Contact support', href: '/help' });
  });
});

describe('classifyRefusal', () => {
  it("names svc-trade's own trading restriction as a hold, never a retry", () => {
    expect(classifyRefusal('trade.desk_restricted')).toBe('accountOnHold');
  });
  it('sorts the codes customers can reach', () => {
    const cases: Array<[string, string]> = [
      ['denied.region_blocked', 'region'],
      ['denied.region_unknown', 'region'],
      ['edge.rate_limited', 'rateLimited'],
      ['edge.gateway', 'tryAgain'],
      ['edge.no_route', 'tryAgain'],
      ['trade.matching_unavailable', 'tryAgain'],
      ['trade.order_not_found', 'orderGone'],
      ['trade.convert_price_moved', 'priceMoved'],
      ['trade.convert_quote_expired', 'quoteExpired'],
      ['ledger.frozen', 'platformPaused'],
      ['trade.account_restricted', 'tradingOnHold'],
      ['bank.space_locked', 'spaceLocked'],
      ['posting_frozen', 'ordersPaused'],
      ['mfa.required', 'stepUp'],
      ['auth.mfa_required', 'mfaRequired'],
      ['bank.prices_unavailable', 'pricesDown'],
      ['auth.required', 'signedOut'],
      ['bank.below_minimum', 'belowMinimum'],
      ['trade.self_trade', 'selfTrade'],
      ['trade.order_type_unsupported', 'orderTypeUnsupported'],
      ['trade.post_only_would_cross', 'postOnlyWouldCross'],
      ['post_only_would_cross', 'postOnlyWouldCross'],
      ['fok_unfillable', 'fokUnfillable'],
      ['trade.invalid_tif', 'tifInvalid'],
      ['trade.oco_price_order', 'exitPriceOrder'],
      ['trade.oco_stop_limit_required', 'exitStopLimitMissing'],
      ['trade.missing_oco_trigger', 'exitMissing'],
      ['trade.bracket_exit_failed', 'exitsNotPlaced'],
      ['trade.below_min_notional', 'belowMinimum'],
      ['trade.convert_insufficient_depth', 'insufficientDepth'],
      ['trade.convert_invalid_qty', 'quoteFailed'],
    ];
    for (const [code, kind] of cases) expect(classifyRefusal(code), code).toBe(kind);
  });

  it("never says the account is held for the ledger's platform-wide pause (I-kyc-compliance-17, ENGINE FRZ-1)", () => {
    const sorted = [...Object.keys(EXACT), ...PREFIXES.map(([prefix]) => prefix)].filter((code) => code.startsWith('ledger.'));
    expect(sorted.length).toBeGreaterThan(0);
    const ledgerCodes = [...sorted, 'ledger.freeze', 'ledger.freeze_attributed', 'ledger.not_seen_before'];
    for (const code of ledgerCodes) expect(classifyRefusal(code), code).not.toBe('accountOnHold');
    expect(classifyRefusal('ledger.frozen')).toBe('platformPaused');
  });
  it('is case-insensitive and tolerant of blanks', () => {
    expect(classifyRefusal('  KYC.TIER_REQUIRED ')).toBe('verify');
    expect(classifyRefusal(null)).toBe('unknown');
    expect(classifyRefusal(undefined)).toBe('unknown');
  });
});

describe('wallet withdrawal refusals', () => {
  it('uses plain words for a missing travel-rule field and a paused withdrawal', () => {
    expect(refusalCopy('pay.wallet_travel_rule')).toMatchObject({
      title: 'Withdrawal was unsuccessful',
      body: 'Add the missing recipient details and submit the withdrawal again. Nothing was sent.',
    });
    expect(classifyRefusal('pay.wallet_withdraw_unavailable')).toBe('walletPaused');
    expect(classifyRefusal('pay.wallet_forbidden')).toBe('noPermission');
  });
});

describe('a money move whose answer was lost (#16089)', () => {
  // Catches: "Nothing was changed. Try again" for a move that may have gone through, so a customer sends twice; the kind is a valid string either way, so types and lint pass.
  it('never says nothing changed or to try again, and says where to look', () => {
    const lost = [
      ...Object.keys(EXACT).filter((code) => code.endsWith('_outcome_unknown')),
      'bank.ledger_outcome_unknown',
      'bank.global_outcome_unknown',
      'bank.bills_outcome_unknown',
      'pay.rail_outcome_unknown',
      'pay.ledger_outcome_unknown',
      'trade.market_outcome_unknown',
      'never.seen_outcome_unknown',
      'bank.partner_reply_lost',
    ];
    for (const code of lost) {
      const { title, body, action } = refusalCopy(code, { helpHref: '/help' });
      expect(`${title} ${body}`, code).not.toMatch(/nothing (was|has|is)|unchanged|again (in|later)|try again|can't be done/i);
      expect(title, code).toMatch(/checking whether/i);
      expect(body, code).toMatch(/don't send it again/i);
      expect(action, code).toEqual({ label: 'Open activity', href: '/money/activity' });
    }
  });
});

describe('customer words', () => {
  it('no banned word is in any message refusals.ts gives, for every code the table sorts (as the E2E run checks)', () => {
    const codes = [
      ...Object.keys(EXACT),
      ...PREFIXES.map(([prefix]) => `${prefix}x`),
      ...SUFFIXES.map(([suffix]) => `x${suffix}`),
      'x.never_sorted',
    ];
    const contexts = [
      {},
      { asset: 'BTC', available: '1', recipient: '@a', pair: 'BTC-USDT', helpHref: '/help', low: '1', high: '2', cap: '3', open: '3' },
    ];
    for (const code of codes)
      for (const context of contexts) {
        const copy = refusalCopy(code, context);
        expect(`${copy.title} ${copy.body} ${copy.action?.label ?? ''} ${copy.reference ?? ''}`, code).not.toMatch(
          /unavailable|not connected|restricted|fixture|lifecycle/i,
        );
      }
  });

  // Catches: raw internal error codes (status.challenge_unset, agents.spend.cap_unset, agents.own.name_unset) falling through as generic unknown or raw keys; strings pass types and lint.
  it('maps status and agent unset codes to plain human words with no raw code text (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const challenge = refusalCopy('status.challenge_unset');
    expect(classifyRefusal('status.challenge_unset')).toBe('statusSubUnset');
    expect(challenge.title).toBe('Status updates are switched off');
    expect(`${challenge.title} ${challenge.body}`).not.toContain('status.challenge_unset');

    const cap = refusalCopy('agents.spend.cap_unset');
    expect(classifyRefusal('agents.spend.cap_unset')).toBe('agentSpendCapUnset');
    expect(cap.title).toBe('No spend cap is set');
    expect(`${cap.title} ${cap.body}`).not.toContain('agents.spend.cap_unset');

    const name = refusalCopy('agents.own.name_unset');
    expect(classifyRefusal('agents.own.name_unset')).toBe('agentNameUnset');
    expect(name.title).toBe('Name this agent first');
    expect(`${name.title} ${name.body}`).not.toContain('agents.own.name_unset');
  });
});
