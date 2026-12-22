import type { ReactNode } from 'react';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { useReturnLocation } from '../../../../app/location';
import { safeReturnTo } from '../../../../app/navigation';
import { useAppProduct } from '@intafaced/ui/product';
import { useWallet } from '../../../protocol';
import { usePublicStep } from '../../venue/public-reads';
import { uiCopy } from '../../../../shared/ui-copy';
import { deskCopy } from './desk-copy';
import { ticketPreviewCopy } from './ticket-preview-copy';

type StepTone = 'primary' | 'secondary';

export function WalletStep({ testId, tone = 'primary' }: { testId: string; tone?: StepTone }) {
  const { t } = ticketPreviewCopy.useCopy();
  const wallet = useWallet();
  const first = wallet.wallets[0];
  if (wallet.status === 'connected' && wallet.guard !== null && !wallet.guard.ok)
    return (
      <Button tone={tone} data-testid={testId} onClick={() => void wallet.switchNetwork()}>
        {t('Switch go')}
      </Button>
    );
  if (first)
    return (
      <Button tone={tone} data-testid={testId} disabled={wallet.status === 'connecting'} onClick={() => void wallet.connect(first)}>
        {t('Connect go', { name: first.info.name })}
      </Button>
    );
  return (
    <ButtonLink tone={tone} href="/wallet/embedded" data-testid={testId}>
      {t('Make wallet go')}
    </ButtonLink>
  );
}

export function SignInLink({ children, tone = 'primary' }: { children: ReactNode; tone?: StepTone }) {
  const here = useReturnLocation();
  const desktop = useAppProduct() === 'desktop';
  return (
    <ButtonLink tone={tone} href={desktop ? `/login?redirect=${encodeURIComponent(safeReturnTo(here))}` : '/login'}>
      {children}
    </ButtonLink>
  );
}

export function SignInStep({ why, testId, tone }: { why: string; testId: string; tone?: StepTone }) {
  const { t } = deskCopy.useCopy();
  return (
    <div className="lt-stack" data-testid={testId} data-step="sign-in">
      <p className="lt-hint">{why}</p>
      <SignInLink tone={tone}>{t('Sign in to trade')}</SignInLink>
    </div>
  );
}

export function NextStep({ owner }: { owner: string | null }) {
  const ui = uiCopy.useCopy().t;
  const step = usePublicStep();
  const desk = deskCopy.useCopy().t;
  const problem = useWallet().problem;
  const tone = useAppProduct() === 'desktop' ? 'secondary' : 'primary';
  if (step === 'sign-in') return <SignInStep why={desk('Sign in body')} testId="venue-next-step" tone={tone} />;
  if (step === 'verify')
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="verify">
        <p className="lt-hint">{ui('verifyFirst')}</p>
        <ButtonLink tone={tone} href="/verification">
          {ui('verifyNow')}
        </ButtonLink>
      </div>
    );
  if (!owner)
    return (
      <div className="lt-stack" data-testid="venue-next-step" data-step="wallet">
        <WalletStep testId="venue-next-step-wallet" tone={tone} />
        {problem ? <p className="lt-refusal">{problem}</p> : null}
      </div>
    );
  return null;
}
