import { Button, ButtonLink } from '@intafaced/ui/lit';
import { useWallet } from '../../../protocol';
import { usePublicStep } from '../../venue/public-reads';
import { uiCopy } from '../../../../shared/ui-copy';
import { deskCopy } from './desk-copy';
import { ticketPreviewCopy } from './ticket-preview-copy';

export function WalletStep({ testId }: { testId: string }) {
  const { t } = ticketPreviewCopy.useCopy();
  const wallet = useWallet();
  const first = wallet.wallets[0];
  if (wallet.status === 'connected' && wallet.guard !== null && !wallet.guard.ok)
    return (
      <Button tone="primary" data-testid={testId} onClick={() => void wallet.switchNetwork()}>
        {t('Switch go')}
      </Button>
    );
  if (first)
    return (
      <Button tone="primary" data-testid={testId} disabled={wallet.status === 'connecting'} onClick={() => void wallet.connect(first)}>
        {t('Connect go', { name: first.info.name })}
      </Button>
    );
  return (
    <ButtonLink tone="primary" href="/wallet/embedded" data-testid={testId}>
      {t('Make wallet go')}
    </ButtonLink>
  );
}

export function SignInStep({ why, testId }: { why: string; testId: string }) {
  const { t } = deskCopy.useCopy();
  return (
    <div className="lt-stack" data-testid={testId} data-step="sign-in">
      <p className="lt-hint">{why}</p>
      <ButtonLink tone="primary" href="/login">
        {t('Sign in to trade')}
      </ButtonLink>
    </div>
  );
}

export function NextStep({ owner }: { owner: string | null }) {
  const ui = uiCopy.useCopy().t;
  const step = usePublicStep();
  const desk = deskCopy.useCopy().t;
  const problem = useWallet().problem;
  if (step === 'sign-in') return <SignInStep why={desk('Sign in body')} testId="venue-next-step" />;
  if (step === 'verify')
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="verify">
        <p className="lt-hint">{ui('verifyFirst')}</p>
        <ButtonLink tone="primary" href="/verification">
          {ui('verifyNow')}
        </ButtonLink>
      </div>
    );
  if (!owner)
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="wallet">
        <WalletStep testId="venue-next-step-wallet" />
        {problem ? <p className="lt-refusal">{problem}</p> : null}
      </div>
    );
  return null;
}
