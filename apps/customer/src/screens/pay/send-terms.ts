import { useReducer } from 'react';
import { keyOf } from '../../shared/object-key';
import { useReadFor } from '../../shared/read-for';
import { useDebouncedValue } from '../../shared/use-debounced';
import { formatAmount, parseAmount, type PersonalPayApi } from './deps';

/** The published limits and fee for one send, as `bank.transfers.quote` answers them. */
export type SendQuote = {
  assetId: string;
  amount: string;
  perTransferLimit: string;
  dailyLimit: string;
  spentToday: string;
  fee: string;
  feeBlocker: string | null;
  /** The network fee on the move: "0" when it crosses no network, null when the partner has not said ("not known"). */
  networkFee?: string | null | undefined;
  withinPerTransfer: boolean;
  withinDaily: boolean;
};

export type SendTerms =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ready'; quote: SendQuote }
  /** Nothing is published for this asset: the service refuses every send until compliance publishes limits. */
  | { kind: 'unset' }
  | { kind: 'unavailable' };

/** What the terms mean for the form: the line under the amount, and why Review is off (null when it is on). */
export type TermsVerdict =
  | { kind: 'none' }
  | { kind: 'checking' }
  | {
      kind: 'ok';
      fee: string;
      /** The network fee as the bank states it: a figure ("0" when the move crosses no network), null "not known", undefined unstated. */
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

/**
 * Reads the limits and fee for the asset and amount being sent. A blank amount reads nothing. An answer for an amount
 * or asset that is no longer on screen is never shown: it reads as "checking" until the current one arrives.
 */
export function useSendTerms(pay: PersonalPayApi, assetId: string | null, amount: string | null): [SendTerms, () => void] {
  const key = assetId && amount ? `${assetId}:${amount}` : '';
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  // Read a moment after the asset or amount stops changing; a retry reads the same one again and keeps its answer meanwhile.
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

/** Reads a quote in the order the service refuses a send: the fee, then the per-payment limit, then what is left of today. */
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
