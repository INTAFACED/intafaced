import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useMounted } from '../../shared/outside';
import { shortAddress, useWallet } from '../protocol';
import { useSession } from '../session';
import {
  abandonAgentAccount,
  hashedActionOf,
  submitAgentAction,
  venueTotal,
  walletTypedData,
  type AgentAccount,
  type AgentNext,
} from './agent-connect-api';
import { agentConnectCopy as copy } from './agent-connect-copy';
import { Said } from './AgentAccountControls';
import { STEP_KEY, isUnlinked, refusalText, refusedNote, type Note, type Words } from './agent-connect-shared';

const stepWords = (t: Words, step: AgentNext['step']) => (STEP_KEY[step] ? t(STEP_KEY[step]!) : step);

const heldNote = (t: Words, held: NonNullable<AgentAccount['held']>): Note => ({
  text: t('openingHeld', { message: refusalText(t, held) }),
  failed: true,
  unlinked: isUnlinked(held.code),
});

/** Signs what is left of an account's opening, one signature after another, and says how it ended. Null: the page is gone. */
export function useOpening(setBusy: (what: string) => void): (view: AgentAccount) => Promise<Note | null> {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const wallet = useWallet();
  const alive = useMounted(true);

  return async (from) => {
    let view = from;
    for (let i = 0; view.next && i < 6; i += 1) {
      const next = view.next;
      if (!alive.current) return null;
      setBusy(t('signing', { step: stepWords(t, next.step) }));
      const typedData = walletTypedData(next.prepared.typedData);
      if (!typedData) return { text: t('payloadUnreadable'), failed: true };
      const signed = await wallet.sign({ kind: 'typedData', typedData, hashed: hashedActionOf(view, next) });
      if (signed.status !== 'signed') {
        if (signed.status === 'rejected' && view.status === 'opening') {
          const ended = await abandonAgentAccount(api, view.accountId);
          if (!ended.ok) return { text: t('rejectedNotEnded', { message: refusalText(t, ended) }), failed: true };
          const kept = ended.data.subAccount !== null;
          return { text: kept ? t('rejectedSubAccountKept', { name: ended.data.name }) : t('rejected'), failed: true };
        }
        return { text: t('walletFailed', { reason: signed.status === 'failed' ? signed.message : signed.status }), failed: true };
      }
      const sent = await submitAgentAction(api, view.accountId, next.actionKey, {
        digest: next.prepared.digest,
        signature: signed.signature,
        signedBy: view.owner,
      });
      if (!sent.ok) return refusedNote(t, sent);
      view = sent.data;
    }
    if (view.held) return heldNote(t, view.held);
    if (view.status === 'abandoned' && view.refusal) return { text: t('openingRefused', { message: view.refusal.detail }), failed: true };
    if (view.next || view.status !== 'open') return { text: t('notFinished'), failed: true };
    return { text: t('created', { balance: venueTotal(view) ?? '0', cap: view.cap, asset: view.asset }), failed: false };
  };
}

/** An account that was made but isn't open: it says what it waits for, and can go on or be given up. */
export function OpeningAccount({ account, say, reload }: { account: AgentAccount; say: (note: Note | null) => void; reload: () => void }) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const wallet = useWallet();
  const [busy, setBusy] = useState<string | null>(null);
  const open = useOpening(setBusy);
  const titleId = `agent-connect-opening-${account.accountId}`;
  const { next, held, owner, name } = account;

  async function run(work: () => Promise<Note | null>) {
    if (busy) return;
    setBusy(t('connecting'));
    say(null);
    try {
      say(await work());
    } finally {
      setBusy(null);
      reload();
    }
  }

  const goOn = () =>
    void run(async () => {
      if (wallet.status !== 'connected' || !wallet.address) return { text: t('walletNeeded'), failed: true };
      if (wallet.address.toLowerCase() !== owner.toLowerCase())
        return { text: t('otherWallet', { owner: shortAddress(owner) }), failed: true };
      return open(account);
    });

  const leave = () =>
    void run(async () => {
      const left = await abandonAgentAccount(api, account.accountId);
      if (!left.ok) return refusedNote(t, left);
      return { text: t(left.data.subAccount === null ? 'openingLeft' : 'openingLeftKept', { name }), failed: false };
    });

  return (
    <section className="lt-stack" data-testid="agent-connect__opening" data-account={account.accountId} aria-labelledby={titleId}>
      <h3 id={titleId}>
        {t('openingTitle')} <bdi lang="und">{name}</bdi>
      </h3>
      {held ? (
        <Said note={heldNote(t, held)} />
      ) : next ? (
        <p className="lt-muted">{t('openingWaits', { step: stepWords(t, next.step) })}</p>
      ) : null}
      <div className="lt-actions">
        {next ? (
          <Button tone="primary" disabled={busy !== null} onClick={goOn}>
            {t('openingGoOn')}
          </Button>
        ) : (
          <Button tone="primary" disabled={busy !== null} onClick={reload}>
            {t('openingCheck')}
          </Button>
        )}
        <Button tone="secondary" disabled={busy !== null} onClick={leave}>
          {t('openingLeave')}
        </Button>
      </div>
      {busy && (
        <p className="lt-muted" role="status">
          {busy}
        </p>
      )}
    </section>
  );
}
