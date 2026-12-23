import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { sleep as pause } from '@intafaced/contracts/sleep';
import type { OwnMoveView as OwnMove } from '@intafaced/contracts/bank-trading-account-reads';
import { BANK_OWN_MOVES_LIST, BANK_OWN_MOVES_MESSAGE, BANK_OWN_MOVES_RECORD_DEPOSIT } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_OWN_MOVES_TO_WALLET } from '@intafaced/contracts/bank-own-moves-2-procedures';
import { ScrollTable } from '../../more';
import { displayAmount } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import { StepUpConfirm } from '../../money';
import type { StepUpBegin } from '../../account';
import {
  APP_CHAIN_ID,
  canonicalAmount,
  createVenueAccountApi,
  gasToken,
  networkLabel,
  toTokenUnits,
  transferCalldata,
  usePolled,
  useWallet,
  type VenueDepositRoute,
} from '../../protocol';
import { useOwner } from '../venue/VenueKit';
import { tradingAccountCopy } from './trading-account-copy';
import { moveInRefusal, readWayToVenue, underMinimum, wayToVenue, type MoveBlock, type PartnerFree } from './move-route';
import { MoveTerms } from './MoveTerms';
import { RefusalReference } from '../../../shared/refusal-reference';
import { usePractice } from '../../../shared/practice';
import { PracticeMoves } from '../../../shared/PracticeMoves';

export const MOVE_ASSET = 'USDC';
const ASSET = MOVE_ASSET;
const READ_EVERY_MS = 3_000;
export const MOVE_AMOUNT_ID = 'move-in-amount';
const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 1_500;
const RECORD_AGAIN_MS = [1_000, 3_000];
const depositKey = (moveId: string) => `intafaced:trading-move-in:${moveId}`;

type T = ReturnType<typeof tradingAccountCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Credit = 'credited' | 'not_credited' | 'waiting';
type Refusal = { title: string; body: string; code?: string };
type Asked = { moveId: string; amount: string; walletSignature: string; stepUpApprovalId: string };

type Stage =
  | { at: 'idle' }
  | { at: 'review'; moveId: string; amount: string }
  | { at: 'signing' | 'sending'; moveId: string; amount: string }
  | { at: 'unsure'; moveId: string; amount: string }
  | { at: 'depositing'; move: OwnMove }
  | { at: 'recording'; move: OwnMove; tx: string; failed: Failed | null }
  | { at: 'crediting'; move: OwnMove; tx: string }
  | { at: 'done'; move: OwnMove; tx: string; credit: Credit; again: boolean };

function keptDeposit(moveId: string): string | null {
  try {
    return localStorage.getItem(depositKey(moveId));
  } catch {
    return null;
  }
}

function keepDeposit(moveId: string, hash: string): boolean {
  try {
    localStorage.setItem(depositKey(moveId), hash);
    return true;
  } catch {
    return false;
  }
}

async function underMoveLock<R>(moveId: string, send: () => Promise<R>, held: () => R): Promise<R> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: LockManager }).locks;
  if (!locks) return send();
  return locks.request(depositKey(moveId), { ifAvailable: true }, (lock) => (lock ? send() : held()));
}

export function Owned({ children, fallback }: { children: (owner: string) => ReactNode; fallback?: ReactNode }) {
  const { t } = tradingAccountCopy.useCopy();
  const owner = useOwner();
  if (!owner) return fallback ?? <p className="lt-hint">{t('connectFirst')}</p>;
  return <>{children(owner)}</>;
}

export function useOwnMoves() {
  const { api, userId } = useSession();
  return usePolled((signal) => api.call(BANK_OWN_MOVES_LIST, { limit: 20 }, { signal }), `moves:${userId}`, READ_EVERY_MS);
}

type OwnMoves = ReturnType<typeof useOwnMoves>;

export function MoveIn({
  owner,
  venue,
  partner,
  spending,
  moves,
  start = '',
  onMoved,
}: {
  owner: string;
  venue: { name: string };
  partner: string | null;
  spending: PartnerFree | null;
  moves: OwnMoves;
  start?: string;
  onMoved: () => void;
}) {
  const { t } = tradingAccountCopy.useCopy();
  const { api, userId } = useSession();
  const practice = usePractice();
  const wallet = useWallet();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const door = usePolled((signal) => account.status(signal), `move:door:${userId}`, 30_000);
  const { timeZone } = usePreferences();
  const way = wayToVenue(door.data);
  const route: VenueDepositRoute | null = way.route;
  const blocked = door.data ? way.block : null;
  const [amount, setAmount] = useState(start);
  const [stage, setStage] = useState<Stage>({ at: 'idle' });
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const kept = useRef<Asked | null>(null);
  const inFlight = useRef(false);
  const sentHere = useRef(new Map<string, string>());
  const busy =
    stage.at === 'signing' ||
    stage.at === 'sending' ||
    stage.at === 'depositing' ||
    stage.at === 'crediting' ||
    (stage.at === 'recording' && stage.failed === null);

  const partnerName = partner ?? (moves.data ?? [])[0]?.partner ?? null;
  const refuse = (body: string, code?: string) => setRefusal({ title: t('moveRefusedTitle'), body, ...(code ? { code } : {}) });
  const refuseWith = (failure: Failed) => refuse(failure.message, failure.code);
  const leftInWallet = (move: OwnMove, body: string) => {
    setStage({ at: 'idle' });
    setRefusal({
      title: t('moveInWalletTitle', { amount: displayAmount(move.amount, 2), asset: move.assetId, venue: venue.name }),
      body,
    });
  };
  const blockText = (block: MoveBlock, way: VenueDepositRoute | null) =>
    block === 'unread'
      ? t('moveRouteUnread', { venue: venue.name })
      : block === 'other_network' && way
        ? t('moveOtherNetwork', {
            venue: venue.name,
            asset: ASSET,
            network: networkLabel(way.chainId).name,
            walletNetwork: networkLabel(APP_CHAIN_ID).name,
          })
        : t('moveNoRoute', { venue: venue.name, asset: ASSET });
  const sentFor = (moveId: string) => sentHere.current.get(moveId) ?? keptDeposit(moveId);

  const once = async (step: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      await step();
    } finally {
      inFlight.current = false;
    }
  };

  /** Why the wallet's deposit could not follow the partner's payment, read now; null when nothing known stops it. */
  const depositStop = async (sent: string): Promise<string | null> => {
    const { route: way, block } = await readWayToVenue(() => account.status());
    if (block !== null) return `${blockText(block, way)} ${t('moveNothingSent')}`;
    if (toTokenUnits(sent, way.tokenDecimals) === null) return t('moveBadAmount', { count: String(way.tokenDecimals) });
    const minimum = underMinimum(sent, way);
    if (minimum) return t('moveBelowMinimum', { venue: venue.name, minimum, asset: ASSET, amount: sent });
    const network = networkLabel(way.chainId).name;
    if (wallet.chainId !== null && wallet.chainId !== way.chainId) return t('moveWalletNetwork', { network });
    const gas = await Promise.resolve()
      .then(() => wallet.read('eth_getBalance', [owner, 'latest']))
      .catch(() => null);
    return typeof gas === 'string' && /^0x0+$/.test(gas) ? t('moveNoGas', { gas: gasToken(way.chainId).symbol, network }) : null;
  };

  const review = async () => {
    setRefusal(null);
    const sent = canonicalAmount(amount);
    const decimals = route?.tokenDecimals ?? 6;
    if (sent === null || toTokenUnits(amount, decimals) === null) return refuse(t('moveBadAmount', { count: String(decimals) }));
    const over = moveInRefusal(sent, spending);
    if (over === 'other_asset' && spending)
      return refuse(t('moveOtherAsset', { partner: spending.partner, held: spending.others.join(', '), asset: ASSET, venue: venue.name }));
    if (over && spending)
      return refuse(
        over === 'above'
          ? t('moveAboveFree', { partner: spending.partner, free: spending.free ?? '', asset: ASSET, amount: sent })
          : t('moveFreeUnreported', { partner: spending.partner, asset: ASSET, amount: sent }),
        'bank.own_move_above_free',
      );
    const stop = await depositStop(sent);
    if (stop) return refuse(stop);
    setStage({ at: 'review', moveId: crypto.randomUUID(), amount: sent });
  };

  const stepUp = (moveId: string, sent: string): StepUpBegin => ({
    scope: 'bank.step_up.ownMoves.toWallet',
    purpose: 'ownMoves.toWallet',
    target: owner,
    amount: sent,
    fields: { moveId, assetId: ASSET, amount: sent, wallet: owner },
  });

  const creditOf = async (tx: string): Promise<Credit> => {
    const read = await account.deposits(owner).catch(() => null);
    const mine = read?.ok ? read.data.value.find((d) => d.txHash.toLowerCase() === tx.toLowerCase()) : undefined;
    return mine?.status === 'credited' ? 'credited' : mine?.status === 'not_credited' ? 'not_credited' : 'waiting';
  };

  const follow = async (move: OwnMove, tx: string) => {
    setRefusal(null);
    setStage({ at: 'crediting', move, tx });
    const until = Date.now() + FOLLOW_MS;
    let credit = await creditOf(tx);
    while (credit === 'waiting' && Date.now() < until) {
      await pause(FOLLOW_EVERY_MS);
      credit = await creditOf(tx);
    }
    moves.reload();
    onMoved();
    setStage({ at: 'done', move, tx, credit, again: false });
  };

  const record = async (move: OwnMove, tx: string) => {
    setRefusal(null);
    setStage({ at: 'recording', move, tx, failed: null });
    let recorded = await api.call(BANK_OWN_MOVES_RECORD_DEPOSIT, { moveId: move.id, depositTx: tx });
    for (const wait of RECORD_AGAIN_MS) {
      if (recorded.ok) break;
      await pause(wait);
      recorded = await api.call(BANK_OWN_MOVES_RECORD_DEPOSIT, { moveId: move.id, depositTx: tx });
    }
    if (!recorded.ok) return setStage({ at: 'recording', move, tx, failed: recorded });
    moves.reload();
    onMoved();
    await follow(recorded.data, tx);
  };

  const sendDeposit = async (move: OwnMove): Promise<string | null> => {
    const { route: way, block } = await readWayToVenue(() => account.status());
    if (block !== null) {
      leftInWallet(move, blockText(block, way));
      return null;
    }
    const units = toTokenUnits(move.amount, way.tokenDecimals);
    if (units === null) {
      leftInWallet(move, t('moveBadAmount', { count: String(way.tokenDecimals) }));
      return null;
    }
    const minimum = underMinimum(move.amount, way);
    if (minimum) {
      leftInWallet(move, t('moveDepositBelowMinimum', { venue: venue.name, minimum, asset: ASSET, amount: move.amount }));
      return null;
    }
    return underMoveLock(
      move.id,
      async () => {
        const already = sentFor(move.id);
        if (already) return already;
        const sent = await wallet.sign({ kind: 'transaction', to: way.token, data: transferCalldata(way.address, units) });
        if (sent.status !== 'sent') {
          leftInWallet(
            move,
            sent.status === 'rejected'
              ? t('moveDepositRejected', { venue: venue.name })
              : t('moveDepositFailed', { detail: sent.status === 'failed' ? sent.message : '' }),
          );
          return null;
        }
        sentHere.current.set(move.id, sent.hash);
        keepDeposit(move.id, sent.hash);
        return sent.hash;
      },
      () => {
        setStage({ at: 'idle' });
        setRefusal({ title: t('moveAlreadyAskedTitle'), body: t('moveAlreadyAsked') });
        return null;
      },
    );
  };

  const deposit = (move: OwnMove) =>
    once(async () => {
      setRefusal(null);
      setStage({ at: 'depositing', move });
      if (move.depositTx) return follow(move, move.depositTx);
      const tx = sentFor(move.id) ?? (await sendDeposit(move));
      if (tx) await record(move, tx);
    });

  const payWallet = async (asked: Asked) => {
    const again = stage.at === 'unsure';
    const { moveId, amount: sent } = asked;
    setRefusal(null);
    setStage({ at: 'sending', moveId, amount: sent });
    const unsure = (body: string, code?: string) => {
      setStage({ at: 'unsure', moveId, amount: sent });
      setRefusal({
        title: t('moveUnsureTitle', { partner: partnerName ?? t('spendingTitle'), amount: displayAmount(sent, 2), asset: ASSET }),
        body,
        ...(code ? { code } : {}),
      });
    };
    if (again) {
      const way = await readWayToVenue(() => account.status());
      if (way.block !== null) return unsure(blockText(way.block, way.route));
    }
    const stop = again ? null : await depositStop(sent);
    if (stop) {
      setStage({ at: 'idle' });
      return refuse(stop);
    }
    const moved = await api.call(BANK_OWN_MOVES_TO_WALLET, {
      moveId,
      assetId: ASSET,
      amount: sent,
      wallet: owner,
      walletSignature: asked.walletSignature,
      stepUpApprovalId: asked.stepUpApprovalId,
    });
    if (!moved.ok) {
      if (again || moved.reason === 'uncertain') return unsure(moved.message, moved.code);
      setStage({ at: 'idle' });
      return refuseWith(moved);
    }
    moves.reload();
    onMoved();
    await deposit(moved.data);
  };

  const send = async (stepUpApprovalId: string) => {
    if (stage.at !== 'review') return;
    const { moveId, amount: sent } = stage;
    setRefusal(null);
    setStage({ at: 'signing', moveId, amount: sent });
    const message = await api.call(BANK_OWN_MOVES_MESSAGE, { moveId, assetId: ASSET, amount: sent, wallet: owner });
    if (!message.ok) {
      setStage({ at: 'idle' });
      return refuseWith(message);
    }
    const signed = await wallet.sign({ kind: 'message', message: message.data.message });
    if (signed.status !== 'signed') {
      setStage({ at: 'idle' });
      return refuse(
        signed.status === 'rejected'
          ? t('moveWalletRejected')
          : t('moveWalletFailed', { detail: signed.status === 'failed' ? signed.message : '' }),
      );
    }
    kept.current = { moveId, amount: sent, walletSignature: signed.signature, stepUpApprovalId };
    await payWallet(kept.current);
  };

  const again = async () => {
    const first = kept.current;
    if (!first) return;
    setRefusal(null);
    const moved = await api.call(BANK_OWN_MOVES_TO_WALLET, {
      moveId: first.moveId,
      assetId: ASSET,
      amount: first.amount,
      wallet: owner,
      walletSignature: first.walletSignature,
      stepUpApprovalId: first.stepUpApprovalId,
    });
    if (!moved.ok) return refuseWith(moved);
    const tx = moved.data.depositTx;
    if (!tx) return deposit(moved.data);
    setStage({ at: 'done', move: moved.data, tx, credit: await creditOf(tx), again: true });
  };

  const current = 'move' in stage ? stage.move.id : null;
  const unfinished = (moves.data ?? []).filter((m) => m.direction === 'in' && m.status === 'sent' && !m.depositTx && m.id !== current);
  const unfinishedStop = (m: OwnMove): string | null => {
    if (m.wallet.toLowerCase() !== owner.toLowerCase()) return t('moveOtherWallet', { wallet: m.wallet });
    if (blocked !== null) return t('moveStaysInWallet', { venue: venue.name });
    const minimum = underMinimum(m.amount, route);
    return minimum ? t('moveDepositBelowMinimum', { venue: venue.name, minimum, asset: m.assetId, amount: m.amount }) : null;
  };
  if (practice) return <PracticeMoves />;
  return (
    <section className="lt-stack" aria-label={t('moveTitle')} data-testid="move-in">
      <h2>{t('moveTitle')}</h2>
      <p className="lt-hint">{t('moveLead')}</p>
      {blocked !== null && (stage.at === 'idle' || stage.at === 'done') ? (
        <p id={MOVE_AMOUNT_ID} tabIndex={-1} className="lt-refusal" data-testid="move-blocked" data-block={blocked}>
          {blockText(blocked, route)}
        </p>
      ) : stage.at === 'idle' || stage.at === 'done' ? (
        <div className="lt-actions">
          <Field
            id={MOVE_AMOUNT_ID}
            label={t('moveAmount', { asset: ASSET })}
            name="move-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
          <Button onClick={() => void once(review)}>{t('moveReview')}</Button>
        </div>
      ) : null}
      {stage.at === 'review' ? (
        <div data-testid="move-review" className="lt-stack">
          <ol>
            <li data-leg="partner">
              {t('moveLegPartner', {
                partner: partnerName ?? t('spendingTitle'),
                amount: displayAmount(stage.amount, 2),
                asset: ASSET,
                wallet: owner,
              })}
            </li>
            <li data-leg="deposit">{t('moveLegDeposit', { amount: displayAmount(stage.amount, 2), asset: ASSET, venue: venue.name })}</li>
          </ol>
          <MoveTerms owner={owner} route={route} asset={ASSET} partner={partnerName ?? t('spendingTitle')} venue={venue} />
          <StepUpConfirm
            key={stage.moveId}
            request={() => stepUp(stage.moveId, stage.amount)}
            words={{
              why: t('moveStepUpWhy'),
              code: t('moveStepUpCode'),
              codeHint: t('moveStepUpCodeHint'),
              codeShort: t('moveStepUpCodeShort'),
              noFactor: t('moveStepUpNoFactor'),
            }}
            disabled={busy}
            onApproved={(id) => void send(id)}
          />
        </div>
      ) : null}
      {stage.at === 'signing' ? <p role="status">{t('moveSigning')}</p> : null}
      {stage.at === 'sending' ? <p role="status">{t('moveSending')}</p> : null}
      {stage.at === 'depositing' ? <p role="status">{t('moveDepositing')}</p> : null}
      {stage.at === 'recording' ? (
        <div data-testid="move-recording" data-move={stage.move.id} className="lt-stack">
          <p role="status">
            {t('moveRecording')} <Tx hash={stage.tx} sent={t('legSent')} />
          </p>
          {stage.failed ? (
            <>
              <p className="lt-refusal" role="alert" data-testid="move-record-refusal">
                {stage.failed.message} {stage.failed.code ? <RefusalReference code={stage.failed.code} /> : null}
              </p>
              <Button onClick={() => void once(() => record(stage.move, stage.tx))}>{t('moveRecordIt')}</Button>
            </>
          ) : null}
        </div>
      ) : null}
      {stage.at === 'crediting' ? <p role="status">{t('moveCrediting', { venue: venue.name })}</p> : null}
      {stage.at === 'done' ? (
        <div data-testid="move-result" data-move={stage.move.id} data-credit={stage.credit} className="lt-stack">
          <p role="status">
            {stage.credit === 'credited'
              ? t('moveDone', { venue: venue.name, amount: displayAmount(stage.move.amount, 2), asset: stage.move.assetId })
              : stage.credit === 'not_credited'
                ? t('moveNotCredited', { venue: venue.name, amount: displayAmount(stage.move.amount, 2), asset: stage.move.assetId })
                : t('moveWaiting', { venue: venue.name, amount: displayAmount(stage.move.amount, 2), asset: stage.move.assetId })}
          </p>
          {stage.again ? <p data-testid="move-again-note">{t('moveAgainSame')}</p> : null}
          <MoveLegs move={stage.move} venue={venue} t={t} />
          {stage.credit === 'waiting' ? (
            <Button tone="secondary" onClick={() => void once(() => follow(stage.move, stage.tx))}>
              {t('moveCheckAgain')}
            </Button>
          ) : null}
          <Button tone="secondary" onClick={() => void again()}>
            {t('moveSendAgain')}
          </Button>
        </div>
      ) : null}
      {refusal ? (
        <div role="alert" className="lt-refusal" data-testid="move-refusal">
          <strong>{refusal.title}</strong> <span data-refusal-body>{refusal.body}</span>{' '}
          {refusal.code ? <RefusalReference code={refusal.code} /> : null}
        </div>
      ) : null}
      {stage.at === 'unsure' ? (
        <Button onClick={() => (kept.current ? void payWallet(kept.current) : undefined)}>{t('moveAskAgain')}</Button>
      ) : null}
      {unfinished.length > 0 && !busy && stage.at !== 'review' ? (
        <ul className="lt-stack" aria-label={t('moveUnfinishedTitle')} data-testid="moves-unfinished">
          {unfinished.map((m) => {
            const stop = sentFor(m.id) ? null : unfinishedStop(m);
            return (
              <li key={m.id} data-move={m.id} className="lt-stack">
                <p>
                  {t('moveUnfinished', {
                    partner: m.partner,
                    amount: displayAmount(m.amount, 2),
                    asset: m.assetId,
                    time: stamp(m.sentAt ?? m.createdAt, timeZone),
                    venue: venue.name,
                  })}
                </p>
                {stop ? (
                  <p className="lt-hint">{stop}</p>
                ) : (
                  <Button onClick={() => void deposit(m)}>
                    {sentFor(m.id) ? t('moveRecordIt') : t('moveFinish', { venue: venue.name })}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

export function MovesMade({ moves }: { moves: OwnMoves }) {
  const { t } = tradingAccountCopy.useCopy();
  const made = (moves.data ?? []).filter((m) => m.direction === 'in');
  return (
    <section className="lt-stack" aria-label={t('movesTitle')} data-testid="moves-made">
      <h2>{t('movesTitle')}</h2>
      {made.length === 0 ? (
        <p className="lt-hint">{t('movesNone')}</p>
      ) : (
        <ScrollTable label={t('movesTitle')} headers={[t('hMove'), t('hPartnerLeg'), t('hDepositLeg')]}>
          {made.map((m) => (
            <tr key={m.id} data-move={m.id}>
              <td className="lt-mono">
                {displayAmount(m.amount, 2)} {m.assetId}
              </td>
              <td data-cell="partner-leg">{m.deliveryTx ? <Tx hash={m.deliveryTx} sent={t('legSent')} /> : t('legNotYet')}</td>
              <td data-cell="deposit-leg" data-confirmed={m.depositConfirmed ? 'yes' : 'no'}>
                {m.depositTx ? <Tx hash={m.depositTx} sent={m.depositConfirmed ? t('legConfirmed') : t('legClaimed')} /> : t('legNotYet')}
              </td>
            </tr>
          ))}
        </ScrollTable>
      )}
    </section>
  );
}

function shortTx(hash: string): string {
  return `${hash.slice(0, 10)}…${hash.slice(-8)}`;
}

function Tx({ hash, sent }: { hash: string; sent: string }) {
  return (
    <span data-tx={hash} title={hash}>
      {sent} {shortTx(hash)}
    </span>
  );
}

function MoveLegs({ move, venue, t }: { move: OwnMove; venue: { name: string }; t: T }) {
  return (
    <ol data-testid="move-legs">
      <li data-leg="partner">
        {t('moveLegPartner', { partner: move.partner, amount: displayAmount(move.amount, 2), asset: move.assetId, wallet: move.wallet })}{' '}
        <span data-tx={move.deliveryTx ?? ''} title={move.deliveryTx ?? undefined}>
          {move.deliveryTx ? shortTx(move.deliveryTx) : null}
        </span>{' '}
        <span data-fee>
          {move.partnerFee === null ? t('moveFeeUnknown') : t('moveFee', { fee: `${displayAmount(move.partnerFee, 2)} ${move.assetId}` })}
        </span>
      </li>
      <li data-leg="deposit">
        {t('moveLegDeposit', { amount: displayAmount(move.amount, 2), asset: move.assetId, venue: venue.name })}{' '}
        <span data-tx={move.depositTx ?? ''} title={move.depositTx ?? undefined}>
          {move.depositTx ? shortTx(move.depositTx) : null}
        </span>{' '}
        {move.depositTx ? (
          <span data-confirmed={move.depositConfirmed ? 'yes' : 'no'}>{move.depositConfirmed ? t('legConfirmed') : t('legClaimed')}</span>
        ) : null}{' '}
        <span data-fee>{t('moveFeeUnknown')}</span>
      </li>
    </ol>
  );
}
