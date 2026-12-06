import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { sleep as pause } from '@intafaced/contracts/sleep';
import type { OwnMoveView as OwnMove } from '@intafaced/contracts/bank-trading-account-reads';
import { BANK_OWN_MOVES_LIST, BANK_OWN_MOVES_MESSAGE, BANK_OWN_MOVES_RECORD_DEPOSIT } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_OWN_MOVES_TO_WALLET } from '@intafaced/contracts/bank-own-moves-2-procedures';
import { ScrollTable } from '../../more';
import { displayAmount } from '../../../shared/money';
import type { ApiResult } from '../../../shared/api';
import { useSession } from '../../session';
import { StepUpConfirm } from '../../money';
import type { StepUpBegin } from '../../account';
import {
  APP_CHAIN_ID,
  canonicalAmount,
  createVenueAccountApi,
  toTokenUnits,
  transferCalldata,
  usePolled,
  useWallet,
  type VenueDepositRoute,
} from '../../protocol';
import { useOwner } from '../venue/VenueKit';
import { tradingAccountCopy } from './trading-account-copy';
import { depositRoute, moveInRefusal, routeOf, type PartnerFree } from './move-route';

/**
 * The move from spending to trading (J-derivatives-25 #2 #3), two legs, each sent once: the partner's transfer from the
 * main balance to the person's own wallet (svc-bank `ownMoves.toWallet`, after a fresh second factor and the wallet's
 * signature naming the move), then the wallet's own signed deposit to the venue's deposit address, which svc-bank records
 * against the move.
 *
 * The deposit is asked of the wallet once per move, across presses and tabs: a press while one is running does
 * nothing, the wallet is asked only under the move's lock across tabs, and the sent transaction's hash is kept by the
 * move before anything else can fail. A kept hash is recorded again, never sent again, until svc-bank has it. "Credited"
 * is said only when the venue's own deposit record for that hash says so; otherwise the move reads sent and waited for.
 * If this crashes after the wallet sends and before svc-bank records it, the money is at the venue in the person's own
 * account, and the kept hash records it on the next press.
 */

/** The asset a move carries: TEST USDC on the stack, the venue's deposit route's own asset. */
export const MOVE_ASSET = 'USDC';
const ASSET = MOVE_ASSET;
const READ_EVERY_MS = 3_000;
/** The move's amount field, which a margin call's action opens (J-derivatives-26 #2). */
export const MOVE_AMOUNT_ID = 'move-in-amount';
const FOLLOW_MS = 120_000;
const FOLLOW_EVERY_MS = 1_500;
/** How long the room waits before asking svc-bank again to record a sent deposit, one wait per extra ask. */
const RECORD_AGAIN_MS = [1_000, 3_000];
/** Where the room keeps a move's sent deposit, and the lock its wallet is asked under: one per move, across tabs. */
const depositKey = (moveId: string) => `intafaced:trading-move-in:${moveId}`;

type T = ReturnType<typeof tradingAccountCopy.useCopy>['t'];
type Failed = Extract<ApiResult<unknown>, { ok: false }>;
/** What the venue's own deposit record says of the sent hash: credited, not credited, or not yet either. */
type Credit = 'credited' | 'not_credited' | 'waiting';

/** Where a move stands in this room. */
type Stage =
  | { at: 'idle' }
  | { at: 'review'; moveId: string; amount: string }
  | { at: 'signing' | 'sending'; moveId: string; amount: string }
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

/** Keeps the sent hash in storage; false when the browser refuses, and the room's own memory of it (`sentHere`) stands. */
function keepDeposit(moveId: string, hash: string): boolean {
  try {
    localStorage.setItem(depositKey(moveId), hash);
    return true;
  } catch {
    return false;
  }
}

/**
 * Runs `send` under the move's lock across tabs, or answers null at once when another tab holds it. A browser with no
 * lock manager runs it under this tab's own guard and the kept hash alone.
 */
async function underMoveLock<R>(moveId: string, send: () => Promise<R>, held: () => R): Promise<R> {
  const locks = typeof navigator === 'undefined' ? undefined : (navigator as { locks?: LockManager }).locks;
  if (!locks) return send();
  return locks.request(depositKey(moveId), { ifAvailable: true }, (lock) => (lock ? send() : held()));
}

/** The room's wallet, the one that signs each move in and out: the room asks to connect it before anything else. */
export function Owned({ children }: { children: (owner: string) => ReactNode }) {
  const { t } = tradingAccountCopy.useCopy();
  const owner = useOwner();
  if (!owner) return <p className="lt-hint">{t('connectFirst')}</p>;
  return <>{children(owner)}</>;
}

export function MoveIn({
  owner,
  venue,
  partner,
  spending,
  onMoved,
}: {
  owner: string;
  venue: { id: string | undefined; name: string };
  partner: string | null;
  /** The partner's own free figure for the move's asset, from the spending group's read; null when not known here. */
  spending: PartnerFree | null;
  onMoved: () => void;
}) {
  const { t } = tradingAccountCopy.useCopy();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const door = usePolled((signal) => account.status(signal), `move:door:${userId}`, 30_000);
  const route: VenueDepositRoute | null = routeOf(door.data);
  const moves = usePolled((signal) => api.call(BANK_OWN_MOVES_LIST, { limit: 20 }, { signal }), `moves:${userId}`, READ_EVERY_MS);
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState<Stage>({ at: 'idle' });
  /** A refusal's words, its code when it has one, and the asset to convert from when converting is what to do (#14284). */
  const [refusal, setRefusal] = useState<{ body: string; code?: string; convertFrom?: string } | null>(null);
  const kept = useRef<{ moveId: string; amount: string; walletSignature: string; stepUpApprovalId: string | null } | null>(null);
  const inFlight = useRef(false);
  const sentHere = useRef(new Map<string, string>());
  const busy =
    stage.at === 'signing' ||
    stage.at === 'sending' ||
    stage.at === 'depositing' ||
    stage.at === 'crediting' ||
    (stage.at === 'recording' && stage.failed === null);

  const refuseWith = (failure: Failed) => setRefusal({ body: failure.message, ...(failure.code ? { code: failure.code } : {}) });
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

  const review = () => {
    setRefusal(null);
    const sent = canonicalAmount(amount);
    const decimals = route?.tokenDecimals ?? 6;
    if (sent === null || toTokenUnits(amount, decimals) === null)
      return setRefusal({ body: t('moveBadAmount', { count: String(decimals) }) });
    // Above what the partner reports free (#3): refused here with its figure, before the second factor or the wallet is asked.
    const over = moveInRefusal(sent, spending);
    // The partner holds the money in another asset only (#14284): say which, and what to do, in plain words.
    if (over === 'other_asset' && spending)
      return setRefusal({
        body: t('moveOtherAsset', { partner: spending.partner, held: spending.others.join(', '), asset: ASSET, venue: venue.name }),
        convertFrom: spending.others[0]!,
      });
    if (over && spending)
      return setRefusal({
        body:
          over === 'above'
            ? t('moveAboveFree', { partner: spending.partner, free: spending.free ?? '', asset: ASSET, amount: sent })
            : t('moveFreeUnreported', { partner: spending.partner, asset: ASSET, amount: sent }),
        code: 'bank.own_move_above_free',
      });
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
    const route = await depositRoute(routeOf(door.data), () => account.status());
    const units = route ? toTokenUnits(move.amount, route.tokenDecimals) : null;
    if (!route || units === null || route.chainId !== APP_CHAIN_ID) {
      setStage({ at: 'idle' });
      setRefusal({ body: t('moveNoRoute', { venue: venue.name, asset: ASSET }) });
      return null;
    }
    return underMoveLock(
      move.id,
      async () => {
        const already = sentFor(move.id);
        if (already) return already;
        const sent = await wallet.sign({ kind: 'transaction', to: route.token, data: transferCalldata(route.address, units) });
        if (sent.status !== 'sent') {
          setStage({ at: 'idle' });
          setRefusal({
            body:
              sent.status === 'rejected'
                ? t('moveWalletRejected')
                : t('moveWalletFailed', { detail: sent.status === 'failed' ? sent.message : '' }),
          });
          return null;
        }
        sentHere.current.set(move.id, sent.hash);
        keepDeposit(move.id, sent.hash);
        return sent.hash;
      },
      () => {
        setStage({ at: 'idle' });
        setRefusal({ body: t('moveAlreadyAsked') });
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

  const send = async (stepUpApprovalId: string | null) => {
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
      return setRefusal({
        body:
          signed.status === 'rejected'
            ? t('moveWalletRejected')
            : t('moveWalletFailed', { detail: signed.status === 'failed' ? signed.message : '' }),
      });
    }
    kept.current = { moveId, amount: sent, walletSignature: signed.signature, stepUpApprovalId };
    setStage({ at: 'sending', moveId, amount: sent });
    const moved = await api.call(BANK_OWN_MOVES_TO_WALLET, {
      moveId,
      assetId: ASSET,
      amount: sent,
      wallet: owner,
      walletSignature: signed.signature,
      ...(stepUpApprovalId ? { stepUpApprovalId } : {}),
    });
    if (!moved.ok) {
      setStage({ at: 'idle' });
      return refuseWith(moved);
    }
    moves.reload();
    onMoved();
    await deposit(moved.data);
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
      ...(first.stepUpApprovalId ? { stepUpApprovalId: first.stepUpApprovalId } : {}),
    });
    if (!moved.ok) return refuseWith(moved);
    const tx = moved.data.depositTx;
    if (!tx) return deposit(moved.data);
    setStage({ at: 'done', move: moved.data, tx, credit: await creditOf(tx), again: true });
  };

  const partnerName = partner ?? (moves.data ?? [])[0]?.partner ?? null;
  const current = 'move' in stage ? stage.move.id : null;
  const unfinished = (moves.data ?? []).filter((m) => m.status === 'sent' && !m.depositTx && m.id !== current);
  return (
    <section className="lt-stack" aria-label={t('moveTitle')} data-testid="move-in">
      <h2>{t('moveTitle')}</h2>
      <p className="lt-hint">{t('moveLead')}</p>
      {stage.at === 'idle' || stage.at === 'done' ? (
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
          <Button onClick={review}>{t('moveReview')}</Button>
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
          <StepUpConfirm
            key={stage.moveId}
            request={() => stepUp(stage.moveId, stage.amount)}
            words={{
              why: t('moveStepUpWhy'),
              code: t('moveStepUpCode'),
              codeHint: t('moveStepUpCodeHint'),
              codeShort: t('moveStepUpCodeShort'),
              noFactor: t('moveStepUpNoFactor'),
              sendWithout: t('moveStepUpSendWithout'),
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
                {stage.failed.message} {stage.failed.code ? <code>{stage.failed.code}</code> : null}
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
          <strong>{t('moveRefusedTitle')}</strong> <span data-refusal-body>{refusal.body}</span>{' '}
          {refusal.code ? <code>{refusal.code}</code> : null}
          {refusal.convertFrom ? (
            <div className="lt-actions">
              <a
                className="lt-button lt-button-secondary"
                data-testid="move-convert"
                href={`/trade/convert?from=${encodeURIComponent(refusal.convertFrom)}&to=${encodeURIComponent(ASSET)}`}
              >
                {t('moveConvert', { held: refusal.convertFrom, asset: ASSET })}
              </a>
            </div>
          ) : null}
        </div>
      ) : null}
      {unfinished.length > 0 && !busy && stage.at !== 'review'
        ? unfinished.map((m) => (
            <Button key={m.id} onClick={() => void deposit(m)}>
              {sentFor(m.id) ? t('moveRecordIt') : t('moveFinish', { venue: venue.name })}
            </Button>
          ))
        : null}
      <h3>{t('movesTitle')}</h3>
      {(moves.data ?? []).length === 0 ? (
        <p className="lt-hint">{t('movesNone')}</p>
      ) : (
        <ScrollTable label={t('movesTitle')} headers={[t('hMove'), t('hPartnerLeg'), t('hDepositLeg')]}>
          {(moves.data ?? []).map((m) => (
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

/** A transaction hash the way a person reads it: its first and last characters, the whole hash on hover. */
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
