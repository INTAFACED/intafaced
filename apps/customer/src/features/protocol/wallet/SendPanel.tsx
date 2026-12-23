import { useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Field } from '@intafaced/ui/lit';
import { num } from '../../../data';
import { usePreferences } from '../../../shared/preferences';
import { useApi } from '../../session';
import { createProtocolApi, type RepresentationStatus } from '../api';
import { BetaMoney } from '../BetaMoney';
import { networkLabel } from '../blockers';
import { estimateCallFee, gasToken, type Read } from '../embedded-wallet/venue-deposit';
import { useRegionBlocked } from '../region';
import { Dialog, Panel } from '../volt/parts';
import { walletCopy } from './copy';
import { APP_CHAIN_ID } from './eip1193';
import { RepresentationPanel } from './RepresentationPanel';
import { sendStop, tellApart, useHoldings, type Holding, type SendStop, type SendToken, type SendTokenList } from './send-tokens';
import { exactUnits, isContractCode, lastFour, readDestination, sameAddress, toBaseUnits, toHexValue, transferCalldata } from './transfer';
import { useWallet, waitMined } from './WalletProvider';
import { recordSent } from './sent-store';
import { signingGate } from './signing-gate';

type Contract = 'checking' | 'contract' | 'wallet' | 'unknown';
type Outcome =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'representation'; address: string; status: RepresentationStatus }
  | { kind: 'sent'; hash: string; fee: SentFee }
  | { kind: 'refused'; message: string };

const FEE_WAIT_MS = 120_000;

const WAYS_OFF = { wallet: 'needsWallet', token: 'sendChooseToken' } as const;

type SentFee = { kind: 'waiting' } | { kind: 'known'; units: bigint } | { kind: 'unknown' };

export function SendPanel({
  to: prefilledTo = '',
  amount: startAmount = '',
  asked: askedFor,
  list,
  chosen: picked,
  onPick,
}: {
  to?: string;
  amount?: string;
  asked: boolean;
  list: SendTokenList;
  chosen: SendToken | null;
  onPick: (id: string) => void;
}) {
  const { language, hideBalances } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const regionBlocked = useRegionBlocked();
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const chainId = picked?.chainId ?? APP_CHAIN_ID;
  const network = networkLabel(chainId).name;
  const gas = gasToken(chainId);
  const connected = wallet.status === 'connected' && wallet.address !== null;
  const holdings = useHoldings(connected ? wallet.address! : '', list.tokens);
  const offered = tellApart(
    list.tokens.filter((token) => holdings.offers(token, picked)),
    t,
  );
  const chosen = offered.find((token) => token.id === picked?.id) ?? null;
  const leftOut = connected ? holdings.leftOut(picked) : null;
  const networks = [...new Set(offered.map((token) => token.chainId))];
  const [amount, setAmount] = useState(startAmount);
  const [to, setTo] = useState(prefilledTo);
  const [problem, setProblem] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [prefilledSeen, setPrefilledSeen] = useState(prefilledTo);
  if (prefilledTo !== prefilledSeen) {
    setPrefilledSeen(prefilledTo);
    setTo(prefilledTo);
    setReviewing(false);
  }
  const [typed, setTyped] = useState('');
  const [contract, setContract] = useState<Contract>('checking');
  const [ticked, setTicked] = useState(false);
  const [fee, setFee] = useState<Read | 'reading'>('reading');
  const [outcome, setOutcome] = useState<Outcome>({ kind: 'idle' });
  const asked = useRef(0);
  const feeFor = useRef<string | null>(null);

  const readFee = async (hash: string) => {
    const mined = await waitMined(wallet.receipt, hash, FEE_WAIT_MS, () => feeFor.current !== hash);
    if (feeFor.current !== hash) return;
    let fee: SentFee = { kind: 'unknown' };
    if (mined.status !== 'timeout' && mined.fee !== null) fee = { kind: 'known', units: mined.fee };
    setOutcome((now) => (now.kind === 'sent' && now.hash === hash ? { ...now, fee } : now));
    holdings.reload();
  };

  const destination = readDestination(to);
  const units = chosen ? toBaseUnits(amount, chosen.decimals) : null;
  const nativeHeld = list.tokens.find((token) => token.chainId === chainId && token.address === null);
  const gasHeld = nativeHeld ? holdings.held(nativeHeld) : undefined;
  const stop = sendStop({
    connected,
    onNetwork: wallet.guard?.ok === true,
    asked: askedFor,
    list: list.state,
    token: chosen,
    held: chosen ? holdings.held(chosen) : undefined,
    gas: gasHeld,
    amount,
    destination: destination.kind,
  });
  const canReview = stop === null && destination.kind === 'address';
  const whyOff = (why: SendStop): string => {
    if (why.why === 'decimals') return t('sendAmountInvalid', { decimals: String(why.decimals) });
    if (why.why === 'wallet' || why.why === 'token') return t(WAYS_OFF[why.why]);
    if (why.why !== 'short') return t(`sendWhy_${why.why}`, { network, gas: gas.symbol });
    const token = chosen?.name ?? '';
    if (hideBalances) return t('sendWhy_shortHidden', { token });
    return /[1-9]/.test(why.held) ? t('sendWhy_short', { token, held: num.exact(why.held) }) : t('sendWhy_none', { token });
  };
  const optionText = (token: SendToken, held: Holding): string => {
    if (!connected || hideBalances || held === undefined) return token.label;
    return held === null ? t('sendTokenUnread', { token: token.label }) : t('sendTokenHeld', { token: token.label, held: num.coin(held) });
  };
  const edit = (set: (value: string) => void) => (event: { target: { value: string } }) => {
    set(event.target.value);
    setReviewing(false);
    setProblem(null);
    feeFor.current = null;
    setOutcome({ kind: 'idle' });
  };

  const callOf = (recipient: string, sent: bigint) =>
    chosen?.address ? { to: chosen.address, data: transferCalldata(recipient, sent) } : { to: recipient, value: toHexValue(sent) };

  const review = async () => {
    if (!canReview || destination.kind !== 'address' || !wallet.address || units === null) return;
    if (sameAddress(destination.address, wallet.address)) return setProblem(t('sendSelf'));
    setProblem(null);
    setTyped('');
    setTicked(false);
    setContract('checking');
    setFee('reading');
    setReviewing(true);
    const turn = ++asked.current;
    const call = callOf(destination.address, units);
    void estimateCallFee((method, params) => wallet.read(method, params), chainId, {
      from: wallet.address,
      value: '0x0',
      ...call,
    }).then((read) => {
      if (turn === asked.current) setFee(read);
    });
    const code = await wallet.code(destination.address);
    if (turn !== asked.current) return;
    setContract(code === null ? 'unknown' : isContractCode(code) ? 'contract' : 'wallet');
  };

  const send = async () => {
    if (destination.kind !== 'address' || !wallet.address || !chosen || units === null) return;
    setOutcome({ kind: 'busy' });
    const gate = await signingGate(api, wallet.address);
    if (gate.kind === 'refused') {
      setReviewing(false);
      return setOutcome({ kind: 'refused', message: t(gate.key) });
    }
    if (gate.kind === 'needed') {
      setReviewing(false);
      return setOutcome({ kind: 'representation', address: gate.address, status: gate.status });
    }
    setReviewing(false);
    const result = await wallet.sign({ kind: 'transaction', ...callOf(destination.address, units) });
    if (result.status === 'sent') {
      recordSent(chosen.chainId, wallet.address, {
        hash: result.hash,
        sentAt: Date.now(),
        kind: 'send',
        label: `${amount.trim()} ${chosen.name} → ${destination.address}`,
      });
      setOutcome({ kind: 'sent', hash: result.hash, fee: { kind: 'waiting' } });
      feeFor.current = result.hash;
      void readFee(result.hash);
    } else if (result.status === 'rejected') setOutcome({ kind: 'refused', message: t('sendRejected') });
    else if (result.status === 'failed') setOutcome({ kind: 'refused', message: result.message });
    else setOutcome({ kind: 'idle' });
  };

  if (regionBlocked)
    return (
      <Panel title={t('sendTitle')}>
        <p className="lt-muted" data-permit-refused="region">
          {t('permitRefused_region')}
        </p>
      </Panel>
    );

  const confirmed =
    destination.kind === 'address' &&
    typed.trim().toLowerCase() === lastFour(destination.address) &&
    contract !== 'checking' &&
    (contract !== 'contract' || ticked);
  const gasShort =
    fee !== 'reading' &&
    fee.known &&
    typeof gasHeld === 'string' &&
    fee.units + (chosen?.address === null ? (units ?? 0n) : 0n) > (toBaseUnits(gasHeld, gas.decimals) ?? 0n);

  return (
    <>
      {outcome.kind === 'representation' && (
        <RepresentationPanel
          address={outcome.address}
          status={outcome.status}
          api={api}
          onEnd={(end) => {
            if (end.kind === 'accepted') void send();
            else if (end.kind === 'rejected') setOutcome({ kind: 'refused', message: t('sendRejected') });
            else if (end.kind === 'region') setOutcome({ kind: 'refused', message: t('permitRefused_region') });
            else setOutcome({ kind: 'refused', message: end.message });
          }}
        />
      )}
      <Panel title={t('sendTitle')}>
        {chosen || networks.length < 2 ? (
          <p className="lt-muted" data-testid={networkLabel(chainId).cashless ? 'beta-money' : undefined}>
            {t(networkLabel(chainId).cashless ? 'sendNoteBeta' : 'sendNote', { network })}
          </p>
        ) : (
          <>
            <p className="lt-muted">{t('sendNoteAny')}</p>
            <BetaMoney chainId={chainId} className="lt-muted" />
          </>
        )}
        <form
          aria-label={t('sendTitle')}
          className="lt-stack"
          onSubmit={(event) => {
            event.preventDefault();
            void review();
          }}
        >
          <label className="lt-field">
            <span id="wallet-send-token-label">{t('sendToken')}</span>
            <select
              data-slot="select"
              value={chosen?.id ?? ''}
              onChange={edit(onPick)}
              disabled={askedFor}
              aria-labelledby="wallet-send-token-label"
              aria-describedby="wallet-send-token-note"
            >
              <option value="">{t('sendTokenChoose')}</option>
              {networks.map((id) => (
                <optgroup key={id} label={networkLabel(id).name}>
                  {offered
                    .filter((token) => token.chainId === id)
                    .map((token) => (
                      <option key={token.id} value={token.id}>
                        {optionText(token, holdings.held(token))}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <small id="wallet-send-token-note">
              {list.state === 'reading'
                ? t('sendTokenListReading')
                : leftOut?.elsewhere
                  ? t('sendTokenListElsewhere', { network: networkLabel(leftOut.chainId).name })
                  : list.state === 'partly' || leftOut
                    ? t('sendTokenListPartly')
                    : connected && (hideBalances ? t('sendTokenListHidden') : t('sendTokenListRead'))}
            </small>
          </label>
          <Field label={t('sendAmount')} hint={t('sendAmountHint')} inputMode="decimal" value={amount} onChange={edit(setAmount)} />
          <Field label={t('sendTo')} hint={t('sendToHint')} value={to} onChange={edit(setTo)} autoComplete="off" spellCheck={false} />
          {destination.kind === 'name' && (
            <>
              <p role="alert">{t('sendNameUnresolved')}</p>
              <p className="lt-muted">{t('sendNameWhy')}</p>
            </>
          )}
          {destination.kind === 'invalid' && <p role="alert">{t('sendInvalidTo')}</p>}
          {problem && <p role="alert">{problem}</p>}
          <Button tone="primary" type="submit" disabled={!canReview || outcome.kind === 'busy'} aria-describedby="wallet-send-why">
            {t('sendReview')}
          </Button>
          <p id="wallet-send-why" className="lt-muted" role="status" data-testid="send-why-off" data-why={stop?.why}>
            {stop && whyOff(stop)}
          </p>
          {stop?.why === 'gas' && (
            <a className="lt-link" href="/wallet/venue">
              {t('sendFromTrading')}
            </a>
          )}
        </form>
        {outcome.kind === 'sent' && (
          <>
            <p role="status">{t('sendSent', { hash: outcome.hash })}</p>
            <p
              data-testid="send-network-fee"
              data-fee={outcome.fee.kind}
              data-fee-units={outcome.fee.kind === 'known' ? outcome.fee.units.toString() : undefined}
            >
              {outcome.fee.kind === 'waiting'
                ? t('sendFeeWaiting')
                : outcome.fee.kind === 'known'
                  ? t('sendFeeKnown', { fee: exactUnits(outcome.fee.units, gas.decimals), symbol: gas.symbol })
                  : t('sendFeeUnknown')}
            </p>
          </>
        )}
        {outcome.kind === 'refused' && <p role="alert">{outcome.message}</p>}
      </Panel>
      {reviewing && destination.kind === 'address' && chosen && (
        <Dialog title={t('reviewTitle')} onClose={() => setReviewing(false)}>
          <dl className="lt-kv">
            <div>
              <dt>{t('reviewFrom')}</dt>
              <dd className="lt-num">{wallet.address}</dd>
            </div>
            <div>
              <dt>{t('reviewTo')}</dt>
              <dd className="lt-num">{destination.address}</dd>
            </div>
            <div>
              <dt>{t('reviewAmount')}</dt>
              <dd className="lt-num">
                {amount.trim()} {chosen.name}
              </dd>
            </div>
            {chosen.address && (
              <div>
                <dt>{t('reviewTokenContract')}</dt>
                <dd className="lt-num">{chosen.address}</dd>
              </div>
            )}
            <div>
              <dt>{t('reviewNetwork')}</dt>
              <dd>{network}</dd>
            </div>
            <div data-testid="send-fee-estimate" data-fee={fee === 'reading' ? 'reading' : fee.known ? 'known' : 'unknown'}>
              <dt>{t('reviewFee')}</dt>
              <dd className="lt-num">
                {fee === 'reading' ? t('reviewFeeReading') : fee.known ? `${num.exact(fee.amount)} ${gas.symbol}` : t('reviewFeeUnknown')}
              </dd>
            </div>
          </dl>
          {gasShort && !hideBalances && (
            <p className="lt-muted">{t('reviewFeeShort', { held: num.exact(gasHeld), symbol: gas.symbol, network })}</p>
          )}
          {contract === 'checking' && <p role="status">{t('reviewChecking')}</p>}
          {contract === 'contract' && (
            <>
              <p role="note">{t('reviewContract')}</p>
              <Checkbox checked={ticked} onCheckedChange={setTicked}>
                {t('reviewContractTick')}
              </Checkbox>
            </>
          )}
          {contract === 'unknown' && <p role="note">{t('reviewContractUnknown')}</p>}
          <Field
            label={t('reviewLastFour')}
            hint={t('reviewLastFourHint')}
            value={typed}
            maxLength={4}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
          />
          <div className="lt-actions">
            <Button tone="secondary" onClick={() => setReviewing(false)}>
              {t('reviewBack')}
            </Button>
            <Button tone="primary" disabled={!confirmed || outcome.kind === 'busy'} onClick={() => void send()}>
              {t('reviewSend')}
            </Button>
          </div>
        </Dialog>
      )}
    </>
  );
}
