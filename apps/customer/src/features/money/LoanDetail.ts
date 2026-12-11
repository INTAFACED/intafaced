import type { ApiResult } from '../../shared/api';
import type { loanDetailCopy } from './loan-detail-copy';
import { withCode } from '../../shared/reference';

type Copy = ReturnType<typeof loanDetailCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function loanRefusal(t: Copy, failure: Pick<Failed, 'code' | 'message' | 'reason'>): string {
  const code = failure.code ?? '';
  const words =
    code === 'bank.loan_fee_unset'
      ? t('feeUnset')
      : code === 'bank.loan_payoff_window_unset'
        ? t('windowUnset')
        : code === 'bank.loan_closed'
          ? t('closed')
          : code === 'bank.loan_liquidating'
            ? t('liquidating')
            : code === 'bank.loan_fee_unsupported'
              ? t('feeUnsupported')
              : code === 'bank.loan_terms_missing'
                ? t('termsMissing')
                : code === 'bank.statement_too_large'
                  ? t('stTooLarge')
                  : code === 'bank.statement_range'
                    ? t('stRange')
                    : code === 'bank.ledger_outcome_unknown'
                      ? t('outcomeUnknown')
                      : code === 'bank.accrual_backlog'
                        ? t('backlog')
                        : code === 'bank.loan_not_drawable'
                          ? t('notDrawn')
                          : code === 'bank.loan_not_found'
                            ? t('notYours')
                            : failure.message;
  return code.includes('.') ? withCode(words, code, (shown) => t('reference', { code: shown })) : words;
}

export function loanStatementMonth(month: string): { from: string; to: string } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { from: new Date(Date.UTC(year, index, 1)).toISOString(), to: new Date(Date.UTC(year, index + 1, 1)).toISOString() };
}
