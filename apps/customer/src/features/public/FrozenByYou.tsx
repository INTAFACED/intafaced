import { useState } from 'react';
import { useTimeout } from '../../shared/outside';
import type { AccountRestriction } from '@intafaced/contracts/identity-account-status';
import { Button } from '@intafaced/ui/lit';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { accountStatusCopy, selfFreezeCopy } from '../account';
import { frozenByYouCopy } from './frozen-by-you-copy';

export function FrozenByYou({
  freeze,
  onContinue,
  onSecurity,
  heading = 'h1',
}: {
  freeze: AccountRestriction;
  onContinue: () => void;
  onSecurity: () => void;
  heading?: 'h1' | 'none';
}) {
  const { t, languageFor } = frozenByYouCopy.useCopy();
  const freezeCopy = selfFreezeCopy.useCopy();
  const status = accountStatusCopy.useCopy();
  const { timeZone } = usePreferences();
  const byAsk = freeze.lift.by === 'owner_after_ask';
  const lift = freeze.lift.by === 'owner_after_wait' || freeze.lift.by === 'owner_after_ask' ? freeze.lift.availableAt : null;
  const notAsked = freeze.lift.by === 'owner_after_ask' && freeze.lift.askedAt === null;
  const liftAt = lift === null ? NaN : Date.parse(lift);
  const [now, setNow] = useState(() => Date.now());
  useTimeout(() => setNow(Date.now()), liftAt > now ? Math.min(liftAt - now + 50, 2 ** 31 - 1) : null, now);
  const liftKey = notAsked ? 'liftAsk' : Number.isNaN(liftAt) ? 'liftUnset' : byAsk ? 'liftAsked' : liftAt > now ? 'liftAt' : 'liftNow';
  return (
    <section
      data-testid="frozen-by-you"
      data-state="frozen_self"
      className="lt-stack"
      role="status"
      aria-labelledby={heading === 'h1' ? 'frozen-by-you-title' : undefined}
      aria-label={heading === 'none' ? freezeCopy.t('frozenTitle') : undefined}
    >
      {heading === 'h1' && (
        <h1 id="frozen-by-you-title" lang={freezeCopy.languageFor('frozenTitle')}>
          {freezeCopy.t('frozenTitle')}
        </h1>
      )}
      {freeze.since && (
        <p data-testid="frozen-by-you__since" lang={languageFor('since')}>
          {t('since', { date: stamp(freeze.since, timeZone) })}
        </p>
      )}
      <p lang={languageFor('body')}>{t('body')}</p>
      {freeze.blocks.length > 0 ? (
        <>
          <p lang={languageFor('stops')}>{t('stops')}</p>
          <ul data-testid="frozen-by-you__stops">
            {freeze.blocks.map((action) => (
              <li key={action} data-action={action} lang={status.languageFor(`action_${action}`)}>
                {status.t(`action_${action}`)}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p lang={languageFor('stopsNothing')}>{t('stopsNothing')}</p>
      )}
      <p
        data-testid="frozen-by-you__lift"
        data-lift={liftKey}
        lang={liftKey === 'liftUnset' ? freezeCopy.languageFor('liftWaitUnset') : languageFor(liftKey)}
      >
        {liftKey === 'liftAt'
          ? t('liftAt', { date: stamp(lift!, timeZone) })
          : liftKey === 'liftAsked'
            ? t('liftAsked', { date: stamp(lift!, timeZone) })
            : liftKey === 'liftUnset'
              ? freezeCopy.t('liftWaitUnset')
              : t(liftKey)}
      </p>
      <div className="lt-actions">
        <Button tone="primary" onClick={onSecurity}>
          {t('security')}
        </Button>
        <Button tone="secondary" onClick={onContinue}>
          {t('continue')}
        </Button>
      </div>
    </section>
  );
}
