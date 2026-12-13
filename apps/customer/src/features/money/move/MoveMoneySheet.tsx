import { useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Seg,
  Door,
  ErrLine,
  Fail,
  Icon,
  Key,
  Lines,
  MoveMoney,
  Note,
  Receipt,
  RouteBox,
  Row,
  Rows,
  Sheet,
  StatusWord,
  TextField,
  type Line,
  type MoveKind,
  type Place,
} from '@intafaced/ui/app';
import { sleep } from '@intafaced/contracts/sleep';
import type { VenueDeposit, VenueWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { BANK_PAY_YOURSELF_RECORD, BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';
import { useMounted } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { clockTime } from '../../../shared/time';
import { DESK_PATH } from '../../../app/way-in';
import { RefusalReference } from '../../../shared/refusal-reference';
import {
  canonicalAmount,
  createVenueAccountApi,
  createVenueWalletApi,
  depositNetworkName,
  nativeCurrency,
  shortAddress,
  toTokenUnits,
  transferCalldata,
  useVenueDepositRoute,
  useWallet,
  WITHDRAWAL_FOLLOW_EVERY_MS,
  WITHDRAWAL_FOLLOW_MS,
  type VenueDepositRoute,
} from '../../protocol';
import { useOwner, useVenueApi, useVenueMode } from '../../trade';
import { useAddPasskey } from '../../account';
import { useStepUpConfirm } from '../StepUpConfirm';
import { AppFrame } from '../screen/activity-app';
import { usePartnerRead } from '../screen/standing-data';
import { readWallet } from '../screen/where-it-sits';
import { isHiddenPath } from '../screen/deps';
import { manualMoveKey, payRefusal, venueFigures } from '../screen/deps';
import { moveCopy } from './move-copy';
import { SupportedAssets } from '../SupportedAssets';
import { supportedAssetsCopy } from '../supported-assets-copy';
import { AddMoneyPart } from '../add-money/AddMoneyRoom';
import { addMoneyCopy } from '../add-money-copy';
import type { MovePart } from '../screen/money-part';
import {
  MOVE_PLACES,
  belowMinimum,
  floorPlaces,
  followDeposit,
  followWithdrawal,
  quickTyped,
  retryAsk,
  sendVenueWithdrawal,
  withdrawKey,
  type MoveTab,
  type WithdrawAsk,
} from './move-flow';
import { num } from '../../../data';

export type MoveStart = MoveTab;

const ADD_MONEY_THROUGH_PARTNER = '/bank/ramps/new';

type T = ReturnType<typeof moveCopy.useCopy>['t'];

const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 1_500;
const QUICK = ['100', '250', 'Half', 'Max'] as const;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

type DepositFrom = 'wallet' | 'address' | 'partner';
type Done =
  | { tab: 'deposit'; hash: string; sent: string; asset: string; record: VenueDeposit | null }
  | {
      tab: 'withdraw' | 'pay';
      nonce: string;
      asked: string;
      asset: string;
      destination: string;
      record: VenueWithdrawal | null;
      saved?: string | true;
    };
type Step =
  | { kind: 'form' }
  | { kind: 'assets' }
  | { kind: 'partner' }
  | { kind: 'pick'; side: 'from' | 'to' }
  | { kind: 'stepUp'; tab: 'withdraw' | 'pay'; ask: WithdrawAsk }
  | { kind: 'signing' }
  | { kind: 'following'; reference: string }
  | { kind: 'unknown'; reference: string }
  | {
      kind: 'refused';
      body: string;
      code?: string;
      retry?: { tab: 'withdraw' | 'pay'; ask: WithdrawAsk };
      door?: { label: string; href: string };
    }
  | { kind: 'receipt'; done: Done };

export function MoveMoneySheet({ start, at, onClose }: { start: MoveStart; at?: MovePart; onClose: () => void }) {
  return (
    <AppFrame>
      <Move start={start} at={at} onClose={onClose} />
    </AppFrame>
  );
}

function backLabel(t: T): string {
  const path = typeof window === 'undefined' ? '' : window.location.pathname;
  if (path.startsWith('/home')) return t('Back to Home');
  if (path.startsWith('/trade')) return t('Back to the desk');
  if (path.startsWith('/money')) return t('Back to Money');
  if (path === '/wallet') return t('Back to your wallet');
  return t('Done');
}

function arrivesIn(seconds: number | null, t: T): string {
  if (seconds === null) return t('Line not known');
  return seconds < 90 ? t('Line arrives seconds', { count: seconds }) : t('Line arrives minutes', { count: Math.round(seconds / 60) });
}

function known(fee: { known: true; value: string } | { known: false } | undefined, asset: string, t: T): string {
  return fee && fee.known ? `${fee.value} ${asset}` : t('Line not known');
}

function Move({ start, at, onClose }: { start: MoveTab; at?: MovePart; onClose: () => void }) {
  const { t } = moveCopy.useCopy();
  const { timeZone } = usePreferences();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const owner = useOwner();
  const venueMode = useVenueMode();
  const venueUp = venueMode.mode === 'on' && venueMode.status.available ? venueMode.status : null;
  const venueName = venueUp?.venue.displayName ?? '';
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const venueReads = useVenueApi();
  const connections = useMemo(() => createVenueWalletApi(api), [api]);
  const route = useVenueDepositRoute();
  const partner = usePartnerRead();
  const mounted = useMounted();
  const [revision, setRevision] = useState(0);

  const routeOk: VenueDepositRoute | null = route === 'checking' ? null : route;
  const coin = routeOk?.asset ?? 'USDC';
  const venueRead = useResource(
    async () => {
      if (!owner || !venueUp) return { ok: true as const, data: null };
      const [read, drawn] = await Promise.all([account.balances(owner), venueReads.accountSummary(owner)]);
      if (!read.ok) return read;
      return drawn.ok ? { ok: true as const, data: venueFigures(read.data.value, drawn.data.value.asset) } : drawn;
    },
    `move-venue:${owner ?? ''}:${venueUp ? 'up' : 'down'}:${revision}`,
  );
  const venue = venueRead.resource.status === 'ready' ? venueRead.resource.data : null;
  const walletRead = useResource(
    async () => {
      if (!owner || !routeOk) return { ok: true as const, data: null };
      const read = await readWallet((method, params) => wallet.read(method, params), routeOk.chainId, owner, [
        { address: routeOk.token, symbol: coin, decimals: routeOk.tokenDecimals },
      ]);
      return { ok: true as const, data: read.ok ? (read.rows[0]?.amount ?? '0') : null };
    },
    `move-wallet:${owner ?? ''}:${routeOk?.token ?? ''}:${revision}`,
  );
  const walletHeld = walletRead.resource.status === 'ready' ? walletRead.resource.data : null;
  const terms = useResource(
    (signal) => (owner && venue ? account.withdrawalTerms(owner, venue.asset, signal) : Promise.resolve({ ok: true as const, data: null })),
    `move-terms:${owner ?? ''}:${venue?.asset ?? ''}`,
  );
  const termsNow = terms.resource.status === 'ready' && terms.resource.data ? terms.resource.data.value : null;
  const pay = useResource((signal) => api.call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }), `move-pay:${userId ?? ''}:${revision}`);
  const summary = pay.resource.status === 'ready' ? pay.resource.data : null;
  const payIn = summary && !('unset' in summary.payIn) ? summary.payIn : null;
  const realised = summary && !('unread' in summary.realised) ? summary.realised : null;

  const tabs: MoveKind<MoveTab>[] = [
    { id: 'deposit', label: t('Tab deposit') },
    { id: 'withdraw', label: t('Tab withdraw') },
    ...(isHiddenPath('/wallet/send') ? [] : [{ id: 'send' as const, label: t('Tab send') }]),
    ...(partner.state === 'none' ? [] : [{ id: 'pay' as const, label: t('Tab pay') }]),
  ];
  const [tab, setTab] = useState<MoveTab>(tabs.some((k) => k.id === start) ? start : 'deposit');
  const [from, setFrom] = useState<DepositFrom>('wallet');
  const [typed, setTyped] = useState('0');
  const [step, setStep] = useState<Step>(() =>
    at === 'assets'
      ? { kind: 'assets' }
      : at === 'partner' && !isHiddenPath(ADD_MONEY_THROUGH_PARTNER)
        ? { kind: 'partner' }
        : { kind: 'form' },
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [sendTo, setSendTo] = useState('');
  const payTyped = useRef(false);
  if (tab === 'pay' && !payTyped.current && realised && /[1-9]/.test(realised.amount) && !realised.amount.startsWith('-')) {
    payTyped.current = true;
    setTyped(floorPlaces(realised.amount));
  }

  const partnerName = partner.state === 'read' && partner.label ? partner.label : null;
  const places: Record<'wallet' | 'trading' | 'spending' | 'address' | 'partner' | 'other', Place> = {
    wallet: {
      name: t('Place wallet'),
      sub: owner ? shortAddress(owner) : t('Place wallet sub'),
      icon: 'money',
      ...(walletHeld !== null && tab === 'deposit' ? { available: floorPlaces(walletHeld) } : {}),
    },
    trading: {
      name: t('Place trading'),
      sub: t('Place trading sub', { venue: venueName }),
      icon: 'trade',
      ...(venue && tab !== 'deposit' ? { available: floorPlaces(venue.withdrawable) } : {}),
    },
    spending: {
      name: t('Place spending'),
      sub: partnerName ? t('Place spending sub', { partner: partnerName }) : t('Place spending sub unnamed'),
      icon: 'pay',
    },
    address: { name: t('Place address'), sub: t('Place address sub'), icon: 'receive' },
    partner: {
      name: t('Place partner'),
      sub: partnerName ? t('Place partner sub', { partner: partnerName }) : t('Place partner sub unnamed'),
      icon: 'pay',
    },
    other: { name: t('Place other address'), sub: t('Place other address sub'), icon: 'send' },
  };

  const choose = (next: MoveTab) => {
    setTab(next);
    setProblem(null);
    setStep({ kind: 'form' });
    if (next !== 'deposit') setFrom('wallet');
  };
  const typeIt = (next: string) => {
    setProblem(null);
    const available = tab === 'deposit' ? places.wallet.available : places.trading.available;
    setTyped(quickTyped(next, available));
  };
  const back = backLabel(t);
  const seg = <Seg options={tabs} chosen={tab} onChoose={choose} label={t('Kinds')} />;
  const plain = (children: ReactNode, foot?: ReactNode) => (
    <Sheet title={t('Title')} onClose={onClose} tabs={seg} foot={foot}>
      {children}
    </Sheet>
  );

  async function deposit() {
    if (!owner || !routeOk) return;
    const amount = canonicalAmount(typed);
    const units = toTokenUnits(typed, routeOk.tokenDecimals);
    if (amount === null || units === null) return setProblem(t('Refused amount', { count: MOVE_PLACES }));
    if (belowMinimum(amount, routeOk.minimum))
      return setProblem(t('Deposit below minimum', { amount: routeOk.minimum ?? '', asset: coin }));
    if (wallet.chainId !== null && wallet.chainId !== routeOk.chainId)
      return setProblem(t('Deposit wrong network', { network: depositNetworkName(routeOk) }));
    setStep({ kind: 'signing' });
    const allowed = await connections.authorize(owner, 'deposit');
    if (!mounted.current) return;
    if (!allowed.ok) return setStep(connectFirst(allowed.message, allowed.code));
    const sent = await wallet.sign({ kind: 'transaction', to: routeOk.token, data: transferCalldata(routeOk.address, units) });
    if (!mounted.current) return;
    if (sent.status !== 'sent')
      return setStep({
        kind: 'refused',
        body:
          sent.status === 'rejected'
            ? t('Refused wallet rejected')
            : t('Refused wallet failed', { detail: sent.status === 'failed' ? sent.message : '' }),
      });
    setStep({ kind: 'receipt', done: { tab: 'deposit', hash: sent.hash, sent: amount, asset: coin, record: null } });
    await followDeposit(
      async () => {
        const read = await account.deposits(owner);
        return read.ok ? read.data.value : null;
      },
      sent.hash,
      {
        pause: sleep,
        every: FOLLOW_EVERY_MS,
        until: Date.now() + FOLLOW_MS,
        alive: () => mounted.current,
        onRecord: (record) =>
          setStep((now) =>
            now.kind === 'receipt' && now.done.tab === 'deposit' ? { kind: 'receipt', done: { ...now.done, record } } : now,
          ),
      },
    );
    if (mounted.current) setRevision((n) => n + 1);
  }

  function connectFirst(detail: string, code?: string): Step {
    return {
      kind: 'refused',
      body: `${t('Need connection')} ${detail}`.trim(),
      code,
      ...(isHiddenPath('/wallet/venue') ? {} : { door: { label: t('Connect account door'), href: '/wallet/venue' } }),
    };
  }

  async function askPayout(kind: 'withdraw' | 'pay') {
    if (!owner || !venue) return;
    const amount = canonicalAmount(typed);
    if (amount === null) return setProblem(t('Refused amount', { count: MOVE_PLACES }));
    if (kind === 'pay') {
      if (!payIn) return;
      const fee = termsNow && termsNow.fee.known ? termsNow.fee.value : null;
      if (payRefusal(amount, venue.withdrawable, fee) !== null)
        return setProblem(t('Refused generic', { detail: `${venue.withdrawable} ${venue.asset}` }));
    }
    setStep({ kind: 'signing' });
    const allowed = await connections.authorize(owner, 'withdraw');
    if (!mounted.current) return;
    if (!allowed.ok) return setStep(connectFirst(allowed.message, allowed.code));
    const key = kind === 'pay' ? manualMoveKey(owner, Date.now()) : withdrawKey(owner, Date.now());
    const destination = kind === 'pay' && payIn ? payIn.address.toLowerCase() : owner;
    setStep({ kind: 'stepUp', tab: kind, ask: { owner, asset: venue.asset, amount, destination, key } });
  }

  async function payout(kind: 'withdraw' | 'pay', ask: WithdrawAsk, stepUpApprovalId: string) {
    setStep({ kind: 'signing' });
    const sent = await sendVenueWithdrawal(account, wallet.sign, ask, stepUpApprovalId);
    if (!mounted.current) return;
    const again = retryAsk(sent, ask);
    if (sent.kind === 'wallet')
      return setStep({
        kind: 'refused',
        body: sent.status === 'rejected' ? t('Refused wallet rejected') : t('Refused wallet failed', { detail: sent.detail }),
        ...(again ? { retry: { tab: kind, ask: again } } : {}),
      });
    if (sent.kind === 'refused')
      return setStep({
        kind: 'refused',
        body: sent.at === 'venue' ? t('Refused venue', { detail: sent.detail }) : t('Refused generic', { detail: sent.detail }),
        code: sent.code,
        ...(again ? { retry: { tab: kind, ask: again } } : {}),
      });
    let saved: string | true | undefined;
    if (kind === 'pay') {
      const recorded = await api.call(BANK_PAY_YOURSELF_RECORD, {
        moveKey: ask.key,
        owner: ask.owner,
        nonce: sent.nonce,
        amount: ask.amount,
      });
      if (!mounted.current) return;
      saved = recorded.ok ? true : recorded.message;
    }
    const receipt = (record: VenueWithdrawal | null): Step => ({
      kind: 'receipt',
      done: { tab: kind, nonce: sent.nonce, asked: ask.amount, asset: ask.asset, destination: ask.destination, record, saved },
    });
    const accepted = sent.kind === 'sent';
    setStep(accepted ? receipt(null) : { kind: 'following', reference: sent.nonce });
    const last = await followWithdrawal(
      async (nonce) => {
        const read = await account.withdrawal(ask.owner, nonce);
        return read.ok ? read.data.value : null;
      },
      sent.nonce,
      {
        pause: sleep,
        every: WITHDRAWAL_FOLLOW_EVERY_MS,
        until: Date.now() + WITHDRAWAL_FOLLOW_MS,
        alive: () => mounted.current,
        onRecord: (record) => setStep(receipt(record)),
      },
    );
    if (!mounted.current) return;
    if (!last && !accepted) setStep({ kind: 'unknown', reference: sent.nonce });
    setRevision((n) => n + 1);
  }

  if (step.kind === 'receipt')
    return <MoveReceipt done={step.done} owner={owner} venueName={venueName} back={back} onClose={onClose} t={t} zone={timeZone} />;
  if (step.kind === 'stepUp')
    return (
      <StepUpSheet
        ask={step.ask}
        onApproved={(id) => void payout(step.tab, step.ask, id)}
        onBack={() => setStep({ kind: 'form' })}
        onClose={onClose}
        t={t}
      />
    );
  if (step.kind === 'signing')
    return (
      <Sheet title={t('Signing title')} onClose={onClose}>
        <Note center tight disc="clock" name={t('Signing title')} sub={t('Signing body')} />
      </Sheet>
    );
  if (step.kind === 'following')
    return (
      <Sheet title={t('Following title')} onClose={onClose}>
        <Note center tight disc="clock" name={t('Following title')} sub={t('Following body')} />
      </Sheet>
    );
  if (step.kind === 'unknown')
    return (
      <Sheet
        title={t('Unknown title')}
        onClose={onClose}
        foot={
          <Key variant="grey" wide="receipt-back" onClick={onClose}>
            {back}
          </Key>
        }
      >
        <div data-testid="move-unknown">
          <Note
            center
            tight
            disc="alert"
            name={t('Unknown title')}
            sub={t('Unknown body', { ref: step.reference })}
            keys={<Door href="/money/activity">{t('See activity')}</Door>}
          />
        </div>
      </Sheet>
    );
  if (step.kind === 'refused')
    return (
      <Sheet title={t('Refused title')} onClose={onClose}>
        <div data-testid="move-refused" data-code={step.code}>
          <Fail
            name={t('Refused title')}
            sub={
              <>
                {step.body}
                {step.code ? <span className="app-t3"> {step.code}</span> : null}
              </>
            }
          />
        </div>
        {step.door ? (
          <Door href={step.door.href}>{step.door.label}</Door>
        ) : step.retry ? (
          <Key variant="grey" onClick={() => setStep({ kind: 'stepUp', tab: step.retry!.tab, ask: step.retry!.ask })}>
            {t('Try again')}
          </Key>
        ) : (
          <Key variant="grey" onClick={() => setStep({ kind: 'form' })}>
            {t('Try again')}
          </Key>
        )}
      </Sheet>
    );
  if (step.kind === 'assets')
    return (
      <Sheet title={supportedAssetsCopy.t('title')} onClose={() => setStep({ kind: 'form' })}>
        <SupportedAssets />
      </Sheet>
    );
  if (step.kind === 'partner')
    return (
      <Sheet title={addMoneyCopy.t('title')} onClose={() => setStep({ kind: 'form' })}>
        <AddMoneyPart />
      </Sheet>
    );
  if (step.kind === 'pick') {
    const options: { id: string; place: Place; pick: () => void }[] =
      tab === 'deposit' && step.side === 'from'
        ? [
            { id: 'wallet', place: places.wallet, pick: () => setFrom('wallet') },
            { id: 'address', place: places.address, pick: () => setFrom('address') },
            ...(partner.state === 'none' || isHiddenPath(ADD_MONEY_THROUGH_PARTNER)
              ? []
              : [{ id: 'partner', place: places.partner, pick: () => setFrom('partner') }]),
          ]
        : [
            { id: 'wallet', place: places.wallet, pick: () => choose('withdraw') },
            ...(tabs.some((k) => k.id === 'pay') ? [{ id: 'spending', place: places.spending, pick: () => choose('pay') }] : []),
          ];
    return (
      <Sheet title={step.side === 'from' ? t('Pick from') : t('Pick to')} onClose={() => setStep({ kind: 'form' })}>
        <Rows label={step.side === 'from' ? t('Pick from') : t('Pick to')}>
          {options.map((o) => (
            <li key={o.id}>
              <Row
                lead={<IconLead place={o.place} />}
                name={o.place.name}
                sub={o.place.sub}
                chevron
                onPress={() => {
                  o.pick();
                  setStep({ kind: 'form' });
                }}
              />
            </li>
          ))}
        </Rows>
      </Sheet>
    );
  }

  const needWallet = !owner;
  const needWalletNote = (
    <Note
      center
      tight
      disc="money"
      name={t('Need wallet')}
      keys={isHiddenPath('/wallet') ? undefined : <Door href="/wallet">{t('Need wallet door')}</Door>}
    />
  );
  if (needWallet && !(tab === 'deposit' && from !== 'wallet')) return plain(needWalletNote);
  if (!venueUp && tab !== 'send') return plain(<Note center tight disc="alert" name={t('Venue off')} />);

  if (tab === 'deposit') {
    if (route === 'checking') return plain(<Note center tight disc="clock" name={t('Reading')} />);
    if (!routeOk && from !== 'partner') return plain(<Note center tight disc="alert" name={t('Deposit no route')} />);
    const network = routeOk ? depositNetworkName(routeOk) : '';
    const gas = routeOk ? (nativeCurrency(routeOk.chainId)?.symbol ?? null) : null;
    const routeLines: Line[] = routeOk
      ? [
          { label: t('Line network'), value: network },
          { label: t('Line minimum'), value: routeOk.minimum ? `${routeOk.minimum} ${coin}` : t('Line minimum none') },
          {
            label: t('Line fee'),
            value: gas ? t('Line network fee deposit', { gas, network }) : t('Line network fee deposit no gas', { network }),
          },
          {
            label: t('Line arrives'),
            value: routeOk.confirmations
              ? t('Line arrives confirmations', { count: routeOk.confirmations, network: routeOk.network ?? network })
              : t('Line arrives none'),
          },
        ]
      : [];
    if (from === 'partner')
      return plain(
        <RouteBox
          from={places.partner}
          to={places.spending}
          lines={[]}
          currency={coin}
          decimals={MOVE_PLACES}
          onFrom={() => setStep({ kind: 'pick', side: 'from' })}
        />,
        <Key variant="lime" href={ADD_MONEY_THROUGH_PARTNER} onPress={() => setStep({ kind: 'partner' })}>
          {t('Place partner')}
        </Key>,
      );
    if (from === 'address' && routeOk) {
      const straight = routeOk.credits === 'account';
      const address = straight ? routeOk.address : owner;
      if (!address) return plain(needWalletNote);
      return plain(
        <>
          <RouteBox
            from={places.address}
            to={straight ? places.trading : places.wallet}
            lines={[]}
            currency={coin}
            decimals={MOVE_PLACES}
            onFrom={() => setStep({ kind: 'pick', side: 'from' })}
          />
          <p className="app-label app-t2">
            {t(straight ? 'Deposit address lead' : 'Receive address lead', { asset: coin, network, venue: venueName })}
          </p>
          <div className="app-box" data-testid="deposit-terms">
            <Lines
              lines={[
                {
                  label: t('Line to address'),
                  value: (
                    <span className="app-num" data-testid="move-deposit-address">
                      {address}
                    </span>
                  ),
                },
                { label: t('Line asset'), value: coin },
                ...routeLines,
              ]}
            />
          </div>
          <CopyKey text={address} t={t} />
        </>,
        straight ? undefined : (
          <Key
            variant="lime"
            onClick={() => {
              setRevision((n) => n + 1);
              setFrom('wallet');
            }}
          >
            {t('Receive address next')}
          </Key>
        ),
      );
    }
    if (!routeOk) return plain(<Note center tight disc="alert" name={t('Deposit no route')} />);
    if (walletHeld !== null && !/[1-9]/.test(walletHeld) && venueRead.resource.status !== 'loading') {
      const ready = venue ? floorPlaces(venue.withdrawable) : '0';
      const name = t('Wallet empty', { asset: coin });
      return plain(
        <>
          <div data-testid="move-wallet-empty">
            {/[1-9]/.test(ready) ? (
              <Note
                name={name}
                sub={t('Wallet empty ready', { amount: num.exact(ready), asset: coin })}
                keys={<Door href={DESK_PATH}>{t('Wallet empty desk')}</Door>}
              />
            ) : (
              <Note
                name={name}
                sub={
                  <>
                    {t('Wallet empty fund', { asset: coin, network })} <span className="app-num app-actwrap">{owner}</span>
                  </>
                }
                keys={<CopyKey text={owner ?? ''} t={t} />}
              />
            )}
          </div>
          <RouteBox
            from={places.wallet}
            to={places.trading}
            lines={routeLines}
            currency={coin}
            decimals={MOVE_PLACES}
            onFrom={() => setStep({ kind: 'pick', side: 'from' })}
          />
        </>,
      );
    }
    return (
      <MoveMoney
        kinds={tabs}
        kind={tab}
        onKind={choose}
        typed={typed}
        onType={typeIt}
        quick={QUICK}
        from={places.wallet}
        to={places.trading}
        lines={routeLines}
        currency={coin}
        decimals={MOVE_PLACES}
        goLabel={t('Go deposit', { amount: num.exact(floorPlaces(canonicalAmount(typed) ?? '0')), asset: coin })}
        onGo={() => void deposit()}
        onClose={onClose}
        onFrom={() => setStep({ kind: 'pick', side: 'from' })}
        extra={problem ? <ErrLine>{problem}</ErrLine> : undefined}
      />
    );
  }

  if (tab === 'send') {
    const address = sendTo.trim();
    const valid = ADDRESS.test(address);
    const own = valid && owner !== null && address.toLowerCase() === owner;
    const token = routeOk?.token;
    return plain(
      <>
        <RouteBox from={places.wallet} to={places.other} lines={[]} currency={coin} decimals={MOVE_PLACES} />
        <TextField
          label={t('Send address')}
          hint={own ? t('Send own address') : address !== '' && !valid ? t('Send address bad') : t('Send address hint')}
          bad={own || (address !== '' && !valid)}
          name="move-send-to"
          autoComplete="off"
          spellCheck={false}
          value={sendTo}
          onChange={(event) => setSendTo(event.target.value)}
        />
        <p className="app-label app-t2">{t('Send note')}</p>
      </>,
      valid && !own ? (
        <Key variant="lime" href={`/wallet/send?to=${address}${token ? `&token=${token}` : ''}`}>
          {t('Go send')}
        </Key>
      ) : undefined,
    );
  }

  if (venueRead.resource.status === 'loading') return plain(<Note center tight disc="clock" name={t('Reading')} />);
  if (!venue) return plain(<Note center tight disc="alert" name={t('Venue off')} />);
  const payoutLines: Line[] = [
    { label: t('Line venue fee'), value: termsNow ? known(termsNow.fee, venue.asset, t) : t('Line not known') },
    { label: t('Line network fee'), value: termsNow ? known(termsNow.networkFee, venue.asset, t) : t('Line not known') },
    { label: t('Line arrives'), value: arrivesIn(termsNow?.arrivalSeconds ?? null, t) },
  ];
  if (tab === 'pay') {
    if (pay.resource.status === 'loading') return plain(<Note center tight disc="clock" name={t('Reading')} />);
    if (pay.resource.status === 'failed')
      return plain(
        <div data-testid="move-pay-unread">
          <Note center tight disc="alert" name={t('Pay unread')} sub={<RefusalReference code={pay.resource.failure.code} />} />
        </div>,
      );
    if (!payIn)
      return plain(
        <div data-testid="move-pay-unset">
          <Note center tight disc="lock" name={t('Pay in unset')} />
        </div>,
      );
  }
  return (
    <MoveMoney
      kinds={tabs}
      kind={tab}
      onKind={choose}
      typed={typed}
      onType={typeIt}
      quick={QUICK}
      from={places.trading}
      to={tab === 'pay' ? places.spending : places.wallet}
      lines={
        tab === 'pay'
          ? [
              ...(realised ? [{ label: t('Line realised'), value: `${realised.amount} ${venue.asset}` }] : []),
              ...payoutLines,
              { label: t('Line partner fee'), value: summary?.partnerFee ? `${summary.partnerFee} ${venue.asset}` : t('Line not known') },
            ]
          : payoutLines
      }
      currency={venue.asset}
      decimals={MOVE_PLACES}
      goLabel={t(tab === 'pay' ? 'Go pay' : 'Go withdraw', {
        amount: num.exact(floorPlaces(canonicalAmount(typed) ?? '0')),
        asset: venue.asset,
      })}
      onGo={() => void askPayout(tab === 'pay' ? 'pay' : 'withdraw')}
      onClose={onClose}
      onTo={() => setStep({ kind: 'pick', side: 'to' })}
      extra={problem ? <ErrLine>{problem}</ErrLine> : undefined}
    />
  );
}

function IconLead({ place }: { place: Place }) {
  return <Icon name={place.icon} small />;
}

function CopyKey({ text, t }: { text: string; t: T }) {
  const [copied, setCopied] = useState(false);
  return (
    <Key
      variant="grey"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
    >
      {copied ? t('Deposit address copied') : t('Deposit address copy')}
    </Key>
  );
}

function StepUpSheet({
  ask,
  onApproved,
  onBack,
  onClose,
  t,
}: {
  ask: WithdrawAsk;
  onApproved: (id: string) => void;
  onBack: () => void;
  onClose: () => void;
  t: T;
}) {
  const { factors, reload, code, setCode, busy, problem, confirm, withCode } = useStepUpConfirm({
    request: () => ({
      scope: 'trade.step_up.venue.withdraw',
      purpose: 'venue.withdraw',
      target: ask.key,
      amount: ask.amount,
      fields: {
        withdrawalKey: ask.key,
        owner: ask.owner,
        subAccount: '',
        asset: ask.asset,
        amount: ask.amount,
        destination: ask.destination,
      },
    }),
    words: { codeShort: t('Step up code short') },
    disabled: false,
    onApproved,
  });
  const passkey = useAddPasskey(reload);
  const kept = { amount: ask.amount, asset: ask.asset, address: shortAddress(ask.destination) };
  const none = factors.status === 'ready' && !factors.data.authenticator.on && factors.data.passkeys.count === 0;
  const passkeyOnly = factors.status === 'ready' && !factors.data.authenticator.on && factors.data.passkeys.count > 0;
  const usePasskey = (
    <Key variant={passkeyOnly ? 'lime' : 'grey'} disabled={busy !== null} onClick={() => void confirm({ passkey: true }, 'passkey')}>
      {t('Step up passkey')}
    </Key>
  );
  return (
    <Sheet
      title={t('Step up why')}
      onClose={onClose}
      foot={
        <Key variant="grey" onClick={onBack}>
          {t('Step up back')}
        </Key>
      }
    >
      <section data-testid="step-up-confirm" aria-label={t('Step up why')}>
        {factors.status === 'loading' ? (
          <Note center tight disc="clock" name={t('Step up checking')} />
        ) : none ? (
          <Note
            center
            tight
            disc="lock"
            name={t('Step up no factor')}
            sub={t('Step up no factor body', kept)}
            keys={
              <Key variant="lime" disabled={passkey.busy} onClick={() => void passkey.add()}>
                {passkey.busy ? t('Step up adding') : passkey.label}
              </Key>
            }
          />
        ) : passkeyOnly ? (
          <Note center tight disc="lock" name={t('Step up with passkey', kept)} keys={usePasskey} />
        ) : (
          <form onSubmit={withCode} noValidate>
            <TextField
              label={t('Step up code')}
              hint={t('Step up code hint')}
              name="step-up-code"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              value={code}
              disabled={busy !== null}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            />
            {code.length === 6 ? (
              <Key variant="lime" type="submit" disabled={busy !== null}>
                {busy === 'code' ? t('Step up checking') : t('Step up confirm')}
              </Key>
            ) : null}
            {usePasskey}
          </form>
        )}
        {none && passkey.problem ? <ErrLine>{passkey.problem}</ErrLine> : null}
        {problem ? <ErrLine>{problem}</ErrLine> : null}
      </section>
    </Sheet>
  );
}

function MoveReceipt({
  done,
  owner,
  venueName,
  back,
  onClose,
  t,
  zone,
}: {
  done: Done;
  owner: string | null;
  venueName: string;
  back: string;
  onClose: () => void;
  t: T;
  zone: ReturnType<typeof usePreferences>['timeZone'];
}) {
  const at = (iso: string | undefined) => (iso ? clockTime(Date.parse(iso), zone) : null);
  let title: string;
  let tone: 'done' | 'waiting' | 'plain';
  let status: string;
  let amount: string;
  let lines: Line[];
  if (done.tab === 'deposit') {
    const r = done.record;
    amount = r?.amount ?? done.sent;
    title = !r
      ? t('Receipt deposit sent')
      : r.status === 'credited'
        ? t('Receipt deposit done')
        : r.status === 'confirming'
          ? t('Receipt deposit waiting')
          : t('Receipt deposit not credited');
    tone = r?.status === 'credited' ? 'done' : r?.status === 'not_credited' ? 'plain' : 'waiting';
    status = !r
      ? t('Status sent')
      : r.status === 'credited'
        ? t('Status done no time')
        : r.status === 'confirming'
          ? t('Status confirming')
          : r.reason === 'below_minimum'
            ? t('Status below minimum')
            : t('Status not credited');
    lines = [
      { label: t('Line from'), value: owner ? `${t('Place wallet')} · ${shortAddress(owner)}` : t('Place wallet') },
      { label: t('Line to'), value: `${t('Place trading')}${venueName ? ` · ${venueName}` : ''}` },
      { label: t('Line amount'), value: `${r?.amount ?? done.sent} ${r?.asset ?? done.asset}` },
      ...(r
        ? [{ label: t('Line confirmations'), value: t('Line confirmations value', { n: String(r.confirmations), of: String(r.required) }) }]
        : []),
      {
        label: t('Line transaction'),
        value: (
          <span className="app-num" title={done.hash}>
            {shortAddress(done.hash)}
          </span>
        ),
      },
      ...(r ? [{ label: t('Line time'), value: at(r.seenAt) ?? '' }] : []),
    ];
  } else {
    const r = done.record;
    const word = done.tab === 'pay' ? 'pay' : 'withdraw';
    amount = r?.amount ?? done.asked;
    title = t(`Receipt ${word} ${r?.status === 'done' ? 'done' : r?.status === 'failed' ? 'failed' : 'waiting'}` as 'Receipt pay done');
    tone = r?.status === 'done' ? 'done' : r?.status === 'failed' ? 'plain' : 'waiting';
    status = r?.status === 'done' ? t('Status done no time') : r?.status === 'failed' ? t('Status failed') : t('Status pending');
    lines = [
      { label: t('Line from'), value: `${t('Place trading')}${venueName ? ` · ${venueName}` : ''}` },
      {
        label: t('Line to'),
        value: done.tab === 'pay' ? t('Place spending') : `${t('Place wallet')} · ${shortAddress(r?.destination ?? done.destination)}`,
      },
      { label: t('Line amount'), value: `${amount} ${r?.asset ?? done.asset}` },
      { label: t('Line venue fee'), value: r ? known(r.fee, r.asset, t) : t('Line not known') },
      { label: t('Line network fee'), value: r ? known(r.networkFee, r.asset, t) : t('Line not known') },
      { label: t('Line reference'), value: <span className="app-num">{done.nonce}</span> },
      ...(r?.txHash
        ? [
            {
              label: t('Line transaction'),
              value: (
                <span className="app-num" title={r.txHash}>
                  {shortAddress(r.txHash)}
                </span>
              ),
            },
          ]
        : []),
      ...(r?.requestedAt ? [{ label: t('Line time'), value: at(r.requestedAt) ?? '' }] : []),
      ...(done.saved === undefined
        ? []
        : [
            {
              label: t('Line record'),
              value: done.saved === true ? t('Line record saved') : t('Line record failed', { detail: done.saved }),
            },
          ]),
    ];
  }
  return (
    <div data-testid="move-receipt" data-move={done.tab} data-status={tone}>
      <Receipt
        title={title}
        hero={<div className="app-hero app-num">{num.exact(floorPlaces(amount))}</div>}
        status={<StatusWord tone={tone}>{status}</StatusWord>}
        lines={lines}
        backLabel={back}
        onBack={onClose}
        onClose={onClose}
        after={<Door href="/money/activity">{t('See activity')}</Door>}
      />
    </div>
  );
}
