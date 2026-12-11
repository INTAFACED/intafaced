import { useRef, useState } from 'react';
import {
  BANK_BUSINESS_MEMBERS,
  BANK_BUSINESS_SET_MEMBER_ROLE,
  BANK_BUSINESS_REMOVE_MEMBER,
  BANK_BUSINESS_ADD_MEMBER,
} from '@intafaced/contracts/bank-business-procedures';
import { BANK_BUSINESS_RESOLVE_RECIPIENT_SPACE } from '@intafaced/contracts/bank-business-procedures';
import type { z } from 'zod';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import { useSession } from '../../session';
import { DisabledAction, Failure, Loading, Panel, ResourceView } from '../bank-settings/parts';
import { RecipientPicker } from './RecipientPicker';
import type { Payee } from '../../../shared/payees';
import { businessCopy } from '../business-copy';
import {
  canSend,
  proposalMatches,
  proposalOutcome,
  recipientQuery,
  removalMatches,
  roleChangeMatches,
  ROLE_KEY,
  ROLES,
  type Role,
} from '../business-model';
import { funds, positiveMoney, type ActionSpec, useBankRecordAs } from '../components';
import { teamSchema, type businessSchema } from '../contracts';
import { moneyRefusalWords, withPlainRefusal } from '../money-refusal-copy';
import type { Resource } from '../../../shared/resource';
import { BANK_BUSINESS_PROPOSE_TRANSFER } from '@intafaced/contracts/bank-business-2-procedures';

type Business = z.infer<typeof businessSchema>;
type OwnSpace = { id: string; name: string; assetId: string; balance: string };
export type RoleState = Resource<{ role: Role }>;

export const roleOf = (state: RoleState): Role | null => (state.status === 'ready' ? state.data.role : null);

export type FoundPerson = { handle: string; spaceId: string };

export function PersonFinder({
  accountId,
  assetId,
  person,
  onChange,
}: {
  accountId: string;
  assetId: string;
  person: FoundPerson | null;
  onChange: (person: FoundPerson | null) => void;
}) {
  const { t } = businessCopy.useCopy();
  const { api } = useSession();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useRef(0);
  async function find() {
    const query = recipientQuery(text);
    if (!query) {
      setProblem(t('sendQueryInvalid'));
      return;
    }
    const mine = ++run.current;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.call(BANK_BUSINESS_RESOLVE_RECIPIENT_SPACE, { accountId, assetId, ...query });
      if (run.current !== mine) return;
      if (!answer.ok) {
        setProblem(moneyRefusalWords(answer.code) ?? t('sendLookupFailed'));
        return;
      }
      if (!answer.data.found) {
        setProblem(t('sendNotFound'));
        return;
      }
      if (answer.data.spaceId === null) {
        setProblem(t('sendNoAccount', { handle: answer.data.handle, asset: assetId }));
        return;
      }
      onChange({ handle: answer.data.handle, spaceId: answer.data.spaceId });
    } catch {
      if (run.current === mine) setProblem(t('sendLookupFailed'));
    } finally {
      if (run.current === mine) setBusy(false);
    }
  }
  if (person)
    return (
      <div className="lt-toolbar">
        <strong>{t('sendFound', { handle: person.handle, asset: assetId })}</strong>
        <Button
          tone="quiet"
          onClick={() => {
            setText('');
            onChange(null);
          }}
        >
          {t('sendChangePerson')}
        </Button>
      </div>
    );
  return (
    <form
      className="lt-toolbar"
      onSubmit={(event) => {
        event.preventDefault();
        void find();
      }}
    >
      <Field
        name="recipient"
        label={t('sendFindLabel')}
        value={text}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        autoComplete="off"
        error={problem ?? undefined}
        onChange={(event) => {
          setText(event.target.value);
          setProblem(null);
        }}
      />
      <Button type="submit" tone="secondary" disabled={busy || !text.trim()}>
        {busy ? t('sendFinding') : t('sendFind')}
      </Button>
    </form>
  );
}

type BusinessCopy = ReturnType<typeof businessCopy.forLocale>;

export function personPaymentSpec(copy: BusinessCopy, account: Business, own: readonly OwnSpace[], person: FoundPerson): ActionSpec {
  const { t } = copy;
  return {
    title: t('sendPersonTitle'),
    record: BANK_BUSINESS_PROPOSE_TRANSFER,
    fields: [
      {
        name: 'fromSpaceId',
        label: t('sendFrom'),
        options: own.map((space) => ({ value: space.id, label: `${space.name} · ${funds(space.balance, space.assetId)}` })),
      },
      positiveMoney(account.assetId, 'amount', t('sendAmount')),
    ],
    facts: [
      [t('sendRecipientFact'), t('sendRecipientAccount', { handle: person.handle, asset: account.assetId })],
      [t('threshold'), funds(account.spendThreshold, account.assetId)],
    ],
    notes: [t('sendNote'), t('needsSecondStep')],
    input: (values, requestId) => ({
      accountId: account.id,
      fromSpaceId: values.fromSpaceId,
      toSpaceId: person.spaceId,
      amount: values.amount,
      clientId: requestId,
    }),
    verifyOutcome: proposalMatches,
    describeOutcome: (data, input) => {
      const outcome = proposalOutcome(data);
      if (!outcome) return null;
      return [
        [t('outcomeResult'), outcome === 'pending' ? t('outcomePending') : t('outcomePosted')],
        [t('amountLabel'), funds(String(input.amount), account.assetId)],
        [t('sendRecipientFact'), `@${person.handle}`],
      ];
    },
  };
}

export function PayPerson({
  account,
  own,
  role,
  open,
}: {
  account: Business;
  own: readonly OwnSpace[];
  role: RoleState;
  open: (spec: ActionSpec) => void;
}) {
  const copy = businessCopy.useCopy();
  const { t } = copy;
  const [person, setPerson] = useState<FoundPerson | null>(null);
  const known = roleOf(role);
  const blocked = known !== null && !canSend(known);
  const send = () => {
    if (person) open(personPaymentSpec(copy, account, own, person));
  };
  return (
    <Panel level={3} title={t('sendPersonTitle')} lead={t('sendPersonLead', { asset: account.assetId })}>
      {role.status === 'loading' ? (
        <Loading />
      ) : blocked ? (
        <DisabledAction label={t('sendMoney')} reason={t('sendRoleReason')} />
      ) : own.length === 0 ? (
        <DisabledAction label={t('sendMoney')} reason={t('sendNoSource', { asset: account.assetId })} />
      ) : (
        <>
          <PersonFinder accountId={account.id} assetId={account.assetId} person={person} onChange={setPerson} />
          <div className="lt-actions">
            <Button tone="primary" onClick={send} disabled={!person}>
              {t('sendMoney')}
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}

type Member = { userId: string; handle: string; role: Role };

export function TeamList({
  members,
  me,
  onChangeRole,
  onRemove,
}: {
  members: readonly Member[];
  me: string | null;
  onChangeRole?: (member: Member) => void;
  onRemove?: (member: Member) => void;
}) {
  const { t } = businessCopy.useCopy();
  if (members.length === 0) return <p className="lt-hint">{t('teamEmpty')}</p>;
  return (
    <>
      <p className="lt-hint">{t('teamCount', { count: members.length })}</p>
      <ul>
        {members.map((member) => (
          <li key={member.userId}>
            <div>
              <strong lang="zxx" dir="ltr">
                @{member.handle}
              </strong>
              {me !== null && member.userId.toLowerCase() === me.toLowerCase() && <Tag>{t('teamYou')}</Tag>}
            </div>
            <div>
              <Tag>{t(ROLE_KEY[member.role])}</Tag>
              <small className="lt-hint">
                {t(member.role === 'admin' ? 'roleAdminBody' : member.role === 'maker' ? 'roleMakerBody' : 'roleCheckerBody')}
              </small>
            </div>
            {(onChangeRole || onRemove) && !(me !== null && member.userId.toLowerCase() === me.toLowerCase()) && (
              <div className="lt-actions" role="group" aria-label={t('memberActionsLabel', { handle: member.handle })}>
                {onChangeRole && (
                  <Button tone="secondary" onClick={() => onChangeRole(member)}>
                    {t('changeRole')}
                  </Button>
                )}
                {onRemove && (
                  <Button tone="quiet" onClick={() => onRemove(member)}>
                    {t('removeMember')}
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

export function changeRoleSpec(copy: BusinessCopy, account: Business, member: Member): ActionSpec {
  const { t } = copy;
  return {
    title: t('changeRoleTitle', { handle: member.handle }),
    record: BANK_BUSINESS_SET_MEMBER_ROLE,
    fields: [
      {
        name: 'role',
        label: t('addMemberRole'),
        options: ROLES.map((each) => ({
          value: each,
          label: each === 'admin' ? t('addMemberRoleAdmin') : each === 'maker' ? t('addMemberRoleMaker') : t('addMemberRoleChecker'),
        })),
      },
    ],
    facts: [
      [t('membersTitle'), `@${member.handle}`],
      [t('roleCurrent'), t(ROLE_KEY[member.role])],
    ],
    notes: [t('changeRoleNote'), t('needsSecondStep')],
    submit: t('changeRoleSubmit'),
    validate: (input) => (input.role === member.role ? t('changeRoleSame') : null),
    input: (values, requestId) => ({ accountId: account.id, userId: member.userId, role: values.role as Role, requestId }),
    verifyOutcome: roleChangeMatches,
  };
}

export function removeMemberSpec(copy: BusinessCopy, account: Business, member: Member): ActionSpec {
  const { t } = copy;
  return {
    title: t('removeMemberTitle', { handle: member.handle }),
    record: BANK_BUSINESS_REMOVE_MEMBER,
    facts: [
      [t('membersTitle'), `@${member.handle}`],
      [t('roleCurrent'), t(ROLE_KEY[member.role])],
    ],
    notes: [t('removeMemberNote'), t('needsSecondStep')],
    submit: t('removeMemberSubmit'),
    input: (_values, requestId) => ({ accountId: account.id, userId: member.userId, requestId }),
    verifyOutcome: removalMatches,
  };
}

export function TeamPanel({ account, role, open }: { account: Business; role: RoleState; open: (spec: ActionSpec) => void }) {
  const copy = businessCopy.useCopy();
  const { t } = copy;
  const { userId } = useSession();
  const team = useBankRecordAs(BANK_BUSINESS_MEMBERS, { accountId: account.id }, teamSchema);
  const [person, setPerson] = useState<Payee | null>(null);
  const known = roleOf(role);
  const add = () => {
    if (!person) return;
    open({
      title: t('addMemberTitle', { name: account.name }),
      record: BANK_BUSINESS_ADD_MEMBER,
      fields: [
        {
          name: 'role',
          label: t('addMemberRole'),
          options: ROLES.map((each) => ({
            value: each,
            label: each === 'admin' ? t('addMemberRoleAdmin') : each === 'maker' ? t('addMemberRoleMaker') : t('addMemberRoleChecker'),
          })),
        },
      ],
      facts: [[t('membersTitle'), `@${person.handle}`]],
      notes: [t('needsSecondStep')],
      submit: t('addMemberSubmit'),
      input: (values) => ({ accountId: account.id, userId: person.userId, role: values.role as Role }),
      verifyOutcome: (data, input) =>
        !!data &&
        typeof data === 'object' &&
        (data as Record<string, unknown>).accountId === input.accountId &&
        (data as Record<string, unknown>).userId === input.userId &&
        (data as Record<string, unknown>).role === input.role,
    });
  };
  return (
    <Panel level={3} title={t('membersTitle')} lead={t('teamLead')}>
      {team.resource.status === 'failed' ? (
        <Failure result={withPlainRefusal(team.resource.failure)} retry={team.reload} />
      ) : (
        <ResourceView resource={team.resource} reload={team.reload}>
          {({ members }) => (
            <TeamList
              members={members}
              me={userId ?? null}
              {...(known === 'admin'
                ? {
                    onChangeRole: (member: Member) => open(changeRoleSpec(copy, account, member)),
                    onRemove: (member: Member) => open(removeMemberSpec(copy, account, member)),
                  }
                : {})}
            />
          )}
        </ResourceView>
      )}
      <h4>{t('addMember')}</h4>
      {known !== null && known !== 'admin' ? (
        <DisabledAction label={t('addMember')} reason={t('addMemberAdminOnly')} />
      ) : (
        <>
          <p className="lt-hint">{t('addMemberChoose')}</p>
          <RecipientPicker value={person} onChange={setPerson} />
          <div className="lt-actions">
            <Button tone="primary" disabled={!person} onClick={add}>
              {t('addMember')}
            </Button>
          </div>
        </>
      )}
    </Panel>
  );
}
