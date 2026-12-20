import { useMemo, useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { KeyValue, useSteps } from './kit';
import { dec } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import { useResource } from '../../../../shared/resource';
import { useWallet } from '../../../protocol';
import { useSession } from '../../../session';
import { StepUpConfirm } from '../../../money';
import {
  abandonAgentAccount,
  canonical,
  createAgentAccount,
  createStepUp,
  readAgentTerms,
  submitAgentAction,
  type AgentAccount,
} from '../../../more';
import { useVenueApi, useWhenConnected, WalletBar } from '../../venue/VenueKit';
import { draftId, keys, walletTypedData, type PreparedAnswer, type VenueUp } from '../../venue-api';
import { failed, type Failure } from './guard';
import type { CopyDesk, FollowRequest, LeaderRow, RoomApi } from './api';
import { bpsText } from './desk';
import { CostBox, FollowFrame, LeaderStep, MarketsStep, followProblems, instantOf } from './FollowWizard';
import { roomCopy } from './copy';
import { InfoNote, RefusalNote } from './parts';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

type Typed = PreparedAnswer['prepared']['typedData'];

export function VenueFollowWizard({
  open,
  onOpenChange,
  api,
  desk,
  initialLeader,
  listed = null,
  venueName,
  builder,
  onFollowed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  api: RoomApi;
  desk: CopyDesk | null;
  initialLeader: string;
  listed?: LeaderRow | null;
  venueName: string;
  builder: VenueUp['builder'];
  onFollowed: () => void;
}) {
  const { timeZone } = usePreferences();
  const { t } = roomCopy.useCopy();
  const venue = useVenueApi();
  const wallet = useWallet();
  const { api: transport } = useSession();
  const owner = wallet.status === 'connected' && wallet.address ? wallet.address.toLowerCase() : null;
  const { step, show, back, next, restart } = useSteps();
  const [approvalDraft] = useState(() => draftId());
  const [leader, setLeader] = useState(initialLeader);
  const [region, setRegion] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [perOrder, setPerOrder] = useState('');
  const [aggregate, setAggregate] = useState('');
  const [fixed, setFixed] = useState('');
  const [expiry, setExpiry] = useState('');
  const [requestKey, setRequestKey] = useState(() => `copy-start:${Date.now().toString(36)}`);
  const [accountId, setAccountId] = useState(() => crypto.randomUUID());
  const [made, setMade] = useState<AgentAccount | null>(null);
  const [asking, setAsking] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [signing, setSigning] = useState(false);
  const connected = useWhenConnected(owner ?? '', setSigning);

  const markets = useResource((signal) => venue.markets(signal), 'copy-venue-markets');
  const terms = useResource((signal) => readAgentTerms(transport, signal), 'copy-agent-terms');
  const reach = terms.resource.status === 'ready' ? (terms.resource.data.agentPermission?.reach ?? null) : null;
  const spot = useMemo(
    () => (markets.resource.status === 'ready' ? markets.resource.data.value.filter((m) => m.kind === 'spot') : []),
    [markets.resource],
  );
  const quote = useMemo(() => {
    const assets = new Set(spot.filter((m) => picked.includes(m.symbol)).map((m) => m.quoteAsset));
    return assets.size === 1 ? [...assets][0]! : null;
  }, [spot, picked]);
  const balances = useResource(
    (signal) =>
      owner
        ? venue.balances(owner, signal)
        : Promise.resolve({ ok: false as const, reason: 'error' as const, message: '', code: 'wallet' }),
    `copy-venue-balances:${owner ?? ''}:${step}`,
  );
  const read = balances.resource.status === 'ready' ? balances.resource.data : null;
  const free = read && quote ? (dec(read.value.find((b) => b.asset === quote)?.free ?? '0') ?? 0n) : null;
  const freeText = read && quote ? displayAmount(read.value.find((b) => b.asset === quote)?.free ?? '0') : null;
  const asset = quote ?? '';

  const problems = {
    ...followProblems(t, { listed, leader, region, picked, perOrder, aggregate, expiry }, quote),
    fixed:
      (dec(fixed) ?? 0n) <= 0n
        ? t('Enter an amount above zero')
        : (dec(fixed) ?? 0n) > (dec(perOrder) ?? 0n)
          ? t('The most per order is {cap} {asset}', { cap: displayAmount(perOrder || '0'), asset })
          : '',
    wallet: owner ? '' : t('Connect your wallet first'),
    balance:
      free === null || !read
        ? ''
        : (dec(fixed) ?? 0n) > free || (dec(aggregate) ?? 0n) > free
          ? t('That is more than the {free} {asset} free that {venue} reports for your account, as of {time}', {
              free: freeText ?? '0',
              asset,
              venue: venueName,
              time: stamp(read.asOf, timeZone),
            })
          : '',
  };
  const valid = [
    !problems.leader && !problems.region,
    !problems.markets && !problems.mixedQuote,
    !problems.perOrder && !problems.aggregate && !problems.fixed && !problems.wallet && !problems.balance && !problems.expiry,
  ];

  const reset = () => {
    restart();
    setFailure(null);
    setAsking(false);
  };

  function newRequest() {
    setRequestKey(`copy-start:${Date.now().toString(36)}`);
    setAccountId(crypto.randomUUID());
    setMade(null);
    setAsking(false);
  }

  const request = (): FollowRequest | null => {
    const expiresAt = instantOf(expiry);
    if (!expiresAt) return null;
    return {
      ...(listed ? { leaderRef: listed.leaderRef } : { leaderId: leader.trim() }),
      region: region.trim().toUpperCase(),
      permittedMarkets: picked,
      maxNotionalPerOrder: perOrder,
      maxAggregateExposure: aggregate,
      fixedOrderSize: fixed,
      expiresAt,
      clientRequestId: requestKey,
    };
  };
  const ask = () => ({
    accountId,
    owner: owner ?? '',
    asset,
    cap: canonical(aggregate) ?? aggregate,
    fund: canonical(aggregate) ?? aggregate,
  });

  async function walletSigns(typed: Typed) {
    setSigning(true);
    return wallet.sign({ kind: 'typedData', typedData: walletTypedData(typed) }).finally(() => setSigning(false));
  }

  async function openAccount(start: AgentAccount): Promise<AgentAccount | null> {
    let view = start;
    for (let i = 0; view.next && i < 6 && owner; i += 1) {
      const next = view.next;
      const signed = await walletSigns(next.prepared.typedData as Typed);
      if (signed.status !== 'signed') {
        if (view.status === 'opening') {
          const ended = await abandonAgentAccount(transport, view.accountId);
          if (!ended.ok) return (setFailure(ended), null);
          newRequest();
        }
        setFailure(failed(signed.status === 'rejected' ? 'trade.copy_venue_wallet_rejected' : 'trade.copy_venue_wallet_failed'));
        return null;
      }
      const { accountId: id, owner: signedBy } = view;
      const signature = { digest: next.prepared.digest, signature: signed.signature, signedBy };
      const sent = await connected(() => submitAgentAction(transport, id, next.actionKey, signature));
      if (!sent.ok) return (setFailure(sent), null);
      view = sent.data;
    }
    if (view.next || view.status !== 'open' || !view.subAccount) return (setFailure(failed('trade.copy_venue_account_not_open')), null);
    return view;
  }

  async function approveBuilder(account: AgentAccount): Promise<boolean> {
    if (!builder || !owner || !account.subAccount) return true;
    const prepared = await connected(() =>
      venue.prepare({
        owner,
        subAccount: account.subAccount,
        intent: { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
        actionKey: `${keys.builderApproval(owner, builder.address, builder.feeBps, undefined, approvalDraft)}:${account.subAccount}`,
      }),
    );
    if (!prepared.ok) return (setFailure(prepared), false);
    if (prepared.data.lastOutcome?.definite && prepared.data.lastOutcome.accepted) return true;
    const signed = await walletSigns(prepared.data.prepared.typedData);
    if (signed.status !== 'signed') {
      setFailure(failed(signed.status === 'rejected' ? 'trade.copy_venue_wallet_rejected' : 'trade.copy_venue_wallet_failed'));
      return false;
    }
    const signature = { digest: prepared.data.prepared.digest, signature: signed.signature, signedBy: owner };
    const sent = await connected(() => venue.submit(prepared.data.actionKey, signature));
    if (!sent.ok) return (setFailure(sent), false);
    if (!sent.data.outcome.definite || !sent.data.outcome.accepted) return (setFailure(failed('trade.copy_venue_refused')), false);
    return true;
  }

  async function follow(account: AgentAccount) {
    const body = request();
    if (!body) return;
    if (!(await approveBuilder(account))) return;
    const followed = await api.venueFollow({ ...body, agentAccountId: account.accountId });
    if (!followed.ok) return setFailure(followed);
    const granted = await api.grantCopying(followed.data.followId);
    if (!granted.ok) return setFailure(granted);
    onFollowed();
    onOpenChange(false);
    reset();
  }

  const confirm = async () => {
    const body = request();
    if (!body || busy || !owner) return;
    setBusy(true);
    setFailure(null);
    try {
      if (made) return await follow(made);
      const checked = await api.checkVenueFollow(body);
      if (!checked.ok) return setFailure(checked);
      if (checked.data.follow) {
        const granted = await api.grantCopying(checked.data.followId);
        if (!granted.ok) return setFailure(granted);
        onFollowed();
        onOpenChange(false);
        return reset();
      }
      setAsking(true);
    } finally {
      setBusy(false);
    }
  };

  const approved = async (stepUpApprovalId: string) => {
    if (busy) return;
    setAsking(false);
    setBusy(true);
    try {
      const created = await connected(() => createAgentAccount(transport, ask(), stepUpApprovalId));
      if (!created.ok) {
        setFailure(created);
        if (created.reason === 'aborted') await abandonAgentAccount(transport, accountId);
        if (created.reason !== 'uncertain') newRequest();
        return;
      }
      const open = await openAccount(created.data);
      if (!open) return;
      setMade(open);
      await follow(open);
    } finally {
      setBusy(false);
    }
  };

  const share = bpsText(desk?.leaderShareBps ?? null);
  return open && !signing ? (
    <FollowFrame
      step={step}
      desk={desk}
      busy={busy}
      onClose={() => {
        onOpenChange(false);
        reset();
      }}
      onBack={back}
      onNext={() => next(valid)}
      finish={
        <Button tone="primary" onClick={() => void confirm()} busy={busy} disabled={!owner || asking}>
          {t('Start copying')}
        </Button>
      }
    >
      {step === 1 ? (
        <LeaderStep
          listed={listed}
          leader={leader}
          onLeader={setLeader}
          region={region}
          onRegion={setRegion}
          problems={{ leader: show(problems.leader), region: show(problems.region) }}
        />
      ) : null}

      {step === 2 ? (
        <MarketsStep
          symbols={spot.map((m) => m.symbol)}
          picked={picked}
          onPicked={setPicked}
          error={show(problems.markets || problems.mixedQuote)}
          refused={
            markets.resource.status === 'failed' ? <RefusalNote failure={markets.resource.failure} retry={markets.reload} /> : undefined
          }
        />
      ) : null}

      {step === 3 ? (
        <div className="lt-stack">
          <WalletBar />
          {show(problems.wallet) ? (
            <p className="cb-error" role="alert">
              {problems.wallet}
            </p>
          ) : null}
          <KeyValue
            items={[
              {
                label: t('Free {asset} on your venue account', { asset }),
                value: read && freeText !== null ? `${freeText} ${asset}` : t('Balance unread'),
                hint: read ? t('As the venue reports it, as of {time}', { time: stamp(read.asOf, timeZone) }) : undefined,
              },
            ]}
          />
          <DecimalInput
            label={t('Most per order ({asset})', { asset })}
            error={show(problems.perOrder)}
            required
            value={perOrder}
            onValueChange={setPerOrder}
            precision={8}
            unit={asset}
          />
          <DecimalInput
            label={t('Most in total ({asset})', { asset })}
            hint={t('All copied orders together can never go past this. It is a limit: nothing is set aside or moved.')}
            error={show(problems.aggregate)}
            required
            value={aggregate}
            onValueChange={setAggregate}
            precision={8}
            unit={asset}
          />
          <DecimalInput
            label={t('Fixed amount per copied order ({asset})', { asset })}
            hint={t('Each copied order uses this much, never more than the most per order.')}
            error={show(problems.fixed)}
            required
            value={fixed}
            onValueChange={setFixed}
            precision={8}
            unit={asset}
          />
          {show(problems.balance) ? (
            <p className="cb-error" role="alert">
              {problems.balance}
            </p>
          ) : null}
          <Field
            label={t('Permission ends')}
            hint={t('After this time no new trades are copied.')}
            error={show(problems.expiry)}
            required
            type="datetime-local"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
          <InfoNote>{t('The leader can never raise these limits.')}</InfoNote>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="lt-stack">
          {failure ? <RefusalNote failure={failure} /> : null}
          <KeyValue
            items={[
              listed ? { label: t('Leader'), value: listed.displayName } : { label: t('Leader'), value: leader.trim(), mono: true },
              { label: t('Country'), value: region.trim().toUpperCase() },
              { label: t('Markets'), value: picked.join(', ') },
              { label: t('Your venue account'), value: owner ?? t('Not connected'), mono: true },
              { label: t('Most per order'), value: `${displayAmount(perOrder)} ${asset}` },
              { label: t('Most in total'), value: `${displayAmount(aggregate)} ${asset}` },
              { label: t('Fixed amount per copied order'), value: `${displayAmount(fixed)} ${asset}` },
              { label: t('Permission ends'), value: stamp(expiry, timeZone) },
            ]}
          />
          <CostBox
            fee={t('The venue’s own fee and our builder fee, as the venue reports them')}
            share={share ? t('{share} of our fee, paid by the platform from that fee', { share }) : t('Not approved')}
          />
          <section aria-label={t('Copy permission')} className="cb-cost">
            <h3>{t('Copy permission')}</h3>
            <InfoNote>
              {t(
                'Your wallet is asked to open an agent account for this follow on your own venue account, sign its agent permission and move the most in total into it. The permission can place and cancel orders there and can never withdraw. Nothing is moved or held by INTAFACED.',
              )}
            </InfoNote>
            {reach === 'owner_accounts' ? (
              <InfoNote tone="warn">
                {t(
                  'On {venue}, this permission also reaches your other accounts there. Your limits here are then the only limit on its orders.',
                  {
                    venue: venueName,
                  },
                )}
              </InfoNote>
            ) : null}
          </section>
          {asking ? (
            <StepUpConfirm
              request={() => createStepUp(ask())}
              words={{
                why: t('Confirm it’s you to open the agent account for this follow and move {amount} {asset} into it.', {
                  amount: displayAmount(aggregate),
                  asset,
                }),
                code: t('Authenticator code'),
                codeHint: t('The 6-digit code from your authenticator app'),
                codeShort: t('Enter the 6-digit code'),
                noFactor: t(
                  'Opening an agent account needs a second factor and you have none. A passkey is your fingerprint, face, screen lock or security key. Add one here, or use an authenticator app, and this goes on.',
                ),
              }}
              disabled={busy}
              onApproved={(id) => void approved(id)}
            />
          ) : null}
          <InfoNote>
            {t(
              'Each new trade the leader makes is then placed on your venue account, within these limits, until you turn copying off or the permission ends.',
            )}
          </InfoNote>
        </div>
      ) : null}
    </FollowFrame>
  ) : null;
}
