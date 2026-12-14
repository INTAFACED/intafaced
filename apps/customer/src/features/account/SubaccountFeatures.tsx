import { useState } from 'react';
import {
  IDENTITY_SUB_ACCOUNTS_ASSETS,
  IDENTITY_SUB_ACCOUNTS_GET_FEATURES,
  IDENTITY_SUB_ACCOUNTS_SET_FEATURES,
} from '@intafaced/contracts/identity-sub-accounts-procedures';
import { Key, PFoot, PLine, Row } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { Failure } from './kit-parts';
import { FEATURE_REFUSAL_KEYS, type Feature } from './sub-account-features';
import { subAccountFeaturesCopy as copy } from './sub-account-features-copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function SubaccountFeatures({ subAccountId }: { subAccountId: string }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<Feature | null>(null);
  const [failure, setFailure] = useState<Failed | null>(null);
  const features = useResource(
    (signal) =>
      userId && shown
        ? api.call(IDENTITY_SUB_ACCOUNTS_GET_FEATURES, { subAccountId }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `subaccount-features:${userId}:${subAccountId}:${shown}`,
  );
  const assets = useResource(
    (signal) =>
      userId && shown
        ? api.call(IDENTITY_SUB_ACCOUNTS_ASSETS, { subAccountId }, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `subaccount-assets:${userId}:${subAccountId}:${shown}`,
  );

  async function flip(feature: Feature, enabled: boolean) {
    if (busy) return;
    setBusy(feature);
    setFailure(null);
    try {
      const answer = await api.call(IDENTITY_SUB_ACCOUNTS_SET_FEATURES, { subAccountId, feature, enabled });
      if (!answer.ok) setFailure(answer);
      features.reload();
    } finally {
      setBusy(null);
    }
  }

  if (!shown) {
    return (
      <PLine>
        <Key variant="quiet" aria-label={`${t('title')} ${subAccountId}`} onClick={() => setShown(true)}>
          {t('open')}
        </Key>
      </PLine>
    );
  }
  const view = features.resource.status === 'ready' ? features.resource.data : null;
  const held = assets.resource.status === 'ready' ? assets.resource.data : null;
  const refusal = failure && failure.code ? FEATURE_REFUSAL_KEYS[failure.code] : undefined;
  return (
    <div className="app-panel__body app-stack app-stack--col" role="group" aria-label={t('title')}>
      <h3 className="app-subhead">{t('balancesTitle')}</h3>
      {assets.resource.status === 'loading' && <p className="app-label app-t2">{t('loading')}</p>}
      {assets.resource.status === 'failed' &&
        (assets.resource.failure.code === 'identity.sub_account_check_unavailable' ? (
          <p role="status">{t('assetsUnavailable')}</p>
        ) : (
          <Failure result={assets.resource.failure} retry={assets.reload} />
        ))}
      {held &&
        (held.balances.length === 0 ? (
          <p className="app-label app-t2">{t('balancesEmpty')}</p>
        ) : (
          <ul className="app-rows" data-testid="security__rows">
            {held.balances.map((balance) => (
              <li key={balance.assetId} className="app-pline" data-testid="security__row">
                {balance.amount} {balance.assetId}
              </li>
            ))}
          </ul>
        ))}
      <h3 className="app-subhead">{t('featuresTitle')}</h3>
      <p className="app-label app-t2">{t('featuresBody')}</p>
      {features.resource.status === 'loading' && <p className="app-label app-t2">{t('loading')}</p>}
      {features.resource.status === 'failed' && <Failure result={features.resource.failure} retry={features.reload} />}
      {view && (
        <>
          {!view.published && <p className="app-label app-t2">{t('unpublished')}</p>}
          {view.frozen && <p className="app-label app-t2">{t('frozenNote')}</p>}
          <ul className="app-rows" data-testid="security__rows">
            {view.features.map((row) => {
              const name = t(`feature_${row.feature}` as 'feature_spot');
              return (
                <li key={row.feature} data-testid="security__row">
                  <Row
                    name={
                      <span>
                        {name}: {row.enabled ? t('on') : t('off')}
                        {row.feature === 'futures' && !row.enabled && <> · {t('futuresParked')}</>}
                        {row.feature !== 'futures' && !row.offered && !row.enabled && <> · {t('notOffered')}</>}
                      </span>
                    }
                    trailing={
                      row.enabled ? (
                        <Key
                          variant="grey"
                          disabled={busy !== null || view.frozen}
                          aria-label={t('turnOff', { feature: name })}
                          onClick={() => void flip(row.feature, false)}
                        >
                          {busy === row.feature ? t('working') : t('off')}
                        </Key>
                      ) : (
                        <Key
                          variant="grey"
                          disabled={busy !== null || view.frozen || !row.offered}
                          aria-label={t('turnOn', { feature: name })}
                          onClick={() => void flip(row.feature, true)}
                        >
                          {busy === row.feature ? t('working') : t('on')}
                        </Key>
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
      {failure && (refusal ? <p role="alert">{t(refusal as 'refusedUnset')}</p> : <Failure result={failure} />)}
      <PFoot bare>
        <Key variant="quiet" disabled={busy !== null} onClick={() => setShown(false)}>
          {t('close')}
        </Key>
      </PFoot>
    </div>
  );
}
