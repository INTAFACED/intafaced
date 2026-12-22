import type { ReactNode } from 'react';
import { Key, Pairs, Pane, PaneRow } from '@intafaced/ui/app';
import { walletRestCopy } from '../wallet/wallet-rest-copy';
import { FlowDesk, type FlowState, type FlowSteps } from '../wallet/FlowDesk';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import { venueDepositCopy } from './venue-deposit-copy';

type Props = {
  state: FlowState;
  steps: FlowSteps;
  provider: string;
  made: boolean;
  summary: readonly string[];
  offer: { export: boolean; recovery: boolean } | null;
} & Record<'create' | 'opening' | 'facts' | 'venue' | 'session' | 'own' | 'deposit', ReactNode>;

export function EmbeddedWalletDesk(props: Props) {
  const { state, steps, provider, made, summary, offer, create, opening, facts, venue, session, own, deposit } = props;
  const { t } = embeddedWalletCopy.useCopy();
  const depositWords = venueDepositCopy.useCopy().t;
  const rest = walletRestCopy.useCopy().t;
  return (
    <div className="wl-flow" data-route="wallet">
      <FlowDesk
        title={t('title')}
        description={t('description')}
        state={state}
        steps={steps}
        sideLabel={t('summaryTitle')}
        side={
          <>
            <Pane
              title={t('summaryTitle')}
              testId="embedded-desk-summary"
              foot={
                <Key variant="line" href="/wallet">
                  {rest('allWallets')}
                </Key>
              }
            >
              {summary.map((line) => (
                <p key={line} className="wl-note">
                  {line}
                </p>
              ))}
            </Pane>
            {offer ? (
              <Pane title={t('offerTitle')} testId="embedded-desk-offer">
                <Pairs
                  label={t('offerTitle')}
                  items={[
                    { key: 'kept', label: t('offerKeptBy'), value: provider },
                    { key: 'export', label: t('offerExport'), value: t(offer.export ? 'offered' : 'notOffered') },
                    { key: 'recovery', label: t('offerRecovery'), value: t(offer.recovery ? 'offered' : 'notOffered') },
                  ]}
                />
              </Pane>
            ) : null}
            {made && own ? <Pane testId="embedded-desk-own">{own}</Pane> : null}
          </>
        }
        testId="embedded-desk"
      >
        <PaneRow cols={made && venue ? 'minmax(0, 3fr) minmax(0, 2fr)' : 'minmax(0, 1fr)'}>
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
        {made ? null : (
          <Pane title={rest('madeTitle')} sub={rest('madeWhy')} flush fill testId="embedded-desk-after">
            <table className="wl-table wl-table--side wl-table--checks" aria-label={rest('madeTitle')}>
              <tbody>
                {(
                  [
                    [t('walletAddress'), rest('afterCreate')],
                    [t('walletProvider'), provider],
                    [t('venueTitle'), rest('afterCreate')],
                  ] as const
                ).map(([what, now]) => (
                  <tr key={what}>
                    <th scope="row">{what}</th>
                    <td>{now}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Pane>
        )}
        {session ? <Pane testId="embedded-desk-session">{session}</Pane> : null}
        {made ? <Pane testId="embedded-desk-deposit">{deposit}</Pane> : null}
      </FlowDesk>
    </div>
  );
}
