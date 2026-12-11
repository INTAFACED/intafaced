import { useReducer } from 'react';
import { keyOf } from '../../../shared/object-key';
import { useReadFor } from '../../../shared/read-for';
import { useDebouncedValue } from '../../../shared/use-debounced';
import { formatAmount, parseAmount, type PersonalPayApi } from './deps';

export type SendQuote = {
  assetId: string;
  amount: string;
  perTransferLimit: string;
  dailyLimit: string;
  spentToday: string;
  fee: string;
  feeBlocker: string | null;
  networkFee?: string | null | undefined;
  withinPerTransfer: boolean;
  withinDaily: boolean;
};

export type SendTerms =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ready'; quote: SendQuote }
  | { kind: 'unset' }
  | { kind: 'unavailable' };

export type TermsVerdict =
  | { kind: 'none' }
  | { kind: 'checking' }
  | {
      kind: 'ok';
      fee: string;
      networkFee: string | null | undefined;
      perTransfer: string;
      daily: string;
      left: string;
      leftAfter: string;
    }
  | { kind: 'unset' }
  | { kind: 'feeUnwired' }
  | { kind: 'overPayment'; limit: string }
  | { kind: 'overDaily'; left: string }
  | { kind: 'unavailable' };

const DEBOUNCE_MS = 300;

export function useSendTerms(pay: PersonalPayApi, assetId: string | null, amount: string | null): [SendTerms, () => void] {
  const key = assetId && amount ? `${assetId}:${amount}` : '';
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const asked = useDebouncedValue(key, DEBOUNCE_MS);
  const answer = useReadFor(asked && asked === key ? asked : null, `${keyOf(pay)}:${attempt}`, async (signal): Promise<SendTerms> => {
    const result = await pay.quote({ assetId: assetId!, amount: amount! }, signal);
    return result.ok
      ? { kind: 'ready', quote: result.data }
      : result.code === 'bank.personal_transfer_terms_unset'
        ? { kind: 'unset' }
        : { kind: 'unavailable' };
  });
  if (!key) return [{ kind: 'idle' }, retry];
  return [answer?.key === key ? answer.value : { kind: 'checking' }, retry];
}

export function termsVerdict(terms: SendTerms, amount: string | null): TermsVerdict {
  if (terms.kind === 'idle') return { kind: 'none' };
  if (terms.kind !== 'ready') return { kind: terms.kind };
  const { quote } = terms;
  if (amount === null || parseAmount(quote.amount) !== parseAmount(amount)) return { kind: 'checking' };
  const daily = parseAmount(quote.dailyLimit);
  const spent = parseAmount(quote.spentToday);
  const left = daily > spent ? daily - spent : 0n;
  if (quote.feeBlocker !== null) return { kind: 'feeUnwired' };
  if (!quote.withinPerTransfer) return { kind: 'overPayment', limit: quote.perTransferLimit };
  if (!quote.withinDaily) return { kind: 'overDaily', left: formatAmount(left) };
  const after = left - parseAmount(quote.amount);
  return {
    kind: 'ok',
    fee: quote.fee,
    networkFee: quote.networkFee,
    perTransfer: quote.perTransferLimit,
    daily: quote.dailyLimit,
    left: formatAmount(left),
    leftAfter: formatAmount(after > 0n ? after : 0n),
  };
}
