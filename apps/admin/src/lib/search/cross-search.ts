import { searchTerm, type AccountSearchTerm } from '@/lib/account-search';
import { LOOKUP_KEY_MAX, LOOKUP_TX_ID, lookupQuery, type LedgerLookupQuery } from '@/lib/ledger-lookup';
import { transferIdOf } from '@/lib/transfer-id';

export const SEARCH_MAX = LOOKUP_KEY_MAX;
const UUID = LOOKUP_TX_ID;

export const SEARCH_SOURCE_UNAVAILABLE = 'ops.search_source_unavailable';

type AccountsPlan =
  | { readonly kind: 'search'; readonly term: AccountSearchTerm }
  | { readonly kind: 'record'; readonly userId: string }
  | { readonly kind: 'not-asked'; readonly why: string };

type LedgerPlan = { readonly kind: 'lookup'; readonly query: LedgerLookupQuery } | { readonly kind: 'not-asked'; readonly why: string };

type PaymentsPlan = { readonly kind: 'transfer'; readonly id: string } | { readonly kind: 'not-asked'; readonly why: string };

export interface SearchPlan {
  readonly q: string;
  readonly accounts: AccountsPlan;
  readonly ledger: LedgerPlan;
  readonly payments: PaymentsPlan;
}

export const PAYMENT_REFERENCE_UNWIRED = {
  id: 'payments.reference',
  label: 'Payments by reference',
  reason:
    'No service has a founder-wide payment search (pay.payments.search, OPS-payments-desk-01), so a provider reference, an email or a key is not looked up across payments. A transfer id can be read from svc-bank above.',
} as const;

export function searchQuery(raw: string | null | undefined): { readonly q: string } | { readonly error: string } {
  const q = (raw ?? '').trim();
  if (q === '') return { error: 'Type an email, a handle, an account or transaction id, or a business key.' };
  if (q.length > SEARCH_MAX) return { error: `A search is at most ${SEARCH_MAX} characters.` };
  if (/\p{Cc}/u.test(q)) return { error: 'A search has no control characters.' };
  return { q };
}

export function searchPlan(q: string): SearchPlan {
  const uuid = UUID.test(q);
  const term = uuid ? null : searchTerm(q);
  const accounts: AccountsPlan = uuid
    ? { kind: 'record', userId: q.toLowerCase() }
    : term && !('error' in term)
      ? { kind: 'search', term }
      : {
          kind: 'not-asked',
          why: `Identity was not asked: it searches a whole email or the start of a handle. ${term && 'error' in term ? term.error : ''}`.trim(),
        };
  const email = accounts.kind === 'search' && accounts.term.kind === 'email';
  const query = uuid ? lookupQuery('txId', q) : lookupQuery('businessKey', q);
  const ledger: LedgerPlan =
    query && !email
      ? { kind: 'lookup', query }
      : { kind: 'not-asked', why: 'An email address is not a business key, so the ledger was not asked and keeps no record of it.' };
  const transfer = email ? null : transferIdOf(q);
  const payments: PaymentsPlan = transfer
    ? { kind: 'transfer', id: transfer }
    : {
        kind: 'not-asked',
        why: email
          ? 'An email address is not a transfer id, so svc-bank was not asked for a transfer record.'
          : 'A transfer id is 8 to 64 characters, so this is not one and svc-bank was not asked for a transfer record.',
      };
  return { q, accounts, ledger, payments };
}

export function ledgerHref(query: LedgerLookupQuery): string {
  return 'txId' in query
    ? `/ledger?txId=${encodeURIComponent(query.txId)}`
    : `/ledger?businessKey=${encodeURIComponent(query.businessKey)}`;
}

export function ledgerQueryFromParams(params: Readonly<Record<string, string | string[] | undefined>>): LedgerLookupQuery | null {
  const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null);
  const txId = one(params.txId);
  const key = one(params.businessKey);
  return (txId === null ? null : lookupQuery('txId', txId)) ?? (key === null ? null : lookupQuery('businessKey', key));
}
