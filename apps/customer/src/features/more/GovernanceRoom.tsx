import { useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from 'react';
import { z } from 'zod';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import {
  TOKEN_CREATE_PROPOSAL,
  TOKEN_DELEGATE,
  TOKEN_DELEGATION,
  TOKEN_EDIT_PROPOSAL,
  TOKEN_FOLLOW_SPACE,
  TOKEN_GOVERNANCE_CANCEL,
  TOKEN_GOVERNANCE_HOME,
  TOKEN_LIST_PROPOSALS,
  TOKEN_TREASURY,
} from '@intafaced/contracts/token-procedures';
import { useApi, useSession } from '../session';
import { useResource } from '../../shared/resource';
import { decimalSchema, parseAmount } from '../../shared/money';
import type { ApiResult } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { Button, Field, Select, Text } from '@intafaced/ui/lit';
import { TextAreaField } from '@intafaced/ui/lit/templates';
import { Details, Limit } from './catalogue-parts';
import { EmptyNote, KitRead, ScrollTable, Section } from './volt-parts';
import { governanceRoomCopy } from './governance-room-copy';
import { paperRefusal } from './action-state';
import { usePaperMode } from './paper-context';
import { TOKEN_VOTING_TYPES, type TokenVotingType } from '@intafaced/contracts/token-governance';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

/**
 * The room's one way to send a write: in the simulated view (`?simulated=true`) it answers the paper refusal and sends
 * nothing, as `useAction` does for the other More rooms.
 */
function useWrite() {
  const paper = usePaperMode();
  return <R,>(send: () => Promise<R>): Promise<R | Refusal> => (paper ? Promise.resolve(paperRefusal()) : send());
}
type T = ReturnType<typeof governanceRoomCopy.forLocale>['t'];

const KINDS = ['listing', 'fee_param', 'curriculum', 'grant'] as const;
const STATUSES = ['draft', 'open', 'passed', 'rejected', 'executed', 'cancelled', 'closed_ranked'] as const;
/** The first page of the newest proposals, and the most a reader may widen it to. The service refuses a blank page size. */
const PAGE = 50;
const PAGE_CAP = 200;

const iso = z.string().datetime({ offset: true });
type Proposal = ProcedureOutput<typeof TOKEN_LIST_PROPOSALS>[number];
type Home = ProcedureOutput<typeof TOKEN_GOVERNANCE_HOME>;
/** This room's own check over a proposal: every instant it shows is a real ISO timestamp. */
const instantsRead = (p: Proposal) =>
  [p.opensAt, p.closesAt, p.createdAt, ...(p.cancel ? [p.cancel.at] : [])].every((at) => iso.safeParse(at).success);
/** The stake a proposal needs is an exact decimal, as this room displays it. */
const homeReads = (h: Home) => h.proposal.minStake === null || decimalSchema.safeParse(h.proposal.minStake).success;
/** A UTC minute for a service timestamp; the `datetime` attribute keeps the exact value. */
function When({ at }: { at: string }) {
  return <time dateTime={at}>{`${new Date(at).toISOString().slice(0, 16).replace('T', ' ')} UTC`}</time>;
}
/** A `datetime-local` value as the instant it names in this browser, or undefined when blank. */
const instant = (local: string) => (local ? new Date(local).toISOString() : undefined);
/** An ISO instant as a `datetime-local` value in this browser. */
function localValue(at: string) {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Plain words for a refused proposal or delegation. The service's typed code picks the sentence; prose is a fallback. */
function refusalWords(failure: Refusal, t: T, editing = false): string {
  if (failure.reason === 'uncertain') return t('uncertain');
  switch (failure.code) {
    case 'token.proposal_not_allowed':
      // On an edit the same code means the account is not the proposal's author.
      return editing ? t('refusedNotAuthor') : t('refusedBelowRule');
    case 'token.proposer_rule_unset':
      return t('refusedRuleUnset');
    case 'token.proposal_limit_unset':
      return t('refusedLimitUnset');
    case 'token.proposal_limit_reached':
      return t('refusedLimitReached');
    case 'token.proposal_not_editable':
      return t('refusedNotEditable');
    case 'token.delegation_unavailable':
      return t('refusedDelegation');
    case 'token.delegation_delegatee_unset':
      return t('refusedDelegateeUnset');
    case 'token.delegation_delegatee_invalid':
      return t('refusedDelegateeInvalid');
    case 'token.ballot_invalid':
      return t('refusedBallot');
    case 'token.voting_type_unsupported':
      return t('refusedVotingType');
    case 'token.proposal_window_unset':
      return t('refusedWindowUnset');
    case 'token.permission_denied':
      return t('refusedPermission');
    case 'token.cancel_reason_invalid':
      return t('refusedCancelReason');
    case 'token.proposal_not_cancellable':
      return t('refusedNotCancellable');
    default:
      return t('refusedOther', { message: failure.message });
  }
}

/** What the proposer rule says about this account, before anything is submitted. */
function accessNote(access: Home['proposal'], t: T): string {
  switch (access.code) {
    case null:
      return t('canPropose');
    case 'token.proposal_not_allowed':
      return access.minStake ? t('belowRule', { minStake: access.minStake }) : t('notListed');
    case 'token.proposer_rule_unset':
      return t('ruleUnset');
    case 'token.proposal_limit_unset':
      return t('limitUnset');
    case 'token.proposal_limit_reached':
      return t('limitReached');
  }
}

/** This room's words in the reader's language. */
function useWords(): T {
  const { language } = usePreferences();
  return governanceRoomCopy.forLocale(language).t;
}

/**
 * Token governance (MC-token-01, MC-token-04), drawn inside the Token room's Governance tab: the IFC space with follow,
 * the proposal list with status, kind and text search, the proposer rule before submit, drafts with a future opening
 * time and their edit, delegation with its Protocol blocker, and the treasury figures exactly as svc-token reports them.
 * Nothing here moves value. Reading and voting on one proposal stays with the tab's selected-proposal pane.
 */
export function GovernanceSpace() {
  const t = useWords();
  const api = useApi();
  const { userId } = useSession();
  const home = useResource((signal) => api.call(TOKEN_GOVERNANCE_HOME, undefined, { signal, accept: homeReads }), `gov-home:${userId}`);
  return (
    <Section title={t('space')} aria-label={t('space')} className="lt-stack">
      <KitRead resource={home.resource} retry={home.reload}>
        {(h) => <SpaceCard home={h} t={t} onChanged={home.reload} />}
      </KitRead>
    </Section>
  );
}

/** The proposal list. `onInspect` opens a row in the tab's selected-proposal pane, under `inspectLabel`'s name. */
export function GovernanceProposals({
  selectedId,
  onInspect,
  inspectLabel,
}: {
  selectedId: string | null;
  onInspect: (id: string) => void;
  inspectLabel: (id: string) => string;
}) {
  const t = useWords();
  const api = useApi();
  const { userId } = useSession();
  const [status, setStatus] = useState('all');
  const [kind, setKind] = useState('all');
  const [q, setQ] = useState('');
  const [composing, setComposing] = useState(false);
  const [editing, setEditing] = useState<Proposal | null>(null);
  const [cancelling, setCancelling] = useState<Proposal | null>(null);
  const [limit, setLimit] = useState(PAGE);
  // The create request's retry handle lives here, not in the form, so closing and reopening the form after no answer
  // still resends under the same handle. Changed content is a new request with a new handle.
  const attempt = useRef<{ request: string; handle: string } | null>(null);
  const home = useResource((signal) => api.call(TOKEN_GOVERNANCE_HOME, undefined, { signal, accept: homeReads }), `gov-home:${userId}`);
  const listStatus = STATUSES.find((s) => s === status);
  const listKind = KINDS.find((k) => k === kind);
  const list = useResource(
    (signal) =>
      api.call(
        TOKEN_LIST_PROPOSALS,
        {
          limit,
          ...(listStatus ? { status: listStatus } : {}),
          ...(listKind ? { kind: listKind } : {}),
          ...(q.trim() ? { q: q.trim() } : {}),
        },
        { signal, accept: (rows) => rows.length <= limit && rows.every(instantsRead) },
      ),
    `gov-list:${userId}:${status}:${kind}:${q.trim()}:${limit}`,
  );
  const filtered = status !== 'all' || kind !== 'all' || q.trim() !== '';
  return (
    <Section className="lt-stack">
      <div className="lt-toolbar">
        <Text as="h2" variant="heading">
          {t('proposals')}
        </Text>
        <Button tone="secondary" onClick={() => setComposing((open) => !open)} aria-expanded={composing}>
          {t('newProposal')}
        </Button>
      </div>
      {composing && (
        <ProposalForm
          t={t}
          access={home.resource.status === 'ready' ? home.resource.data.proposal : null}
          attempt={attempt}
          onDone={() => {
            list.reload();
            home.reload();
          }}
          onClose={() => setComposing(false)}
        />
      )}
      {editing && (
        <ProposalForm key={editing.id} t={t} editing={editing} access={null} onDone={list.reload} onClose={() => setEditing(null)} />
      )}
      {cancelling && (
        <CancelForm key={cancelling.id} t={t} proposal={cancelling} onDone={list.reload} onClose={() => setCancelling(null)} />
      )}
      <div className="lt-toolbar">
        <Select
          label={t('status')}
          value={status}
          onChange={setStatus}
          options={[{ value: 'all', label: t('all') }, ...STATUSES.map((s) => ({ value: s, label: t(s) }))]}
        />
        <Select
          label={t('kind')}
          value={kind}
          onChange={setKind}
          options={[{ value: 'all', label: t('all') }, ...KINDS.map((k) => ({ value: k, label: t(k) }))]}
        />
        <Field label={t('search')} type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} />
      </div>
      <KitRead resource={list.resource} retry={list.reload}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyNote title={filtered ? t('emptyFiltered') : t('emptyAll')} />
          ) : (
            <>
              <p data-testid="proposals-count">{t('count', { count: String(rows.length), limit: String(limit) })}</p>
              <ScrollTable
                label={t('proposals')}
                headers={[t('hTitle'), t('hKind'), t('hStatus'), t('hVoting'), t('hVotes'), t('hActions')]}
              >
                {rows.map((row) => (
                  <tr key={row.id} data-proposal-id={row.id}>
                    <td>{row.title ?? t('untitled')}</td>
                    <td>{t(row.kind)}</td>
                    <td>
                      {t(row.status)}
                      {row.cancel ? (
                        <>
                          <br />
                          <Text as="small" variant="label" data-testid="proposal-cancel-reason">
                            {t('cancelled_reason', { reason: row.cancel.reason })}
                          </Text>
                        </>
                      ) : null}
                    </td>
                    <td data-testid="proposal-voting-dates">
                      <When at={row.opensAt} /> – <When at={row.closesAt} />
                    </td>
                    <td data-testid="proposal-votes">
                      {t('votes', {
                        votes: String(row.counts.votes),
                        for: String(row.counts.for),
                        against: String(row.counts.against),
                        abstain: String(row.counts.abstain),
                      })}
                    </td>
                    <td>
                      <div className="lt-actions">
                        <Button
                          tone="quiet"
                          aria-label={inspectLabel(row.id)}
                          aria-pressed={selectedId === row.id}
                          aria-controls="token-selected-proposal"
                          onClick={() => onInspect(row.id)}
                        >
                          {t('inspect')}
                        </Button>
                        {row.status === 'draft' && row.authorId === userId ? (
                          <Button tone="quiet" onClick={() => setEditing(row)}>
                            {t('edit')}
                          </Button>
                        ) : null}
                        {row.status === 'draft' || row.status === 'open' ? (
                          <Button
                            tone="quiet"
                            aria-label={t('cancelFor', { title: row.title ?? t('untitled') })}
                            onClick={() => setCancelling(row)}
                          >
                            {t('cancel')}
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </ScrollTable>
              <Limit count={rows.length} limit={limit} cap={PAGE_CAP} onChange={setLimit} />
            </>
          )
        }
      </KitRead>
    </Section>
  );
}

function SpaceCard({ home, t, onChanged }: { home: Home; t: T; onChanged: () => void }) {
  const api = useApi();
  const write = useWrite();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  // A follow press always asks to follow: pressing it again (or from a page that was out of date) changes nothing.
  async function follow() {
    setBusy(true);
    setFailure(null);
    const result = await write(() => api.call(TOKEN_FOLLOW_SPACE, { following: true }));
    setBusy(false);
    if (!result.ok) setFailure(result);
    onChanged();
  }
  return (
    <>
      <Details items={[[t('space'), t('spaceName')]]} />
      <p>{t('spaceBody')}</p>
      <Button tone={home.following ? 'secondary' : 'primary'} aria-pressed={home.following} disabled={busy} onClick={() => void follow()}>
        {home.following ? t('following') : t('follow')}
      </Button>
      <p>
        <Text as="small" variant="label">
          {t('followHint')}
        </Text>
      </p>
      {failure && <p role="alert">{refusalWords(failure, t)}</p>}
    </>
  );
}

function ProposalForm({
  t,
  access,
  attempt,
  editing,
  onDone,
  onClose,
}: {
  t: T;
  access: Home['proposal'] | null;
  attempt?: MutableRefObject<{ request: string; handle: string } | null>;
  editing?: Proposal;
  onDone: () => void;
  onClose: () => void;
}) {
  const api = useApi();
  const write = useWrite();
  const [kind, setKind] = useState<(typeof KINDS)[number] | ''>(editing?.kind ?? '');
  const [votingType, setVotingType] = useState<TokenVotingType>('basic');
  const [choices, setChoices] = useState('');
  const [title, setTitle] = useState(editing?.title ?? '');
  const [body, setBody] = useState(editing?.bodyMd ?? '');
  const [discussion, setDiscussion] = useState('');
  const [opens, setOpens] = useState(editing ? localValue(editing.opensAt) : '');
  const [closes, setCloses] = useState(editing ? localValue(editing.closesAt) : '');
  const { userId } = useSession();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: true } | { ok: false; failure: Refusal } | null>(null);
  const name = editing ? t('editProposal') : t('newProposal');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setOutcome(null);
    if (editing) {
      // Only a window field the author changed is sent: the fields show the minute, the stored window may hold seconds.
      const window = {
        opensAt: opens !== localValue(editing.opensAt) ? instant(opens) : undefined,
        closesAt: closes !== localValue(editing.closesAt) ? instant(closes) : undefined,
      };
      const result = await write(() =>
        api.call(TOKEN_EDIT_PROPOSAL, { proposalId: editing.id, title, bodyMd: body, ...window }, { accept: instantsRead }),
      );
      setBusy(false);
      setOutcome(result.ok ? { ok: true } : { ok: false, failure: result });
      if (result.ok || result.reason === 'uncertain') onDone();
      return;
    }
    const window = { opensAt: instant(opens), closesAt: instant(closes) };
    // One retry handle per request: a resend after no answer returns the stored proposal instead of a second one.
    const choiceList = votingType === 'basic' ? undefined : choices.split('\n').filter((line) => line.trim() !== '');
    const request = JSON.stringify([
      kind,
      votingType,
      choiceList ?? null,
      title,
      body,
      discussion,
      window.opensAt ?? null,
      window.closesAt ?? null,
    ]);
    if (attempt && attempt.current?.request !== request) attempt.current = { request, handle: `proposal-form:${userId}:${Date.now()}` };
    const handle = attempt?.current?.handle ?? `proposal-form:${userId}:${Date.now()}`;
    // The kind select is required, so the browser sends no form without one.
    if (kind === '') {
      setBusy(false);
      return;
    }
    const result = await write(() =>
      api.call(
        TOKEN_CREATE_PROPOSAL,
        {
          kind,
          body: {},
          handle,
          title,
          bodyMd: body,
          ...(votingType !== 'basic' ? { votingType, choices: choiceList } : {}),
          ...(discussion ? { discussionLink: discussion } : {}),
          ...window,
        },
        { accept: instantsRead },
      ),
    );
    setBusy(false);
    setOutcome(result.ok ? { ok: true } : { ok: false, failure: result });
    if (result.ok && attempt?.current?.handle === handle) attempt.current = null;
    if (result.ok || result.reason === 'uncertain') onDone();
  }
  return (
    <form aria-label={name} onSubmit={(e) => void submit(e)} className="lt-stack">
      <Text as="h3" variant="label">
        {name}
      </Text>
      {access && <p role="note">{accessNote(access, t)}</p>}
      {!editing && (
        <Select
          label={t('kind')}
          value={kind}
          onChange={(value) => setKind(KINDS.find((k) => k === value) ?? '')}
          required
          options={[{ value: '', label: t('chooseKind') }, ...KINDS.map((k) => ({ value: k, label: t(k) }))]}
        />
      )}
      {!editing && (
        <Select
          label={t('votingType')}
          value={votingType}
          onChange={(value) => setVotingType(TOKEN_VOTING_TYPES.find((v) => v === value) ?? 'basic')}
          options={TOKEN_VOTING_TYPES.map((type) => ({ value: type, label: t(type) }))}
        />
      )}
      {!editing && votingType !== 'basic' && (
        <>
          <TextAreaField label={t('choices')} value={choices} onChange={setChoices} />
          <p className="lt-muted">{t('choicesHint')}</p>
        </>
      )}
      <Field label={t('title')} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />
      <TextAreaField label={t('body')} value={body} onChange={setBody} />
      {!editing && <Field label={t('discussion')} type="url" value={discussion} onChange={(e) => setDiscussion(e.target.value)} />}
      <div className="lt-toolbar">
        <Field label={t('opens')} type="datetime-local" value={opens} onChange={(e) => setOpens(e.target.value)} hint={t('windowHint')} />
        <Field label={t('closes')} type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
      </div>
      <div className="lt-actions">
        <Button tone="primary" type="submit" disabled={busy}>
          {editing ? t('save') : t('submit')}
        </Button>
        <Button tone="quiet" onClick={onClose}>
          {t('close')}
        </Button>
      </div>
      {outcome?.ok && <p role="status">{editing ? t('saved') : t('created')}</p>}
      {outcome && !outcome.ok && <p role="alert">{refusalWords(outcome.failure, t, Boolean(editing))}</p>}
    </form>
  );
}

/**
 * Cancel one draft or open proposal with a reason (MC-token-02). Every signed-in member sees it; svc-token decides who may
 * (a governance moderator, admin or controller) and refuses anyone else with a typed code. Its votes stay.
 */
function CancelForm({ t, proposal, onDone, onClose }: { t: T; proposal: Proposal; onDone: () => void; onClose: () => void }) {
  const api = useApi();
  const write = useWrite();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{ ok: true } | { ok: false; failure: Refusal } | null>(null);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setOutcome(null);
    const result = await write(() => api.call(TOKEN_GOVERNANCE_CANCEL, { proposalId: proposal.id, reason }, { accept: instantsRead }));
    setBusy(false);
    setOutcome(result.ok ? { ok: true } : { ok: false, failure: result });
    if (result.ok || result.reason === 'uncertain') onDone();
  }
  const name = t('cancelFor', { title: proposal.title ?? t('untitled') });
  return (
    <form aria-label={name} onSubmit={(e) => void submit(e)} className="lt-stack">
      <Text as="h3" variant="label">
        {name}
      </Text>
      <p role="note">{t('cancelNote')}</p>
      <TextAreaField label={t('cancelReason')} value={reason} onChange={setReason} />
      <p className="lt-muted">{t('cancelReasonHint')}</p>
      <div className="lt-actions">
        <Button type="submit" tone="down" disabled={busy}>
          {t('cancelSubmit')}
        </Button>
        <Button tone="quiet" onClick={onClose}>
          {t('close')}
        </Button>
      </div>
      {outcome?.ok && <p role="status">{t('cancelDone')}</p>}
      {outcome && !outcome.ok && <p role="alert">{refusalWords(outcome.failure, t)}</p>}
    </form>
  );
}

export function GovernanceDelegation() {
  const t = useWords();
  const api = useApi();
  const write = useWrite();
  const { userId } = useSession();
  const read = useResource((signal) => api.call(TOKEN_DELEGATION, undefined, { signal }), `gov-delegation:${userId}`);
  const [delegatee, setDelegatee] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  async function delegate() {
    setBusy(true);
    setFailure(null);
    const result = await write(() => api.call(TOKEN_DELEGATE, { delegateeUserId: delegatee.trim() || null }));
    setBusy(false);
    if (!result.ok) setFailure(result);
    read.reload();
  }
  return (
    <Section title={t('delegation')} aria-label={t('delegation')} className="lt-stack">
      <KitRead resource={read.resource} retry={read.reload}>
        {() => (
          <p data-testid="delegation-state">
            {t('delegationNone')} {t('delegationBlocked')}
          </p>
        )}
      </KitRead>
      <div className="lt-toolbar">
        <Field label={t('delegatee')} value={delegatee} onChange={(e) => setDelegatee(e.target.value)} maxLength={128} />
        <Button tone="secondary" disabled={busy} onClick={() => void delegate()}>
          {t('delegate')}
        </Button>
      </div>
      {failure && <p role="alert">{refusalWords(failure, t)}</p>}
    </Section>
  );
}

export function GovernanceTreasury() {
  const t = useWords();
  const api = useApi();
  const { userId } = useSession();
  const read = useResource((signal) => api.call(TOKEN_TREASURY, undefined, { signal }), `gov-treasury:${userId}`);
  const figure = (value: string | null): ReactNode => value ?? t('notReported');
  return (
    <Section title={t('treasury')} aria-label={t('treasury')} className="lt-stack">
      <p>{t('treasuryBody')}</p>
      <KitRead resource={read.resource} retry={read.reload}>
        {(view) => (
          <dl className="lt-kv">
            {(
              [
                ['treasury-minted', t('minted'), figure(view.minted)],
                // A burn total of zero means no burn is recorded: it is never shown as a measured 0.
                ['treasury-burns', t('burned'), parseAmount(view.burned) === 0n ? t('noneRecorded') : view.burned],
                ['treasury-bought', t('bought'), figure(view.bought)],
                ['treasury-to-rewards', t('toRewards'), figure(view.toRewards)],
                ['treasury-distributed', t('distributed'), figure(view.distributed)],
                [
                  'treasury-last-buyback',
                  t('lastBuyback'),
                  view.lastBuyback
                    ? t('lastBuybackLine', {
                        bought: view.lastBuyback.bought,
                        burned: view.lastBuyback.burned,
                        toRewards: view.lastBuyback.toRewards,
                        at: view.lastBuyback.executedAt,
                      })
                    : t('notReported'),
                ],
              ] as const
            ).map(([id, label, value]) => (
              <div key={id}>
                <dt>{label}</dt>
                <dd data-testid={id}>{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </KitRead>
    </Section>
  );
}
