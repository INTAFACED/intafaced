import { KYC_LADDER_LEVELS } from '@intafaced/contracts/identity-kyc-levels';
import { verificationStatus } from '../../../account';
import { useSession } from '../../../session';
import { useResource } from '../../../../shared/resource';
import { Key, Fail, Note } from '@intafaced/ui/app';
import { marketsCopy } from './copy';
import { callAs } from '../../../../shared/api';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';

const TRADE_LEVEL = KYC_LADDER_LEVELS.indexOf('basic');

export type TradeAccessState =
  | { kind: 'verify' }
  | { kind: 'pending' }
  | { kind: 'verified'; level: Exclude<(typeof KYC_LADDER_LEVELS)[number], 'none'> }
  | { kind: 'unread' };

export function tradeAccess(
  answer: { tier: (typeof KYC_LADDER_LEVELS)[number]; records: readonly { status: string }[] } | null,
): TradeAccessState {
  if (answer === null) return { kind: 'unread' };
  if (answer.tier !== 'none' && KYC_LADDER_LEVELS.indexOf(answer.tier) >= TRADE_LEVEL) return { kind: 'verified', level: answer.tier };
  return answer.records[0]?.status === 'pending' ? { kind: 'pending' } : { kind: 'verify' };
}

export function useTradeAccess(): TradeAccessState | null {
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `trade-access:${userId ?? 'guest'}`,
  );
  if (!userId || resource.status === 'loading') return null;
  return tradeAccess(resource.status === 'ready' ? resource.data : null);
}

const LEVEL_WORD: Record<Exclude<(typeof KYC_LADDER_LEVELS)[number], 'none'>, 'Level basic' | 'Level full' | 'Level institutional'> = {
  basic: 'Level basic',
  full: 'Level full',
  institutional: 'Level institutional',
};

export function TradeAccess() {
  const { api, userId } = useSession();
  const { t } = marketsCopy.useCopy();
  const { resource, reload } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit: 1 }, verificationStatus(userId, 1), { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `trade-access:${userId ?? 'guest'}`,
  );
  if (!userId || resource.status === 'loading') return null;
  const state = tradeAccess(resource.status === 'ready' ? resource.data : null);
  if (state.kind === 'unread')
    return (
      <div data-testid="trade-access" data-state="unread">
        <Fail
          name={t('Access unread')}
          action={
            <Key variant="quiet" onPress={reload}>
              {t('Try again')}
            </Key>
          }
        />
      </div>
    );
  if (state.kind === 'verified')
    return (
      <div data-testid="trade-access" data-state="verified" data-level={state.level} className="app-gridpair app-label">
        <strong>{t('Verified to trade')}</strong>
        <span className="app-t2">{t('Access level', { level: t(LEVEL_WORD[state.level]) })}</span>
      </div>
    );
  return (
    <div data-testid="trade-access" data-state={state.kind}>
      <Note
        name={t(state.kind === 'pending' ? 'Verification pending' : 'Verify to trade')}
        sub={t(state.kind === 'pending' ? 'Access pending body' : 'Access verify body')}
        keys={
          <Key variant="line" href="/verification">
            {t(state.kind === 'pending' ? 'See your request' : 'Verify now')}
          </Key>
        }
      />
    </div>
  );
}
