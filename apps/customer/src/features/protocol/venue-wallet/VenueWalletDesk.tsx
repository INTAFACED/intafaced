import type { ReactNode } from 'react';
import { Key, Pane, Stats } from '@intafaced/ui/app';
import { NO_FIGURE } from '../../../shared/money';
import { walletRestCopy } from '../wallet/wallet-rest-copy';
import { FlowDesk, type FlowState, type FlowSteps } from '../wallet/FlowDesk';
import { venueWalletCopy } from './venue-wallet-copy';

type Slot =
  | 'terms'
  | 'keys'
  | 'step'
  | 'balance'
  | 'amount'
  | 'deposit'
  | 'depositSaid'
  | 'destination'
  | 'withdraw'
  | 'withdrawSaid'
  | 'follow'
  | 'lock';

type Props = { state: FlowState; steps: FlowSteps; connected: boolean; locked: boolean } & Record<Slot, ReactNode>;

export function VenueWalletDesk(props: Props) {
  const { state, steps, connected, locked, terms, keys, step, balance, amount, deposit, depositSaid } = props;
  const { destination, withdraw, withdrawSaid, follow, lock } = props;
  const { t } = venueWalletCopy.useCopy();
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
              testId="venue-desk-summary"
              foot={
                <Key variant="line" href="/wallet">
                  {rest('allWallets')}
                </Key>
              }
            >
              <p className="wl-note">{t('summaryAddress')}</p>
              <p className="wl-note">{t('summarySign')}</p>
            </Pane>
            {terms ? (
              <Pane title={t('termsTitle')} testId="venue-desk-terms">
                {terms}
              </Pane>
            ) : null}
          </>
        }
        testId="venue-desk"
      >
        <Pane
          testId="venue-desk-connection"
          foot={
            keys ? (
              <div className="wl-keys" data-start="">
                {keys}
              </div>
            ) : undefined
          }
        >
          {step}
        </Pane>
        {connected ? null : (
          <Pane title={t('deskDoTitle')} flush testId="venue-desk-does">
            <table className="wl-table wl-table--side wl-table--checks">
              <thead>
                <tr>
                  <th scope="col">{t('deskColAction')}</th>
                  <th scope="col">{t('deskColHow')}</th>
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    [t('deposit'), t('deskDoDeposit')],
                    [t('withdraw'), t('deskDoWithdraw')],
                    [t('onItsWay'), t('deskDoOnItsWay')],
                    [t('deskLock'), t('deskDoLock')],
                  ] as const
                ).map(([what, how]) => (
                  <tr key={what}>
                    <th scope="row">{what}</th>
                    <td>{how}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Pane>
        )}
        {connected ? null : (
          <Pane title={t('actionsTitle')} sub={rest('afterConnectWhy')} fill testId="venue-desk-after">
            <Stats
              label={t('actionsTitle')}
              items={[
                { key: 'balance', label: rest('venueBalance'), value: NO_FIGURE, sub: rest('afterConnect') },
                { key: 'way', label: t('onItsWay'), value: NO_FIGURE, sub: rest('afterConnect') },
                { key: 'until', label: t('connectedUntil'), value: NO_FIGURE, sub: rest('afterConnect') },
              ]}
            />
          </Pane>
        )}
        {connected ? (
          <Pane title={t('actionsTitle')} sub={t('actionsNote')} flush testId="venue-desk-actions">
            <div className="wl-cells">
              <div className="wl-cell" data-cell="balance">
                {balance}
                {locked ? <p className="wl-note">{t('deskBalanceLocked')}</p> : null}
              </div>
              <div className="wl-cell" data-cell="move">
                {amount}
                <div className="wl-keys" data-start="">
                  {deposit}
                </div>
                {depositSaid}
              </div>
              <div className="wl-cell" data-cell="out">
                {destination}
                <div className="wl-keys" data-start="">
                  {withdraw}
                </div>
                {withdrawSaid}
              </div>
            </div>
            <div className="wl-follow">{follow}</div>
            {lock}
          </Pane>
        ) : null}
      </FlowDesk>
    </div>
  );
}
