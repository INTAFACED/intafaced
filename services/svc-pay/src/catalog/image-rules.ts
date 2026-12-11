const PRODUCT_IMAGE_MAX_BYTES_ENV = 'PAY_PRODUCT_IMAGE_MAX_BYTES';

export interface ProductImageRule {
  readonly maxBytes: number | null;
}

const PRODUCT_IMAGE_MAX_BYTES_CEILING = 700_000;

export function readProductImageRule(env: Record<string, string | undefined>): ProductImageRule {
  return readImageByteRule(env, PRODUCT_IMAGE_MAX_BYTES_ENV, PRODUCT_IMAGE_MAX_BYTES_CEILING);
}

export function readImageByteRule(env: Record<string, string | undefined>, name: string, ceiling: number): { maxBytes: number | null } {
  const raw = env[name]?.trim() ?? '';
  if (!raw) return { maxBytes: null };
  if (!/^[1-9][0-9]{0,6}$/.test(raw) || Number(raw) > ceiling) {
    throw new Error(`${name} must be a whole number of bytes from 1 to ${ceiling}. Refusing to boot.`);
  }
  return { maxBytes: Number(raw) };
}
