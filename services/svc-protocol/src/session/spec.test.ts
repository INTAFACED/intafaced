import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { toFunctionSelector } from 'viem';
import type { Address } from 'viem';
import {
  createSessionSpec,
  FORBIDDEN_SIGNATURES,
  MAX_SESSION_DURATION_SECONDS,
  RECIPIENT_SCOPED_CALLS,
  TARGET_ARG_CALLS,
  sessionSpecInputSchema,
  SessionScopeError,
  type SessionSpec,
  type SessionSpecInput,
} from './spec.js';

const ACCOUNT: Address = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SESSION_KEY: Address = '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const VENUE: Address = '0xcccccccccccccccccccccccccccccccccccccccc';
const NOW = 1_800_000_000;

const SWAP = toFunctionSelector('swapExactTokensForTokens(uint256,uint256,address[],address,uint256)');

const here = dirname(fileURLToPath(import.meta.url));
const contractsDir = join(here, '..', '..', 'contracts');

function input(overrides: Partial<SessionSpecInput> = {}): SessionSpecInput {
  return sessionSpecInputSchema.parse({
    key: SESSION_KEY,
    validAfter: 0,
    validUntil: NOW + 3600,
    spendLimitWei: '1000000000000000000',
    targets: [VENUE],
    selectors: [SWAP],
    ...overrides,
  });
}

function spec(overrides: Partial<SessionSpecInput> = {}): SessionSpec {
  return createSessionSpec(input(overrides), { account: ACCOUNT, now: NOW });
}

// ─────────────────────────────────────────────────────────────────────────────

describe('THE RULE — a session key cannot be constructed with withdrawal power', () => {
  it.each([...FORBIDDEN_SIGNATURES])('refuses to build a session that can call %s', (signature) => {
    const selector = toFunctionSelector(signature);
    expect(() => spec({ selectors: [selector] })).toThrowError(SessionScopeError);

    try {
      spec({ selectors: [selector] });
      throw new Error('a session with withdrawal power was constructed — the custody boundary moved');
    } catch (err) {
      expect(err).toBeInstanceOf(SessionScopeError);
      expect((err as SessionScopeError).code).toBe('session.outbound_transfer_forbidden');
    }
  });
});

describe('expiry', () => {
  it('measures the 30-day cap from now even when validAfter is in the future (#4562)', () => {
    // Delayed sessions expiring more than 30 days from grant time would become active
    // outside listSessions's 30-day grant-log window and stay hidden from the owner.
    const startSoon = NOW + 86_400;
    expect(() => spec({ validAfter: startSoon, validUntil: NOW + MAX_SESSION_DURATION_SECONDS })).not.toThrow();
    for (const window of [
      { validAfter: startSoon, validUntil: NOW + MAX_SESSION_DURATION_SECONDS + 1 },
      { validAfter: NOW + MAX_SESSION_DURATION_SECONDS + 86_400, validUntil: NOW + MAX_SESSION_DURATION_SECONDS + 2 * 86_400 },
    ]) {
      try {
        spec(window);
        throw new Error('a delayed session expiring more than 30 days from now was constructed');
      } catch (err) {
        expect(err).toBeInstanceOf(SessionScopeError);
        expect((err as SessionScopeError).code).toBe('session.duration_exceeded');
      }
    }
  });
});

describe('the Solidity library refuses the same selectors', () => {
  const source = readFileSync(join(contractsDir, 'SessionKeyLib.sol'), 'utf8');

  it.each([...FORBIDDEN_SIGNATURES])('SessionKeyLib.sol hard-codes the selector for %s', (signature) => {
    const selector = toFunctionSelector(signature);
    expect(source.toLowerCase()).toContain(selector.toLowerCase());
  });

  describe('recipient-bearing selectors', () => {
    const body = source.slice(source.indexOf('function recipientOffset'), source.indexOf('function assertRecipientIsAccount'));
    const constants = [...source.matchAll(/bytes4 internal constant (SEL_\w+) = (0x[0-9a-fA-F]{8});/g)];

    it.each([...RECIPIENT_SCOPED_CALLS])(
      'recipientOffset returns the byte offset of arg $recipientArg for $signature',
      ({ signature, recipientArg }) => {
        const selector = toFunctionSelector(signature).toLowerCase();
        const name = constants.find(([, , value]) => value?.toLowerCase() === selector)?.[1];
        expect(name, `no constant in SessionKeyLib.sol for ${signature}`).toBeDefined();
        expect(body).toContain(`if (selector == ${name}) return ${4 + 32 * recipientArg};`);
      },
    );

    it('constrains exactly the selectors the TypeScript mirror lists, no more and no fewer', () => {
      const returns = [...body.matchAll(/if \(selector == (SEL_\w+)\) return (\d+);/g)];
      expect(returns).toHaveLength(RECIPIENT_SCOPED_CALLS.length);
      expect(body.match(/return /g)).toHaveLength(RECIPIENT_SCOPED_CALLS.length + 1); // +1 for the `return 0` default
    });

    it.each([...TARGET_ARG_CALLS])(
      'targetArgOffset returns the byte offset of arg $targetArg for $signature',
      ({ signature, targetArg }) => {
        const tbody = source.slice(source.indexOf('function targetArgOffset'), source.indexOf('function assertTargetArgAllowed'));
        const selector = toFunctionSelector(signature).toLowerCase();
        const name = constants.find(([, , value]) => value?.toLowerCase() === selector)?.[1];
        expect(name, `no constant in SessionKeyLib.sol for ${signature}`).toBeDefined();
        expect(tbody).toContain(`if (selector == ${name}) return ${4 + 32 * targetArg};`);
        expect(tbody.match(/return /g)).toHaveLength(TARGET_ARG_CALLS.length + 1);
      },
    );

    it('is enforced by SmartAccount.executeWithSession after the selector checks and before value is counted', () => {
      const account = readFileSync(join(contractsDir, 'SmartAccount.sol'), 'utf8');
      const at = account.indexOf('SessionKeyLib.assertRecipientIsAccount(selector, data, address(this));');
      expect(at).toBeGreaterThan(account.indexOf('SessionKeyLib.SessionOutboundTransferForbidden(selector)'));
      expect(at).toBeLessThan(account.indexOf('record.spentWei = uint128(attempted);'));
      const targetArg = account.indexOf('SessionKeyLib.assertTargetArgAllowed(spec, selector, data);');
      expect(targetArg).toBeGreaterThan(at);
      expect(targetArg).toBeLessThan(account.indexOf('record.spentWei = uint128(attempted);'));
    });
  });
});
