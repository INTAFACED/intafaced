import type { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { StepUpBegin } from '../account';
import { displayAmount, formatAmount, parseAmount } from '../../shared/money';
import type { transferQuoteSchema } from './contracts-payments';
import { amount } from './components';
import { transferDepthCopy } from './transfer-depth-copy';
import { BANK_TRANSFERS_QUOTE } from '@intafaced/contracts/bank-transfers-procedures';

export type PersonSendQuote = z.infer<typeof transferQuoteSchema>;

export type ReviewTerms = { rows: [string, string][]; blocked: string | null };

type Verdict =
  { kind: 'ok'; leftAfter: string } | { kind: 'feeUnwired' } | { kind: 'overPayment'; limit: string } | { kind: 'overDaily'; left: string };

function termsVerdict(quote: PersonSendQuote): Verdict {
  const daily = parseAmount(quote.dailyLimit);
  const spent = parseAmount(quote.spentToday);
  const left = daily > spent ? daily - spent : 0n;
  if (quote.feeBlocker !== null) return { kind: 'feeUnwired' };
  if (!quote.withinPerTransfer) return { kind: 'overPayment', limit: quote.perTransferLimit };
  if (!quote.withinDaily) return { kind: 'overDaily', left: formatAmount(left) };
  const after = left - parseAmount(quote.amount);
  return { kind: 'ok', leftAfter: formatAmount(after > 0n ? after : 0n) };
}

export function personSendReview(answer: ApiResult<PersonSendQuote>, sent: string, assetId: string): ReviewTerms {
  const { t } = transferDepthCopy;
  if (!answer.ok) {
    if (answer.code === 'bank.personal_transfer_terms_unset')
      return { rows: [], blocked: t('reviewTermsUnset', { asset: assetId, code: answer.code }) };
    return { rows: [], blocked: answer.code ? t('reviewRefused', { code: answer.code }) : t('reviewUnreadable') };
  }
  const quote = answer.data;
  if (quote.assetId !== assetId || parseAmount(quote.amount) !== parseAmount(sent)) return { rows: [], blocked: t('reviewUnreadable') };
  const fee = parseAmount(quote.fee);
  const feeRows: [string, string][] = [
    [t('reviewFee'), amount(formatAmount(fee), assetId)],
    [t('reviewFeeTotal'), amount(formatAmount(fee), assetId)],
  ];
  const verdict = termsVerdict(quote);
  switch (verdict.kind) {
    case 'ok':
      return {
        rows: [
          ...feeRows,
          [t('reviewTaken'), amount(formatAmount(parseAmount(sent) + fee), assetId)],
          [t('reviewLeftToday'), amount(verdict.leftAfter, assetId)],
        ],
        blocked: null,
      };
    case 'feeUnwired':
      return {
        rows: feeRows,
        blocked: t('reviewFeeUnwired', {
          fee: displayAmount(formatAmount(fee)),
          asset: assetId,
          code: quote.feeBlocker ?? 'bank.personal_transfer_fee_unwired',
        }),
      };
    case 'overPayment':
      return { rows: feeRows, blocked: t('reviewOverPayment', { limit: displayAmount(verdict.limit), asset: assetId }) };
    case 'overDaily':
      return { rows: feeRows, blocked: t('reviewOverDaily', { left: displayAmount(verdict.left), asset: assetId }) };
  }
}

export async function readPersonSendTerms(api: ApiClient, assetId: string, sent: string, signal?: AbortSignal): Promise<ReviewTerms> {
  const value = sent.trim();
  const answer = await api.call(BANK_TRANSFERS_QUOTE, { assetId, amount: value }, { signal });
  return personSendReview(answer, value, assetId);
}

export function personSendStepUp(assetId: string, input: Record<string, unknown>): StepUpBegin {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const fields: Record<string, string> = {
    transferId: text('transferId'),
    fromSpaceId: text('fromSpaceId'),
    toUserId: text('toUserId'),
    assetId,
    amount: text('amount'),
    ...(text('note') ? { note: text('note') } : {}),
    ...(text('reference') ? { reference: text('reference') } : {}),
    ...(text('requestId') ? { requestId: text('requestId') } : {}),
  };
  return { scope: 'bank.step_up.transfers.toUser', purpose: 'transfers.toUser', target: fields.toUserId, amount: fields.amount, fields };
}
