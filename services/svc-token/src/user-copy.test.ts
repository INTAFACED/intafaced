import { describe, expect, it } from 'vitest';
import type { TokenError } from './token-service.js';
import { TOKEN_REFUSAL_COPY, TOKEN_WIRE_COPY, userCopy } from './user-copy.js';

const TOKEN_ERROR_CODES = [
  'token.stake_not_found',
  'token.stake_locked',
  'token.stake_closed',
  'token.stake_conflict',
  'token.stake_id_required',
  'token.stake_claim_missing',
  'token.stake_ledger_mismatch',
  'token.params_missing',
  'token.params_invalid',
  'token.params_unset',
  'token.fee_discount_stale',
  'token.fee_discount_invalid',
  'token.stakes_list_limit_unset',
] as const satisfies readonly TokenError['code'][];

type Missing = Exclude<TokenError['code'], (typeof TOKEN_ERROR_CODES)[number]>;
const _everyTokenErrorCodeListed: [Missing] extends [never] ? true : Missing = true;
void _everyTokenErrorCodeListed;

describe('userCopy — one plain sentence per refusal code', () => {
  it('gives every refusal code a sentence and leaves an unknown key as the key', () => {
    const codes = [...Object.keys(TOKEN_REFUSAL_COPY), ...Object.keys(TOKEN_WIRE_COPY)] as Array<
      keyof typeof TOKEN_REFUSAL_COPY | keyof typeof TOKEN_WIRE_COPY
    >;
    for (const code of codes) {
      const sentence = userCopy(code);
      expect(sentence, code).not.toBe(code);
      expect(sentence, code).toMatch(/ /);
      expect(sentence, code).not.toMatch(/\d/);
      expect(sentence, code).not.toMatch(/136000|max supply|epoch reward|halving/i);
    }

    const missing = 'token.stake.this.key.does.not.exist';
    expect(userCopy(missing)).toBe(missing);
  });

  it('names the missing token_params column and does not echo an invented value', () => {
    expect(userCopy('token.params_invalid')).toBe('Those token settings are not valid.');
    expect(userCopy('token.params_unset')).toBe('Token settings are not set.');
    expect(userCopy('token.params_unset', { config: 'token_params.fee_discount_schedule' })).toBe(
      'Token settings are not set. Missing token_params.fee_discount_schedule.',
    );
    expect(userCopy('token.params_unset', { config: '1000000' })).toBe('Token settings are not set.');
    expect(userCopy('token.stakes_list_limit_unset')).not.toMatch(/50/);
  });
});
