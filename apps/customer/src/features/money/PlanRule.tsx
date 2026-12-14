import { Failure, Loading } from '../../shared/ui';
import type { Resource } from '../../shared/resource';
import { formatAmount, parseAmount } from '../../shared/money';
import { useSession } from '../session';
import { funds, useBankRecord } from './components';
import type { AccountTerms } from './contracts';
import { planRuleCopy } from './plan-rule-copy';
import { RefusalCode } from '../../shared/RefusalCode';
import { withCode } from '../../shared/reference';
import { BANK_ACCOUNTS_FEATURES } from '@intafaced/contracts/bank-accounts-procedures';

function ruleParts(resource: Resource<AccountTerms>): { words: string; code: string | null } | null {
  const { t } = planRuleCopy;
  if (resource.status === 'loading') return null;
  if (resource.status === 'failed') {
    const code = resource.failure.code;
    if (code === 'bank.account_terms_unset') return { words: t('unset'), code };
    if (code === 'bank.company_account_unwired') return { words: t('company'), code };
    return null;
  }
  const terms = resource.data;
  if (terms.overdraftFee === null) return { words: t('noOverdraft', { tier: terms.tier }), code: null };
  return {
    words: t('overdraft', { tier: terms.tier, fee: funds(terms.overdraftFee, terms.currency) }),
    code: terms.overdraftBlocker ?? 'bank.overdraft_switched_off',
  };
}

export function planRuleLine(resource: Resource<AccountTerms>): string | null {
  const parts = ruleParts(resource);
  if (!parts) return null;
  return withCode(parts.words, parts.code, (code) => planRuleCopy.t('reference', { code }));
}

export function overBalanceProblem(resource: Resource<AccountTerms>, from: { balance: string; assetId: string }, asked: unknown) {
  if (typeof asked !== 'string') return null;
  let wanted: bigint;
  let held: bigint;
  try {
    wanted = parseAmount(asked.trim());
    held = parseAmount(from.balance);
  } catch {
    return null;
  }
  if (wanted <= held) return null;
  const over = planRuleCopy.t('overBalance', {
    shortfall: funds(formatAmount(wanted - held), from.assetId),
    balance: funds(from.balance, from.assetId),
  });
  const rule = planRuleLine(resource);
  return rule ? `${over} ${rule}` : over;
}

export function PlanRuleText({ resource, reload }: { resource: Resource<AccountTerms>; reload?: () => void }) {
  planRuleCopy.useCopy();
  if (resource.status === 'loading') return <Loading />;
  const parts = ruleParts(resource);
  if (!parts) return resource.status === 'failed' ? <Failure result={resource.failure} retry={reload} /> : null;
  return (
    <>
      {parts.words}
      {parts.code && (
        <>
          {' '}
          <RefusalCode className="lt-muted" code={parts.code} line={(code) => planRuleCopy.t('reference', { code })} />
        </>
      )}
    </>
  );
}

export function usePlanTerms() {
  const { profiles } = useSession();
  return useBankRecord(BANK_ACCOUNTS_FEATURES, { profile: profiles.active });
}

export function PlanRule({ plan }: { plan: ReturnType<typeof usePlanTerms> }) {
  const { t } = planRuleCopy.useCopy();
  return (
    <div data-testid="plan-rule">
      <h4 className="bd-subhead">{t('title')}</h4>
      <div className="lt-muted">
        <PlanRuleText resource={plan.resource} reload={plan.reload} />
      </div>
    </div>
  );
}
