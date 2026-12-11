import { principalHeaders, type Claims } from './identity';
import { stack } from './env';

export type TaxResult = { status: number; body: string; data?: unknown };

export async function taxCall(procedure: string, input: unknown, claims: Claims): Promise<TaxResult> {
  const headers = { accept: 'application/json', ...principalHeaders(claims) };
  const response = await fetch(`${stack.tax()}/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input ?? {}))}`, { headers });
  const body = await response.text();
  let data: unknown;
  try {
    data = JSON.parse(body).result?.data;
  } catch {
  }
  return { status: response.status, body, data };
}
