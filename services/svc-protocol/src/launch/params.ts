import { isAddress, parseUnits, getAddress as toChecksum } from 'viem';
import type { Address } from 'viem';

const MAX_DECIMALS = 18;
const MAX_NAME_BYTES = 64;
const MAX_SYMBOL_BYTES = 16;

const MAX_WHOLE_SUPPLY = 10n ** 20n - 1n;

export type TokenParamsRefusalCode =
  | 'launch.invalid_name'
  | 'launch.invalid_symbol'
  | 'launch.invalid_decimals'
  | 'launch.invalid_supply'
  | 'launch.supply_out_of_range'
  | 'launch.invalid_recipient';

class TokenParamsError extends Error {
  constructor(
    readonly code: TokenParamsRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'TokenParamsError';
  }
}

export interface TokenParamsInput {
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly totalSupply: string;
  readonly recipient: Address;
}

export interface TokenParams {
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly totalSupply: bigint;
  readonly recipient: Address;
}

/** External: UTF-8 length, because `bytes(name).length` in Solidity counts bytes, not code units. */
function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

const DECEPTIVE_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x0600, 0x0605],
  [0x061c, 0x061c],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2060, 0x2064],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
  [0xfff9, 0xfffb],
];

function findDeceptiveCodePoint(value: string): number | null {
  for (const character of value) {
    const code = character.codePointAt(0);
    if (code === undefined) continue;
    if (DECEPTIVE_RANGES.some(([low, high]) => code >= low && code <= high)) return code;
  }
  return null;
}

function assertDisplaySafe(value: string, field: string, code: TokenParamsRefusalCode): void {
  const found = findDeceptiveCodePoint(value);
  if (found !== null) {
    throw new TokenParamsError(
      code,
      `${field} contains U+${found.toString(16).toUpperCase().padStart(4, '0')}, a control, zero-width or ` +
        `bidirectional character. Those are how one token is made to render as another, and a token's ${field} ` +
        `can never be changed after deployment.`,
    );
  }
  if (value.trim() !== value) {
    throw new TokenParamsError(code, `${field} has leading or trailing whitespace, which is invisible and permanent.`);
  }
}

export function parseTokenParams(input: TokenParamsInput): TokenParams {
  const { name, symbol } = input;

  if (name.length === 0 || utf8Length(name) > MAX_NAME_BYTES) {
    throw new TokenParamsError('launch.invalid_name', `name must be 1-${MAX_NAME_BYTES} UTF-8 bytes, got ${utf8Length(name)}.`);
  }
  assertDisplaySafe(name, 'name', 'launch.invalid_name');

  if (symbol.length === 0 || utf8Length(symbol) > MAX_SYMBOL_BYTES) {
    throw new TokenParamsError('launch.invalid_symbol', `symbol must be 1-${MAX_SYMBOL_BYTES} UTF-8 bytes, got ${utf8Length(symbol)}.`);
  }
  assertDisplaySafe(symbol, 'symbol', 'launch.invalid_symbol');

  if (!Number.isInteger(input.decimals) || input.decimals < 0 || input.decimals > MAX_DECIMALS) {
    throw new TokenParamsError(
      'launch.invalid_decimals',
      `decimals must be an integer 0-${MAX_DECIMALS}. Above 18 the amount cannot round-trip through the ledger's numeric(38,18).`,
    );
  }

  if (!/^\d+(\.\d+)?$/.test(input.totalSupply)) {
    throw new TokenParamsError(
      'launch.invalid_supply',
      `totalSupply must be a plain decimal string of whole tokens, e.g. "1000000" or "21000000.5" — got ` +
        `"${input.totalSupply}". Money is never a number on this surface.`,
    );
  }

  const [whole = '0', fraction = ''] = input.totalSupply.split('.');
  if (fraction.length > input.decimals) {
    throw new TokenParamsError(
      'launch.invalid_supply',
      `totalSupply has ${fraction.length} decimal places but the token has ${input.decimals}. Scaling it would discard ` +
        `the remainder, and the discarded part would never exist.`,
    );
  }
  if (BigInt(whole) > MAX_WHOLE_SUPPLY) {
    throw new TokenParamsError(
      'launch.supply_out_of_range',
      `totalSupply must be at most ${MAX_WHOLE_SUPPLY} whole tokens. Beyond that the amount is not representable in ` +
        `numeric(38,18), so the token could never be listed, quoted or reconciled on the Fiat Plane.`,
    );
  }

  const scaled = parseUnits(input.totalSupply, input.decimals);
  if (scaled === 0n) {
    throw new TokenParamsError(
      'launch.invalid_supply',
      `totalSupply scales to zero at ${input.decimals} decimals. A token with no supply has no holders and no market.`,
    );
  }

  if (!isAddress(input.recipient, { strict: false })) {
    throw new TokenParamsError('launch.invalid_recipient', `recipient is not a 20-byte EVM address: ${input.recipient}`);
  }
  const recipient = toChecksum(input.recipient);

  if (/^0x0{40}$/i.test(recipient)) {
    throw new TokenParamsError(
      'launch.invalid_recipient',
      `recipient is the zero address. The entire supply is minted to it at construction, so this would burn the whole ` +
        `supply at the moment of creation.`,
    );
  }

  return { name, symbol, decimals: input.decimals, totalSupply: scaled, recipient };
}
