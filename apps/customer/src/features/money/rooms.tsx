import { t as copyText, Text } from './copy';
import { EmptyState, Page } from '../../shared/ui';
import { decimalSchema } from '../../shared/money';
import { validateTransfer, type Space } from './client';
import { amount, iso, positiveMoney, startsField, type ActionSpec } from './components';
import { CardsRoom } from './cards-room/CardsRoom';
import { SpacesRoom } from './spaces/SpacesRoom';
import { BankTabs } from './bank-frame/BankFrame';
import { BankOverview } from './bank-overview/BankOverviewRoom';
import { RecoveryClaim } from './RecoveryClaim';
import { recoveryClaimCopy } from './recovery-claim-copy';
import { spaceCopy } from './space-copy';
import { transferDepthCopy } from './transfer-depth-copy';
import { assetSelectField } from './holdings';
import { bankPath } from '../../app/rooms/money';
import { BANK_SPACES_ARCHIVE } from '@intafaced/contracts/bank-spaces-procedures';
import { BANK_SPACES_CREATE } from '@intafaced/contracts/bank-spaces-2-procedures';
import { BANK_TRANSFERS_CREATE } from '@intafaced/contracts/bank-transfers-2-procedures';

const moneyValue = (value: string) =>
  decimalSchema.safeParse(value).success ? null : copyText('rooms.enter.an.exact.nonnegative.decimal');
export function archiveSpaceSpec(space: Space): ActionSpec {
  return {
    title: copyText('rooms.archive.space'),
    record: BANK_SPACES_ARCHIVE,
    facts: [
      [copyText('rooms.space'), space.name],
      [copyText('rooms.available.quantity'), amount(space.balance, space.assetId)],
    ],
    notes: [copyText('rooms.archiving.removes.the.label.from.active.lists'), copyText('rooms.archived.named.space.funds.are.not.included')],
    input: () => ({ spaceId: space.id }),
    submit: copyText('rooms.archive.label'),
  };
}
export function moveSpaceSpec(spaces: Space[], from: Space, to: Space, direction: 'in' | 'out'): ActionSpec {
  const words = spaceCopy.t(direction === 'in' ? 'addMoney' : 'moveToMain');
  return {
    title: words,
    record: BANK_TRANSFERS_CREATE,
    fields: [positiveMoney(from.assetId)],
    facts: [
      [transferDepthCopy.t('from'), from.name],
      [transferDepthCopy.t('to'), to.name],
      [copyText('rooms.asset'), from.assetId],
      [copyText('rooms.available.at.last.read'), amount(from.balance, from.assetId)],
    ],
    notes: [spaceCopy.t('moveNote')],
    validate: (input) => validateTransfer(spaces, { ...input, transferId: 'review-reference' } as Parameters<typeof validateTransfer>[1]),
    transferSpaces: spaces,
    input: (values, requestId) => ({ fromSpaceId: from.id, toSpaceId: to.id, amount: values.amount, transferId: requestId }),
    submit: words,
  };
}
export function createSpaceSpec(assetField: ReturnType<typeof assetSelectField>): ActionSpec {
  return {
    title: copyText('rooms.create.space'),
    record: BANK_SPACES_CREATE,
    fields: [
      assetField,
      {
        name: 'name',
        label: copyText('rooms.space.name'),
        validate: (value) => (value.length <= 64 ? null : copyText('rooms.use.64.characters.or.fewer')),
      },
      {
        name: 'goalTarget',
        label: copyText('rooms.savings.target.asset.units'),
        optional: true,
        hint: copyText('rooms.a.target.is.not.a.balance'),
        validate: moneyValue,
      },
      { ...startsField, name: 'lockedUntil', label: copyText('rooms.lock.until.optional'), optional: true },
    ],
    notes: [copyText('rooms.a.named.space.is.a.ledger.subaccount'), copyText('rooms.a.future.lock.prevents.bank.debits.from')],
    input: (values) => ({
      assetId: values.assetId,
      name: values.name,
      ...(values.goalTarget ? { goalTarget: values.goalTarget } : {}),
      ...(values.lockedUntil ? { lockedUntil: iso(values.lockedUntil) } : {}),
    }),
  };
}
function RecoveryClaimRoom() {
  const { t } = recoveryClaimCopy.useCopy();
  return (
    <Page
      eyebrow={copyText('rooms.money.bank')}
      title={t('title')}
      description={t('description')}
      actions={
        <a className="lt-button lt-button-secondary" href="/bank">
          <Text k="rooms.bank.overview" />
        </a>
      }
    >
      <div className="lt-stack">
        <BankTabs where={false} />
        <RecoveryClaim />
      </div>
    </Page>
  );
}
export function BankRoutes({ path, search, open }: { path: string; search: string; open: (spec: ActionSpec) => void }) {
  if (path === bankPath('overview')) return <BankOverview />;
  if (path === bankPath('spaces')) return <SpacesRoom open={open} search={search} />;
  if (path === bankPath('cards')) return <CardsRoom open={open} />;
  if (path === bankPath('recovery')) return <RecoveryClaimRoom />;
  return (
    <Page eyebrow={copyText('rooms.money.bank')} title={copyText('rooms.bank.room.unavailable')}>
      <EmptyState
        title={copyText('rooms.this.bank.address.is.not.registered')}
        action={
          <a className="lt-button lt-button-secondary" href="/bank">
            <Text k="rooms.bank.overview" />
          </a>
        }
      >
        <Text k="rooms.choose.a.registered.bank.room" />
      </EmptyState>
    </Page>
  );
}
