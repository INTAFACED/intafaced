import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Pane, PaneRow, Workspace, useAppProduct } from '@intafaced/ui/app';
import { OverviewTemplate, Table } from '@intafaced/ui/lit/templates';
import { BANK_SPACES_UNNAMED } from '@intafaced/contracts/bank-spaces-procedures';
import { ReadView } from '../../../shared/read-state';
import { useSession } from '../../session';
import { BankSection, BankTabs, Continuation, NoRows, bankRoomProps } from '../bank-frame/BankFrame';
import type { Space } from '../client';
import { date, funds, useBankRecord, useSpaces, type ActionSpec } from '../components';
import { t as copyText, Text } from '../copy';
import { assetSelectField, useHoldings } from '../holdings';
import { archiveSpaceSpec, createSpaceSpec, moveSpaceSpec } from '../rooms';
import { currentSpace, spaceContext } from '../space-context';
import { spaceCopy } from '../space-copy';
import { transferDepthCopy } from '../transfer-depth-copy';
import { BillsPotActions } from './BillsPot';
import { GoalProgress } from './GoalAndMovement';
import { IncomeSorter } from './IncomeSorter';
import { InstantSavings } from './InstantSavings';
import { SelectedSpace } from './SelectedSpace';
import { SharedPots } from './SharedPots';
import { SpaceInflows } from './SpaceInflows';
import { EarlyUnlock, SpaceLockActions } from './SpaceLock';
import '@intafaced/ui/app/rooms/money.css';

function mainFor(space: Space, spaces: Space[], owner: string): Space | undefined {
  return spaces.find((row) => row.kind === 'primary' && row.assetId === space.assetId && currentSpace(spaces, row.id, owner));
}

function SpaceActions({ space, spaces, owner, open }: { space: Space; spaces: Space[]; owner: string; open: (spec: ActionSpec) => void }) {
  const own = space.kind === 'named' && currentSpace(spaces, space.id, owner) !== undefined;
  const main = own ? mainFor(space, spaces, owner) : undefined;
  return (
    <div className="lt-actions">
      {own && main && (
        <>
          <Button tone="primary" onClick={() => open(moveSpaceSpec(spaces, main, space, 'in'))}>
            <spaceCopy.Copy k="addMoney" />
          </Button>
          <Button tone="secondary" onClick={() => open(moveSpaceSpec(spaces, space, main, 'out'))}>
            <spaceCopy.Copy k="moveToMain" />
          </Button>
        </>
      )}
      <a className="lt-button lt-button-secondary" href={`/bank/transfers?from=${encodeURIComponent(space.id)}`}>
        <Text k="rooms.transfer" />
      </a>
      <SpaceLockActions space={space} open={open} />
      <BillsPotActions space={space} open={open} />
      {space.kind === 'named' && (
        <Button tone="quiet" onClick={() => open(archiveSpaceSpec(space))}>
          <Text k="rooms.archive.label" />
        </Button>
      )}
      {own && !main && (
        <p className="lt-hint">
          <spaceCopy.Copy k="noMain" />
        </p>
      )}
    </div>
  );
}

function SpacesList({
  spaces,
  context,
  limit,
  setLimit,
  owner,
  open,
}: {
  spaces: ReturnType<typeof useSpaces>;
  context: ReturnType<typeof spaceContext>;
  limit: number;
  setLimit: (next: number) => void;
  owner: string;
  open: (spec: ActionSpec) => void;
}) {
  if (context.status !== 'none' && spaces.resource.status !== 'ready') return null;
  return (
    <ReadView resource={spaces.resource} reload={spaces.reload}>
      {(returned) => {
        const rows = context.status === 'valid' ? returned.filter((row) => row.id !== context.id) : returned;
        return (
          <>
            {rows.length ? (
              <Table
                caption={copyText('rooms.your.spaces')}
                rows={rows}
                rowKey={(space) => space.id}
                rowMarks={(space) => ({ 'data-testid': 'money-space', 'data-space': space.id })}
                columns={[
                  {
                    key: 'name',
                    label: copyText('rooms.space'),
                    cell: (space) => (
                      <div className="lt-lines">
                        <strong>{space.name}</strong>
                        <span className="lt-hint">
                          {space.assetId} ·{' '}
                          {space.kind === 'primary'
                            ? copyText('rooms.primary.included.in.your.user.ledger.projection')
                            : copyText('rooms.named.ledger.subaccount')}
                        </span>
                      </div>
                    ),
                  },
                  {
                    key: 'balance',
                    label: copyText('rooms.balance'),
                    align: 'end',
                    cell: (space) => <span className="lt-mono lt-nowrap">{funds(space.balance, space.assetId)}</span>,
                  },
                  {
                    key: 'target',
                    label: copyText('rooms.target'),
                    align: 'end',
                    cell: (space) => (
                      <div className="lt-lines">
                        <span className="lt-mono">
                          {space.goalTarget === null ? <spaceCopy.Copy k="noGoal" /> : funds(space.goalTarget, space.assetId)}
                        </span>
                        <GoalProgress balance={space.balance} target={space.goalTarget} assetId={space.assetId} />
                      </div>
                    ),
                  },
                  {
                    key: 'lock',
                    label: copyText('rooms.bank.lock'),
                    cell: (space) => (
                      <div className="lt-lines">
                        <span className="lt-mono lt-nowrap">{date(space.lockedUntil)}</span>
                        <dl className="lt-kv">
                          <EarlyUnlock space={space} />
                        </dl>
                      </div>
                    ),
                  },
                  {
                    key: 'reference',
                    label: copyText('rooms.space.reference'),
                    cell: (space) => (
                      <details>
                        <summary>{spaceCopy.t('details')}</summary>
                        <span lang="zxx">{space.id}</span>
                      </details>
                    ),
                  },
                  {
                    key: 'actions',
                    label: copyText('rooms.actions'),
                    align: 'end',
                    cell: (space) => <SpaceActions space={space} spaces={returned} owner={owner} open={open} />,
                  },
                ]}
              />
            ) : context.status === 'none' ? (
              <NoRows title={copyText('rooms.no.spaces.returned')}>
                <Text k="rooms.create.a.named.space.its.balance.will" />
              </NoRows>
            ) : (
              <p className="lt-hint">
                <spaceCopy.Copy k="noOther" />
              </p>
            )}
            <Continuation count={returned.length} limit={limit} onMore={() => setLimit(Math.min(200, limit + 50))} />
          </>
        );
      }}
    </ReadView>
  );
}

function Unnamed({ unnamed }: { unnamed: ReturnType<typeof useBankRecord<typeof BANK_SPACES_UNNAMED>> }) {
  return (
    <ReadView resource={unnamed.resource} reload={unnamed.reload}>
      {(rows) =>
        rows.length ? (
          rows.map((row) => (
            <div data-testid="money-space-row" className="lt-title-row" key={row.assetId}>
              <strong>{row.assetId}</strong>
              <span className="lt-mono">{funds(row.balance, row.assetId)}</span>
            </div>
          ))
        ) : (
          <NoRows title={copyText('rooms.no.unnamed.positive.quantities.returned')}>
            <Text k="rooms.this.does.not.establish.that.all.balances" />
          </NoRows>
        )
      }
    </ReadView>
  );
}

export function SpacesRoom({ open, search }: { open: (spec: ActionSpec) => void; search: string }) {
  const { userId } = useSession();
  const context = spaceContext(search, 'space');
  const [limit, setLimit] = useState(context.status === 'valid' ? 200 : 50);
  const spaces = useSpaces(limit);
  const unnamed = useBankRecord(BANK_SPACES_UNNAMED, undefined);
  const held = useHoldings();
  const heldAssets = held.resource.status === 'ready' ? held.resource.data.assets : [];
  const depthCopy = transferDepthCopy.useCopy();
  const create = () => open(createSpaceSpec(assetSelectField(depthCopy.t('assetPicker'), depthCopy.t('assetPickerHint'), heldAssets)));
  const desktop = useAppProduct() === 'desktop';
  const frame = bankRoomProps('Spaces', copyText('rooms.give.an.asset.a.purpose.inside.the'));
  const selected = (
    <SelectedSpace
      context={context}
      resource={spaces.resource}
      owner={userId ?? ''}
      reload={spaces.reload}
      actions={(space) => (
        <SpaceActions
          space={space}
          spaces={spaces.resource.status === 'ready' ? spaces.resource.data : []}
          owner={userId ?? ''}
          open={open}
        />
      )}
      below={(space, all) => space.kind === 'named' && <SpaceInflows key={space.id} space={space} spaces={all} open={open} />}
    />
  );
  const listTitle = context.status === 'none' ? copyText('rooms.your.spaces') : <spaceCopy.Copy k="other" />;
  const listActions = (
    <>
      <Button tone="quiet" onClick={spaces.reload}>
        <Text k="rooms.refresh" />
      </Button>
      <Button
        tone="primary"
        onClick={create}
        disabled={heldAssets.length === 0}
        aria-describedby={heldAssets.length === 0 ? 'spaces-create-why' : undefined}
      >
        <Text k="rooms.create.space" />
      </Button>
    </>
  );
  const createWhy =
    heldAssets.length === 0 && held.resource.status === 'ready' ? (
      <p id="spaces-create-why" className="lt-hint">
        {depthCopy.t('noAssets')}
      </p>
    ) : null;
  const list = <SpacesList spaces={spaces} context={context} limit={limit} setLimit={setLimit} owner={userId ?? ''} open={open} />;
  if (desktop) {
    const ready = spaces.resource.status === 'ready' ? spaces.resource.data : null;
    return (
      <div className="money-bank">
        <Workspace
          label={frame.title}
          sideLabel={copyText('rooms.assets.without.a.space')}
          side={
            <Pane title={copyText('rooms.assets.without.a.space')}>
              <p className="money-bank__lede">{copyText('rooms.positive.user.available.accounts.only.these.quantities')}</p>
              <div className="money-bank__rows">
                <Unnamed unnamed={unnamed} />
              </div>
            </Pane>
          }
        >
          <Pane
            title={frame.title}
            level={1}
            sub={frame.description}
            tools={
              <a className="money-desk__tool" href="/bank">
                <Text k="rooms.bank.overview" />
              </a>
            }
          >
            <div className="money-bank__nav">
              <BankTabs where={false} />
            </div>
          </Pane>
          <div className="money-bank__part">{selected}</div>
          <Pane title={listTitle} tools={<div className="money-bank__tools">{listActions}</div>} flush>
            {createWhy}
            <div className="money-bank__table">{list}</div>
          </Pane>
          {ready ? (
            <PaneRow cols="minmax(0,1fr) minmax(0,1fr)">
              <div className="money-bank__part">
                <IncomeSorter spaces={ready} open={open} />
              </div>
              <div className="money-bank__part">
                <InstantSavings open={open} />
              </div>
            </PaneRow>
          ) : (
            <div className="money-bank__part">
              <InstantSavings open={open} />
            </div>
          )}
          {ready ? (
            <div className="money-bank__part">
              <SharedPots spaces={ready} open={open} />
            </div>
          ) : null}
        </Workspace>
      </div>
    );
  }
  return (
    <OverviewTemplate
      {...frame}
      state={{ kind: 'ready' }}
      section={<BankTabs />}
      hero={
        <div className="lt-body">
          {selected}
          <BankSection title={listTitle} actions={listActions}>
            {createWhy}
            {list}
          </BankSection>
        </div>
      }
      sections={
        <div className="lt-body">
          {spaces.resource.status === 'ready' && <IncomeSorter spaces={spaces.resource.data} open={open} />}
          <InstantSavings open={open} />
          {spaces.resource.status === 'ready' && <SharedPots spaces={spaces.resource.data} open={open} />}
          <BankSection
            title={copyText('rooms.assets.without.a.space')}
            description={copyText('rooms.positive.user.available.accounts.only.these.quantities')}
          >
            <Unnamed unnamed={unnamed} />
          </BankSection>
        </div>
      }
    />
  );
}
