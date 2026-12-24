import { Suspense, useState, type ReactNode } from 'react';
import {
  ArrivalCard,
  Col,
  Door,
  EmptyPreview,
  Figures,
  Icon,
  Key,
  Note,
  Pane,
  PLine,
  Panel,
  PanelKeys,
  Row,
  Rows,
  Tag,
  Workspace,
  Press,
} from '@intafaced/ui/app';
import { activityDeskCopy } from './activity-desk-copy';
import { BANK_DEPOSITS_PENDING, type BankDepositPending } from '@intafaced/contracts/bank-deposit-procedures';
import { authoredRefusal } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { WalletBar } from '../../trade';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { placeWord } from './ActivityEntry';

const MoveMoneySheet = lazyPart(() => import('../move/MoveMoneySheet').then((m) => ({ default: m.MoveMoneySheet })), STAY_ON_PAGE);
import { amountIn, moneyText, type Entry, type Place } from './activity-entries';
import { activityPageCopy } from './activity-page-copy';
import { viewHref } from './activity-view';
import { isHiddenPath } from './deps';

const DESK = '/trade/positions';
type Arriving = BankDepositPending['items'][number];

export function useArriving(on: boolean): Arriving | null {
  const { api, userId } = useSession();
  const { resource } = useResource(
    async (signal) => (on ? api.call(BANK_DEPOSITS_PENDING, undefined, { signal }) : authoredRefusal('aborted', { key: 'beforeDispatch' })),
    `activity-arriving:${userId}:${on ? 'on' : 'off'}`,
  );
  return on && resource.status === 'ready' ? (resource.data.items[0] ?? null) : null;
}

export function OnItsWay({ entry, hidden }: { entry: Entry; hidden: boolean }) {
  const { t } = activityPageCopy.useCopy();
  return (
    <Col>
      <div className="app-actarrival" data-testid="money-on-its-way" data-ref={entry.ref} aria-live="polite">
        <ArrivalCard
          label={t('On its way', { what: entry.title })}
          title={
            entry.money.amount === null ? (
              hidden ? (
                '••••'
              ) : (
                t('Not known')
              )
            ) : (
              <Big amount={hidden ? '••••' : moneyText(entry.money.amount)} asset={entry.money.asset} />
            )
          }
          sub={t('On its way words')}
          stages={[
            { label: t('Signed'), state: 'done' },
            { label: t('On the network'), state: 'now' },
            { label: t('Credited by the venue'), state: 'next' },
          ]}
        />
      </div>
    </Col>
  );
}

const Big = ({ amount, asset }: { amount: string; asset: string }) => (
  <span className="app-fig app-num app-mask">
    {amount} <span className="app-label app-t2">{asset}</span>
  </span>
);

const GHOST = [
  { icon: 'trade', title: 'Bought {asset}', asset: 'BTC', place: 'trading', time: '14:36', status: 'Filled' },
  {
    icon: 'deposit',
    title: 'Deposit to trading account',
    asset: 'USDC',
    place: 'wallet',
    time: '14:32',
    status: 'Completed',
  },
  { icon: 'clock', title: 'buy resting', asset: 'BTC limit', place: 'trading', time: '09:05', status: 'Set aside' },
  { icon: 'receive', title: 'Received {asset}', asset: 'USDC', place: 'wallet', time: '18:40', status: 'Completed' },
] as const;

export function ConnectNote() {
  const { t } = activityPageCopy.useCopy();
  return (
    <div className="app-actconnect" data-testid="money-connect">
      <Note center tight name={t('Connect to list')} sub={t('Connect to list words')} />
      <WalletBar />
    </div>
  );
}

export function ActivityEmpty({
  bySource,
  connect,
  unit,
  arriving,
  hidden,
}: {
  bySource: boolean;
  connect: boolean;
  unit: string;
  arriving: Arriving | null;
  hidden: boolean;
}) {
  const { t } = activityPageCopy.useCopy();
  const [moving, setMoving] = useState(false);
  const deposit = () => setMoving(true);
  const place = (shown: Place) => placeWord(bySource ? shown : 'main', t);
  const desk = isHiddenPath(DESK) ? null : DESK;
  const shows: readonly (readonly ['money' | 'trade' | 'pay', string, string])[] = bySource
    ? [
        ['money', t('Your wallet'), t('Wallet shows')],
        ['trade', t('Trading account'), t('Trading shows')],
        ['pay', t('Spending account'), t('Spending shows')],
      ]
    : [['money', t('Main account'), t('Main shows')]];
  return (
    <>
      <Col span={8} stack="col">
        {arriving ? (
          <div className="app-actarrival" data-testid="money-arriving" aria-live="polite">
            <ArrivalCard
              label={t('On its way', { what: t('Deposit') })}
              title={<Big amount={hidden ? '••••' : moneyText(arriving.amount)} asset={arriving.assetId} />}
              sub={t('Arriving words', { network: arriving.networkId })}
              stages={[
                { label: t('Sent'), state: 'done' },
                { label: t('Confirming'), state: 'now' },
                { label: t('In your account'), state: 'next' },
              ]}
            />
          </div>
        ) : connect ? null : (
          <Panel label={t('No activity yet')}>
            <div data-testid="money-state" data-slot="state-block" data-kind="empty">
              <Note
                center
                disc="clock"
                name={t('No activity yet')}
                sub={t('No activity yet body')}
                keys={
                  <Key variant="lime" onClick={deposit}>
                    <Icon name="deposit" small />
                    {t('Deposit')}
                  </Key>
                }
              />
            </div>
          </Panel>
        )}
        {connect ? (
          <Panel label={t('Connect to list')}>
            <ConnectNote />
          </Panel>
        ) : null}
        <Panel surface="ledger" title={t('All activity')} label={t('All activity')}>
          <EmptyPreview
            words={t('Preview words')}
            preview={
              <Rows>
                {GHOST.map((row) => (
                  <li key={row.icon}>
                    <Row
                      lead={<Icon name={row.icon} small />}
                      name={row.title === 'buy resting' ? t(row.title, { what: row.asset }) : t(row.title, { asset: row.asset })}
                      sub={`${place(row.place)} · ${row.time}`}
                      note={t(row.status)}
                    />
                  </li>
                ))}
              </Rows>
            }
          />
        </Panel>
      </Col>
      <Col span={4} stack="col">
        <div className="app-actone">
          <Panel surface="ledger" title={t('Next')} count={t('{count} steps', { count: '3' })}>
            <Rows>
              <li>
                <Row
                  size="card"
                  lead={<Icon name="deposit" small />}
                  name={t('Add to trade', { unit })}
                  sub={t('Add to trade words')}
                  onPress={deposit}
                  trailing={<DoorWord>{t('Deposit')}</DoorWord>}
                />
              </li>
              <li>
                <Row
                  size="card"
                  lead={<Icon name="trade" small />}
                  name={t('Your first trade')}
                  sub={t('Your first trade words', { unit })}
                  href={desk ?? undefined}
                  trailing={desk ? <DoorWord>{t('Open the desk')}</DoorWord> : undefined}
                />
              </li>
              <li>
                <Row size="card" lead={<Icon name="receipt" small />} name={t('Statements and exports')} sub={t('Exports later')} />
              </li>
            </Rows>
          </Panel>
        </div>
        <Panel surface="ledger" title={t('What shows here')}>
          <Rows>
            {shows.map(([icon, name, words]) => (
              <li key={icon}>
                <Row lead={<Icon name={icon} small />} name={name} sub={words} href={bySource ? viewHref('sources') : undefined} />
              </li>
            ))}
          </Rows>
        </Panel>
      </Col>
      {arriving ? <FirstEntry arriving={arriving} hidden={hidden} /> : null}
      {moving ? (
        <Suspense fallback={null}>
          <MoveMoneySheet start="deposit" onClose={() => setMoving(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

const DoorWord = ({ children }: { children: string }) => (
  <span className="app-door">
    {children}
    <Icon name="chev" small />
  </span>
);

function FirstEntry({ arriving, hidden }: { arriving: Arriving; hidden: boolean }) {
  const { t } = activityPageCopy.useCopy();
  const seen =
    arriving.confirmationsRequired === null
      ? String(arriving.confirmations)
      : t('Confirming {count} of {required}', { count: String(arriving.confirmations), required: String(arriving.confirmationsRequired) });
  return (
    <Col on="desktop">
      <Panel surface="ledger" title={t('First entry')} action={<Tag>{t('Confirming')}</Tag>}>
        <div className="app-actfirst">
          <Figures
            label={t('First entry')}
            items={[
              { label: t('What'), value: t('Deposit') },
              { label: t('Network'), value: arriving.networkId },
              { label: t('Amount'), value: hidden ? '••••' : amountIn(arriving.amount, arriving.assetId) },
              { label: t('Confirmations'), value: seen },
            ]}
          />
        </div>
        <PLine top ruled>
          {t('First entry words')}
        </PLine>
        <PanelKeys>
          <Door href="/money/wallet">{t('Open your wallet')}</Door>
        </PanelKeys>
      </Panel>
    </Col>
  );
}

export function DeskEmpty({
  bySource,
  connect,
  unit,
  arriving,
  hidden,
  notice,
  summary,
}: {
  bySource: boolean;
  connect: boolean;
  unit: string;
  arriving: Arriving | null;
  hidden: boolean;
  notice: ReactNode;
  summary: ReactNode;
}) {
  const { t } = activityPageCopy.useCopy();
  const { t: d } = activityDeskCopy.useCopy();
  const [moving, setMoving] = useState(false);
  const deposit = () => setMoving(true);
  const place = (shown: Place) => placeWord(bySource ? shown : 'main', t);
  const desk = isHiddenPath(DESK) ? null : DESK;
  const shows: readonly (readonly ['money' | 'trade' | 'pay', string, string])[] = bySource
    ? [
        ['money', t('Your wallet'), t('Wallet shows')],
        ['trade', t('Trading account'), t('Trading shows')],
        ['pay', t('Spending account'), t('Spending shows')],
      ]
    : [['money', t('Main account'), t('Main shows')]];
  const side = (
    <>
      <Pane title={t('Next')} count={t('{count} steps', { count: '3' })}>
        <ol className="act-steps">
          <li>
            <Press onClick={deposit}>
              <Icon name="deposit" small />
              <span>
                <b>{t('Add to trade', { unit })}</b>
                <small>{t('Add to trade words')}</small>
              </span>
              <span className="act-door">{t('Deposit')}</span>
            </Press>
          </li>
          <li>
            {desk ? (
              <a href={desk}>
                <Icon name="trade" small />
                <span>
                  <b>{t('Your first trade')}</b>
                  <small>{t('Your first trade words', { unit })}</small>
                </span>
                <span className="act-door">{t('Open the desk')}</span>
              </a>
            ) : (
              <div>
                <Icon name="trade" small />
                <span>
                  <b>{t('Your first trade')}</b>
                  <small>{t('Your first trade words', { unit })}</small>
                </span>
              </div>
            )}
          </li>
          <li>
            <div>
              <Icon name="receipt" small />
              <span>
                <b>{t('Statements and exports')}</b>
                <small>{t('Exports later')}</small>
              </span>
            </div>
          </li>
        </ol>
      </Pane>
      <Pane title={t('What shows here')}>
        <dl className="ws-pairs act-shows">
          {shows.map(([icon, name, words]) => (
            <div key={icon}>
              <dt>
                {bySource ? (
                  <a href={viewHref('sources')}>
                    <Icon name={icon} small />
                    {name}
                  </a>
                ) : (
                  <>
                    <Icon name={icon} small />
                    {name}
                  </>
                )}
              </dt>
              <dd>{words}</dd>
            </div>
          ))}
        </dl>
      </Pane>
    </>
  );
  return (
    <>
      <Workspace label={t('Activity')} side={side} sideLabel={t('Next')} testId="if-money">
        {summary}
        {notice}
        {arriving ? (
          <div className="act-arrival" data-testid="money-arriving" aria-live="polite">
            <ArrivalCard
              label={t('On its way', { what: t('Deposit') })}
              title={<Big amount={hidden ? '••••' : moneyText(arriving.amount)} asset={arriving.assetId} />}
              sub={t('Arriving words', { network: arriving.networkId })}
              stages={[
                { label: t('Sent'), state: 'done' },
                { label: t('Confirming'), state: 'now' },
                { label: t('In your account'), state: 'next' },
              ]}
            />
          </div>
        ) : null}
        {connect ? (
          <Pane label={t('Connect to list')}>
            <ConnectNote />
          </Pane>
        ) : null}
        <section className="ws-pane act-ledger" data-fill="" data-flush="" aria-label={t('All activity')}>
          <div className="ws-body">
            <table className="act-table" aria-label={t('All activity')}>
              <thead>
                <tr>
                  <th scope="col">{d('Time')}</th>
                  <th scope="col">{t('What')}</th>
                  <th scope="col">{t('Account')}</th>
                  <th scope="col" data-num="">
                    {t('Amount, {unit}', { unit })}
                  </th>
                  <th scope="col" data-num="">
                    {d('Fee')}
                  </th>
                  <th scope="col">{t('Status')}</th>
                  <th scope="col">{d('Ref')}</th>
                </tr>
              </thead>
              <tbody>
                {arriving || connect ? null : (
                  <tr className="act-firstrow">
                    <td colSpan={7}>
                      <div data-testid="money-state" data-slot="state-block" data-kind="empty" className="act-empty">
                        <Icon name="clock" />
                        <span>
                          <b>{t('No activity yet')}</b>
                          <small>{t('No activity yet body')}</small>
                        </span>
                        <Key variant="lime" onClick={deposit}>
                          <Icon name="deposit" small />
                          {t('Deposit')}
                        </Key>
                      </div>
                    </td>
                  </tr>
                )}
                {GHOST.map((row) => (
                  <tr key={row.icon} className="act-ghost" aria-hidden="true">
                    <td className="act-time">{row.time}</td>
                    <td className="act-what">
                      <span className="app-row__lead">
                        <Icon name={row.icon} small />
                      </span>
                      <span>{row.title === 'buy resting' ? t(row.title, { what: row.asset }) : t(row.title, { asset: row.asset })}</span>
                    </td>
                    <td className="act-place">{place(row.place)}</td>
                    <td data-num="">{d('Sample')}</td>
                    <td data-num="" />
                    <td className="act-status">{t(row.status)}</td>
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="act-note act-emptynote">{d('Empty table')}</p>
          </div>
        </section>
      </Workspace>
      {moving ? (
        <Suspense fallback={null}>
          <MoveMoneySheet start="deposit" onClose={() => setMoving(false)} />
        </Suspense>
      ) : null}
    </>
  );
}
