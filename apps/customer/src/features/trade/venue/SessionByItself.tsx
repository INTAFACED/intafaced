import { useState, useSyncExternalStore } from 'react';
import { parseAmount } from '../../../shared/money';
import { useTimeout, useWhenSet } from '../../../shared/outside';
import { signsByItself, useWallet } from '../../protocol';
import { sessionLine, type SessionStartResult } from './session-signer';
import { approvalState } from '../screen/futures/venue-routes-logic';
import { draftId, keys, type VenueUp } from '../venue-api';
import { useVenueAccount, useVenueActions } from './VenueKit';
import { useSessionStart, type DeskSession } from './VenueSession';

/** Counts how often the person came back to this page. */
let turn = 0;
let triedIn = -1;
let feeAskedIn = '';
/** A slow answer must not leave the person with a button to press, and one that never comes must not be asked for ever. */
const TRIES = 3;
const PAUSE_MS = 5_000;
const nothingSent = ({ kind }: SessionStartResult) => kind === 'refused' || kind === 'unconnected' || kind === 'wallet_failed';
function watchReturns(onChange: () => void) {
  const back = () => {
    turn += 1;
    onChange();
  };
  window.addEventListener('focus', back);
  return () => window.removeEventListener('focus', back);
}
const useTurn = () =>
  useSyncExternalStore(
    watchReturns,
    () => turn,
    () => 0,
  );

/**
 * Starts the trading key without a press for a wallet that asks no passkey. One approval for each time the person comes to this page: a
 * key started here ends the one on their other device, and two open desks must not take it from each other for ever.
 */
export function SessionByItself({ session, owner, status }: { session: DeskSession; owner: string; status: VenueUp }) {
  const wallet = useWallet();
  // Counted here, not in the starter: the key may turn out to be gone only after the person came back.
  const now = useTurn();
  const signs = wallet.status === 'connected' && wallet.address?.toLowerCase() === owner.toLowerCase() && wallet.guard?.ok === true;
  if (!signs || !signsByItself(wallet.connected) || !session.on || !session.read || session.approval) return null;
  const { line, offer } = sessionLine(session.current, session.held);
  if (line === 'live') return <FeeByItself owner={owner} builder={status.builder} now={now} />;
  // One the person ended stays ended until they press Start.
  return offer === 'start' && line !== 'pending' && line !== 'ended' ? <Starter session={session} owner={owner} now={now} /> : null;
}

function Starter({ session, owner, now }: { session: DeskSession; owner: string; now: number }) {
  const [failed, setFailed] = useState(0);
  const { start, busy } = useSessionStart(session, owner, (result) => nothingSent(result) && setFailed((times) => times + 1));
  const { balances } = useVenueAccount(owner);
  // The exchange takes no key for an account that never held anything.
  const funded = (balances.data?.value ?? []).some((held) => parseAmount(held.total) !== 0n);
  useWhenSet(funded && busy === null ? now : null, (at) => {
    if (triedIn === at) return;
    triedIn = at;
    setFailed(0);
    void start();
  });
  useTimeout(() => void start(), busy === null && failed > 0 && failed < TRIES ? PAUSE_MS : null, failed);
  return null;
}

/** Approves our fee once the key stands, so the first order's review has nothing left to approve. If it fails, the review asks as before. */
function FeeByItself({ owner, builder, now }: { owner: string; builder: VenueUp['builder']; now: number }) {
  const { approval, reload } = useVenueAccount(owner);
  const { run } = useVenueActions(owner);
  const [draft] = useState(() => draftId());
  const missing = builder && approvalState(true, builder.feeBps, { approved: approval.data?.value ?? null, failed: false }) === 'needed';
  useWhenSet(missing ? builder : null, async ({ address, feeBps }) => {
    const visit = `${owner}:${now}`;
    if (feeAskedIn === visit) return;
    feeAskedIn = visit;
    await run(
      { kind: 'approve_builder_fee', builder: address, maxFeeBps: feeBps },
      { actionKey: keys.builderApproval(owner, address, feeBps, undefined, draft), resendLostWithSameSignature: true },
    );
    reload();
  });
  return null;
}
