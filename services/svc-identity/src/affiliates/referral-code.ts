import { randomInt } from 'node:crypto';
import type { Sql } from 'postgres';
import { ReferralError } from './referral-tree.js';

const REFERRAL_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REFERRAL_CODE_MIN_LENGTH = 4;
const REFERRAL_CODE_MAX_LENGTH = 16;
const DRAWS = 8;

export type ReferralCode = { readonly userId: string; readonly code: string; readonly createdAt: Date };

export function parseReferralCodeLength(raw: string | undefined): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const length = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(length >= REFERRAL_CODE_MIN_LENGTH && length <= REFERRAL_CODE_MAX_LENGTH)) {
    throw new Error(`IDENTITY_REFERRAL_CODE_LENGTH must be a whole number from ${REFERRAL_CODE_MIN_LENGTH} to ${REFERRAL_CODE_MAX_LENGTH}`);
  }
  return length;
}

function drawReferralCode(length: number, pick: (max: number) => number = randomInt): string {
  let code = '';
  for (let i = 0; i < length; i++) code += REFERRAL_CODE_ALPHABET[pick(REFERRAL_CODE_ALPHABET.length)];
  return code;
}

type CodeRow = { user_id: string; code: string; created_at: Date };
const toCode = (row: CodeRow): ReferralCode => ({ userId: row.user_id, code: row.code, createdAt: row.created_at });

export class ReferralCodeService {
  constructor(
    private readonly sql: Sql,
    private readonly length: number | undefined,
    private readonly draw: (length: number) => string = drawReferralCode,
  ) {}

  async codeOf(userId: string): Promise<ReferralCode | null> {
    const rows = await this.sql<CodeRow[]>`SELECT user_id, code, created_at FROM referral_codes WHERE user_id = ${userId}`;
    return rows[0] ? toCode(rows[0]) : null;
  }

  async createCode(userId: string): Promise<ReferralCode> {
    const existing = await this.codeOf(userId);
    if (existing) return existing;
    if (this.length === undefined) {
      throw new ReferralError(
        'The referral code length is not set by the owner [referral.code_length_unset]',
        'referral.code_length_unset',
      );
    }
    for (let draw = 0; draw < DRAWS; draw++) {
      const rows = await this.sql<CodeRow[]>`
        INSERT INTO referral_codes (user_id, code)
        VALUES (${userId}, ${this.draw(this.length)})
        ON CONFLICT DO NOTHING
        RETURNING user_id, code, created_at
      `;
      if (rows[0]) return toCode(rows[0]);
      const raced = await this.codeOf(userId);
      if (raced) return raced;
    }
    throw new ReferralError(
      'No free referral code was found at the owner length; nothing was made [referral.code_exhausted]',
      'referral.code_exhausted',
    );
  }
}
