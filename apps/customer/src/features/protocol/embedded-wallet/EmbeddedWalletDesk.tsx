import type { ReactNode } from 'react';
import { Pane, PaneRow } from '@intafaced/ui/app';
import { FlowDesk, type FlowState, type FlowSteps } from '../wallet/FlowDesk';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { venueDepositCopy } from './venue-deposit-copy';

type Props = {
  state: FlowState;
  steps: FlowSteps;
  provider: string;
  made: boolean;
  summary: readonly string[];
} & Record<'create' | 'opening' | 'facts' | 'venue' | 'session' | 'own' | 'deposit', ReactNode>;

export function EmbeddedWalletDesk(props: Props) {
  const { state, steps, provider, made, summary, create, opening, facts, venue, session, own, deposit } = props;
  const { t } = embeddedWalletCopy.useCopy();
  const depositWords = venueDepositCopy.useCopy().t;
  return (
    <div className="wl-flow" data-route="wallet">
      <FlowDesk
        title={t('title')}
        description={t('description')}
        back={
          <a className="wl-link" href="/wallet">
            {t('backToWallet')}
          </a>
        }
        state={state}
        steps={steps}
        sideLabel={t('summaryTitle')}
        side={
          <Pane title={t('summaryTitle')} testId="embedded-desk-summary">
            {summary.map((line) => (
              <p key={line} className="wl-note">
                {line}
              </p>
            ))}
          </Pane>
        }
        testId="embedded-desk"
      >
        <PaneRow cols={made ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)'}>
          <Pane
            testId="embedded-desk-wallet"
            foot={
              create ? (
                <div className="wl-keys" data-start="">
                  {create}
                </div>
              ) : undefined
            }
          >
            <section data-panel="embedded-wallet">
              {opening}
              {facts}
            </section>
          </Pane>
          {venue ? <Pane testId="embedded-desk-venue">{venue}</Pane> : null}
        </PaneRow>
        {made ? null : (
          <Pane title={t('deskSoonTitle')} flush testId="embedded-desk-soon">
            <table className="wl-table wl-table--side wl-table--checks">
              <thead>
                <tr>
                  <th scope="col">{t('deskColPart')}</th>
                  <th scope="col">{t('deskColWhat')}</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    [t('walletTitle'), t('recordNote', { provider })],
                    [t('venueTitle'), t('venueNote')],
                    [t('sessionTitle'), t('deskSoonSession')],
                    [t('ownTitle'), t('ownNote', { provider })],
                    [depositWords('title'), depositWords('intro')],
                  ] as const
                ).map(([part, what]) => (
                  <tr key={part}>
                    <th scope="row">{part}</th>
                    <td>{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Pane>
        )}
        {session ? <Pane testId="embedded-desk-session">{session}</Pane> : null}
        {made ? (
          <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
            <Pane testId="embedded-desk-own">{own}</Pane>
            <Pane testId="embedded-desk-deposit">{deposit}</Pane>
          </PaneRow>
        ) : null}
      </FlowDesk>
    </div>
  );
}
