import { useState } from 'react';
import { ErrLine, Icon, Key, Panel, PanelKeys, Row, Rows, Sheet, TextField } from '@intafaced/ui/app';
import { betaHidden } from '../../../app/feature-registry';
import { useResource } from '../../../shared/resource';
import { isTestBuild } from '../../../shared/test-build';
import { payCopy } from '../copy';
import { offerCopy } from '../p2p-offer-copy';
import type { PersonalPayApi } from '../pay-api';
import { boardCopy } from '../p2p-board/board-copy';
import { usePosting } from '../p2p-board/Offers';
import { eligibilityReason } from '../personal/Eligibility';
import { eligibilityCopy } from '../personal/p2p-eligibility-copy';
import { p2pDepth } from '../personal/p2p-depth-copy';
import { id } from '../schemas';
import { AppState } from './parts';

const LEVEL = { 'tier.basic': 'levelBasic', 'tier.full': 'levelFull', 'tier.institutional': 'levelInstitutional' } as const;
const ACCESS = '/p2p/access';

type Props = { pay: PersonalPayApi; userId: string | null; openOffer: (offerId: string) => void };

export function useVerification({ pay, userId, openOffer }: Props) {
  const { t } = boardCopy.useCopy();
  const needs = eligibilityCopy.useCopy();
  const [open, setOpen] = useState(false);
  const { resource, reload } = useResource((signal) => pay.eligibility(signal), `pay:p2p-eligibility:${userId}`);
  const check = resource.status === 'ready' ? resource.data.checks.find((one) => one.id === 'verification') : undefined;
  const level = check?.state === 'met' ? LEVEL[check.reason as keyof typeof LEVEL] : undefined;
  const word = level ? t(level) : check?.state === 'not_met' ? t('levelNeeded') : resource.status === 'loading' ? '' : t('levelUnread');
  const row = (
    <Panel label={t('verification')}>
      <Row
        size="one"
        onPress={() => setOpen(true)}
        testId="p2p-verification"
        lead={<Icon name="people" small />}
        name={t('verification')}
        trailing={<span className="app-label app-t2">{word}</span>}
        chevron
      />
    </Panel>
  );
  const sheet = open ? (
    <Sheet title={t('verification')} test={isTestBuild()} onClose={() => setOpen(false)}>
      <h3 className="app-head">{needs.t('title')}</h3>
      <div className="app-box" role="region" aria-label={needs.t('title')} data-testid="p2p-eligibility">
        <AppState resource={resource} retry={reload}>
          {({ checks }) => (
            <Rows>
              {checks.map((one) => {
                const href = one.id === 'verification' ? '/verification' : one.state === 'not_met' ? (one.fix ?? undefined) : undefined;
                const leads = href !== undefined && !betaHidden(href);
                return (
                  <li key={one.id} className="app-p2p-wraps" data-check={one.id} data-state={one.state}>
                    <Row
                      href={leads ? href : undefined}
                      name={needs.t(`check_${one.id}` as const)}
                      sub={eligibilityReason(needs.t, one)}
                      trailing={<span className="app-label app-t2">{needs.t(`state_${one.state}` as const)}</span>}
                      chevron={leads}
                    />
                  </li>
                );
              })}
            </Rows>
          )}
        </AppState>
      </div>
      <NextSteps />
      <OpenOffer
        onOpen={(offerId) => {
          setOpen(false);
          openOffer(offerId);
        }}
      />
    </Sheet>
  ) : null;
  return { row, sheet, resource, reload };
}

export function NextSteps() {
  const { t } = p2pDepth.useCopy();
  const posting = usePosting();
  const moves = [
    { words: t('offersNoneDeposit'), href: '/wallet/venue' },
    { words: t('offersNoneConvert'), href: '/trade/convert' },
    ...(betaHidden(ACCESS) ? [] : [{ words: payCopy.t('tradingAccess'), href: ACCESS }]),
  ];
  const steps = posting.href === undefined ? [...moves, posting] : [posting, ...moves];
  return (
    <div className="app-box" data-testid="p2p-moves">
      <Rows>
        {steps.map(({ words, href }) => (
          <li key={words} className="app-p2p-wraps">
            <Row size="one" href={href} name={words} chevron={href !== undefined} />
          </li>
        ))}
      </Rows>
    </div>
  );
}

function OpenOffer({ onOpen }: { onOpen: (offerId: string) => void }) {
  const { t } = offerCopy.useCopy();
  const [reference, setReference] = useState('');
  const [invalid, setInvalid] = useState(false);
  return (
    <form
      className="app-p2p-amount"
      onSubmit={(event) => {
        event.preventDefault();
        const offerId = reference.trim();
        const valid = id.safeParse(offerId).success;
        setInvalid(!valid);
        if (valid) onOpen(offerId);
      }}
    >
      <h3 className="app-head">{t('known')}</h3>
      <TextField
        label={t('knownId')}
        autoComplete="off"
        maxLength={36}
        value={reference}
        onChange={(event) => setReference(event.target.value)}
      />
      {invalid ? <ErrLine>{t('invalidId')}</ErrLine> : null}
      <PanelKeys even>
        <Key variant="line" type="submit">
          {t('inspect')}
        </Key>
      </PanelKeys>
    </form>
  );
}
