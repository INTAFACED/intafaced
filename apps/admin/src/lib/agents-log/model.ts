export type CustomerReference = { readonly kind: 'id'; readonly value: string } | { readonly kind: 'handle'; readonly value: string };

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HANDLE = /^@?[A-Za-z0-9_]{3,32}$/;

export function customerReference(raw: string): CustomerReference | { readonly error: string } {
  const value = raw.trim();
  if (ACCOUNT_ID.test(value)) return { kind: 'id', value: value.toLowerCase() };
  if (HANDLE.test(value)) return { kind: 'handle', value: value.replace(/^@/, '') };
  return { error: 'Type the customer’s whole handle or their account id.' };
}
