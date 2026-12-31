import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { onlyThePersonLoosens } from '@intafaced/contracts/trpc';
import { InsufficientFundsError, InvalidEntryError, LedgerError, MoneyError } from '@intafaced/ledger-client';
import { CCXT_ERROR_MAPPING, toCcxtError } from './ccxt-errors.js';
import { type TradeErrorCode } from './spot/types.js';

const ALL_TRADE_CODES = Object.keys(CCXT_ERROR_MAPPING) as TradeErrorCode[];

const RETRYABLE = new Set(['ExchangeNotAvailable', 'OnMaintenance', 'RateLimitExceeded']);

describe('CCXT error taxonomy', () => {
  it('keeps the CCXT class and the HTTP status agreeing about retry', () => {
    for (const code of ALL_TRADE_CODES) {
      const { ccxt, status } = CCXT_ERROR_MAPPING[code];
      if (RETRYABLE.has(ccxt)) {
        expect(status, `${code} is retryable and must not be a permanent 4xx`).toBeGreaterThanOrEqual(429);
      } else if (status >= 500 && status !== 501) {
        expect(ccxt, `${code} answers ${status} so it must read as a venue fault`).toBe('ExchangeError');
      }
    }
  });

  it('checks the ledger error subclass before its superclass', () => {
    expect(toCcxtError(new InsufficientFundsError('a', 'USDT', '1', '0'))!.body.code).toBe('InsufficientFunds');
    expect(toCcxtError(new InvalidEntryError('bad entry'))!.body.code).toBe('ExchangeError');
    expect(toCcxtError(new LedgerError('nope', 'ledger.other'))!.body.code).toBe('ExchangeError');
    expect(toCcxtError(new LedgerError('nope', 'ledger.other'))!.body.intafacedCode).toBe('ledger.other');
    expect(toCcxtError(new InvalidEntryError('bad entry'))!.body.intafacedCode).toBe('ledger.invalid_entry');
    expect(toCcxtError(new MoneyError('bad decimal'))!.body.code).toBe('BadRequest');
  });

  // Catches: a program that is told our service broke, when a key may only make this stricter.
  it('says no to a key that loosens something, and never that something broke', () => {
    const refused = () => onlyThePersonLoosens({ kid: 'key-1' } as Principal, true);
    expect(refused).toThrow();
    try {
      refused();
    } catch (err) {
      expect(toCcxtError(err)).toMatchObject({ status: 403, body: { code: 'PermissionDenied', intafacedCode: 'scope.interactive_only' } });
    }
  });
});
