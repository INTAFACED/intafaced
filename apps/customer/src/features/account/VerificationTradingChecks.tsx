import { useMemo, useState, type FormEvent } from 'react';
import { countryOptions } from '../public';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { ChooseField, Choice, Key, TextField } from '@intafaced/ui/app';
import { Failure, Loading } from './app-parts';
import { verificationTradingCopy as copy } from './verification-trading-copy';
import { IDENTITY_KYC_TRADING_CHECKS_READ, IDENTITY_KYC_TRADING_CHECKS_RUN } from '@intafaced/contracts/identity-kyc-procedures';

type Words = 'paused' | 'unconfigured' | 'birthUnknown' | 'unconfirmed' | 'countryInvalid' | 'regionBlocked' | 'nameInvalid' | 'levelHeld';

const REFUSED: Readonly<Record<string, Words>> = {
  'kyc.screening_list_unset': 'paused',
  'kyc.trading_checks_unconfigured': 'unconfigured',
  'kyc.date_of_birth_unknown': 'birthUnknown',
  'kyc.country_unconfirmed': 'unconfirmed',
  'kyc.country_invalid': 'countryInvalid',
  'kyc.region_blocked': 'regionBlocked',
  'kyc.legal_name_invalid': 'nameInvalid',
  'kyc.level_held': 'levelHeld',
};

export function VerificationTradingChecks({
  disabled,
  onDone,
  levelHeld = false,
}: {
  disabled: boolean;
  onDone: (state: 'cleared' | 'held') => void;
  levelHeld?: boolean | null;
}) {
  const { api, userId } = useSession();
  const { t, Copy, requestedLocale } = copy.useCopy();
  const countries = useMemo(() => countryOptions(requestedLocale), [requestedLocale]);
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_TRADING_CHECKS_READ, undefined, { signal }),
    `verification-trading:${userId}`,
  );
  const [legalName, setLegalName] = useState('');
  const [country, setCountry] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ code: string | null; failure: Parameters<typeof Failure>[0]['result'] } | null>(null);

  if (resource.status === 'loading' || levelHeld === null) return <Loading />;
  if (resource.status === 'failed')
    return (
      <section className="app-stack app-stack--col" aria-label={t('form')} data-testid="verification__trading">
        <h2 className="app-head">
          <Copy k="failedTitle" />
        </h2>
        <Failure result={resource.failure} retry={reload} />
      </section>
    );
  const view = resource.data;
  const chosen = country ?? view.country ?? '';
  const chosenName = countries.find((c) => c.code === chosen)?.name ?? chosen;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setRefused(null);
    const answer = await api.call(IDENTITY_KYC_TRADING_CHECKS_RUN, {
      legalName: legalName.trim(),
      country: chosen,
      confirmed: confirmed as true,
    });
    setBusy(false);
    if (!answer.ok) return setRefused({ code: answer.code ?? null, failure: answer });
    reload();
    onDone(answer.data.state);
  }

  if (view.state !== 'not_run')
    return (
      <section className="app-stack app-stack--col" aria-label={t('form')} data-testid="verification__trading" data-state={view.state}>
        <h2 className="app-head">
          <Copy k={view.state === 'cleared' ? 'cleared' : 'held'} />
        </h2>
        <p role="status">
          <Copy k={view.state === 'cleared' ? 'clearedBody' : 'heldBody'} />
        </p>
      </section>
    );

  if (levelHeld)
    return (
      <section className="app-stack app-stack--col" aria-label={t('form')} data-testid="verification__trading" data-state="level_held">
        <h2 className="app-head">
          <Copy k="cleared" />
        </h2>
        <p role="status">
          <Copy k="levelHeldBody" />
        </p>
      </section>
    );

  const words = refused?.code ? REFUSED[refused.code] : undefined;
  return (
    <section className="app-stack app-stack--col" data-testid="verification__trading" data-state="not_run">
      <form className="app-stack app-stack--col" aria-label={t('form')} onSubmit={(event) => void submit(event)}>
        <h2 className="app-head">
          <Copy k="form" />
        </h2>
        <p className="app-label app-t2">
          <Copy k="intro" />
        </p>
        <TextField
          label={t('legalName')}
          formName="trading-legal-name"
          required
          minLength={2}
          maxLength={200}
          autoComplete="name"
          value={legalName}
          disabled={disabled || busy}
          onChange={(event) => setLegalName(event.target.value)}
          hint={t('legalNameHint')}
        />
        <ChooseField
          label={<Copy k="country" />}
          formName="trading-country"
          required
          value={chosen}
          disabled={disabled || busy}
          onChange={(value) => {
            setCountry(value);
            setConfirmed(false);
          }}
          options={[{ value: '', label: t('countryPick'), disabled: true }, ...countries.map((c) => ({ value: c.code, label: c.name }))]}
        />
        <Choice checked={confirmed} disabled={disabled || busy || !chosen} onChange={setConfirmed}>
          {t('confirm', { country: chosenName || '…' })}
        </Choice>
        <Key variant="lime" type="submit" disabled={disabled || busy || !chosen || !confirmed || legalName.trim().length < 2}>
          <Copy k={busy ? 'running' : 'run'} />
        </Key>
        {refused ? (
          words ? (
            <p className="app-pline" role="alert" data-code={refused.code ?? undefined}>
              {words === 'regionBlocked' ? t('regionBlocked', { country: chosenName }) : <Copy k={words} />}
            </p>
          ) : (
            <div role="alert" data-code={refused.code ?? undefined}>
              <Failure result={refused.failure} />
            </div>
          )
        ) : null}
      </form>
    </section>
  );
}
