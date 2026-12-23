import { BANK_CARDS_PROGRAMME, BANK_CARDS_SET_STATUS } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import type { z } from 'zod';
import { Button } from '@intafaced/ui/lit';
import { currentOwnerRecord, useBankView } from '../bank-context';
import { cardCopy } from '../card-copy';
import { bps, funds, usePageLimit, type ActionSpec, useBankRecord } from '../components';
import { Continuation, Panel, ResourceView } from '../bank-settings/parts';
import type { cardSchema } from '../contracts';
import { t as copyText, Text } from '../copy';
import { CardFace, OrderCard } from './CardPanels';
import { maskedPan } from '../card-controls';
import { useHoldings } from '../holdings';
import { CardCashback, CardPayFrom } from './CardJourney';

type CardRecord = z.infer<typeof cardSchema>;

export function CardReference({ id }: { id: string }) {
  const { Copy } = cardCopy.useCopy();
  return (
    <details>
      <summary>
        <Copy k="details" />
      </summary>
      <dl>
        <dt>
          <Copy k="reference" />
        </dt>
        <dd lang="zxx" dir="ltr">
          {id}
        </dd>
      </dl>
    </details>
  );
}

function CardIdentity({ card }: { card: CardRecord }) {
  const { Copy } = cardCopy.useCopy();
  return (
    <div>
      <CardFace card={card} />
      <h3>
        <Text k={card.simulated ? 'rooms.simulation.record' : 'rooms.card'} /> ·{' '}
        <bdi lang="zxx" dir="ltr">
          {card.panTail}
        </bdi>{' '}
        ·{' '}
        <bdi lang="und" dir="auto">
          {card.status}
        </bdi>
      </h3>
      <CardReference id={card.id} />
      <p className="lt-hint">
        <Copy k="issuer" />:{' '}
        <bdi lang="und" dir="auto">
          {card.issuer}
        </bdi>
        {card.simulated && <Text k="rooms.not.a.live.card" />}
      </p>
      <dl>
        <div>
          <dt>
            <Copy k="funding" />
          </dt>
          <dd lang="zxx" dir="ltr">
            {card.assetId || <Copy k="assetUnavailable" />}
          </dd>
        </div>
        <div>
          <dt>
            <Copy k="settlement" />
          </dt>
          <dd lang="zxx" dir="ltr">
            {card.settlementAssetId || <Copy k="assetUnavailable" />}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function CardQuantity({ value, asset }: { value: string; asset: string }) {
  const { Copy } = cardCopy.useCopy();
  return asset.trim() ? (
    <span lang="zxx" dir="ltr">
      <span className="lt-mono">{funds(value, '').trimEnd()}</span>
      <span className="lt-hint">{asset}</span>
    </span>
  ) : (
    <Copy k="assetUnavailable" />
  );
}

function CardConfiguration({ card }: { card: CardRecord }) {
  const { Copy } = cardCopy.useCopy();
  return (
    <details>
      <summary>
        <Copy k="configured" />
      </summary>
      <dl>
        <div>
          <dt>
            <Copy k="limit" />
          </dt>
          <dd>
            <CardQuantity value={card.perAuthorizationLimit} asset={card.assetId} />
          </dd>
        </div>
        <div>
          <dt>
            <Copy k="cashback" />
          </dt>
          <dd lang="zxx" dir="ltr">
            {bps(card.cashbackBps)}
          </dd>
        </div>
      </dl>
    </details>
  );
}

export function CardActions({
  card,
  programme,
  disabled,
  open,
}: {
  card: CardRecord;
  programme: { id: string; simulated: boolean } | null | undefined;
  disabled?: boolean;
  open: (spec: ActionSpec) => void;
}) {
  const current = useBankView();
  const { Copy, t } = cardCopy.useCopy();
  const changeable = !!programme && programme.id !== 'none' && card.issuer === programme.id && card.simulated === programme.simulated;
  const protect = (spec: ActionSpec) => {
    if (!disabled && changeable && card.status !== 'closed' && current() && !document.querySelector('[role="dialog"], dialog[open]'))
      open(spec);
  };
  if (card.status === 'closed' || !changeable)
    return (
      <p className="lt-hint">
        <Copy k={card.status === 'closed' ? 'closedNote' : 'noProgrammeNote'} />
      </p>
    );
  const cardFact: [string, string] = [copyText('rooms.card'), maskedPan(card.panTail)];
  const verifyOutcome: ActionSpec['verifyOutcome'] = (data, input) =>
    !!data &&
    typeof data === 'object' &&
    'id' in data &&
    typeof data.id === 'string' &&
    typeof input.cardId === 'string' &&
    data.id.toLowerCase() === input.cardId.toLowerCase() &&
    'status' in data &&
    data.status === input.status;
  return (
    <div className="lt-actions">
      <Button
        tone="secondary"
        disabled={disabled}
        onClick={() =>
          protect({
            title: card.status === 'frozen' ? copyText('rooms.unfreeze.card') : copyText('rooms.freeze.card'),
            record: BANK_CARDS_SET_STATUS,
            facts: [cardFact, [copyText('rooms.funding.asset'), card.assetId]],
            notes: [
              card.simulated
                ? t(card.status === 'frozen' ? 'simUnfreeze' : 'simFreeze')
                : card.status === 'frozen'
                  ? copyText('rooms.resume.issuer.use.of.this.existing.card')
                  : copyText('rooms.ask.the.issuer.to.freeze.this.existing'),
            ],
            input: () => ({ cardId: card.id, status: card.status === 'frozen' ? 'active' : 'frozen' }),
            verifyOutcome,
          })
        }
      >
        {card.status === 'frozen' ? copyText('rooms.unfreeze') : copyText('rooms.freeze')}
      </Button>
      <Button
        tone="quiet"
        disabled={disabled}
        onClick={() =>
          protect({
            title: copyText('rooms.close.card'),
            record: BANK_CARDS_SET_STATUS,
            facts: [cardFact],
            notes: [card.simulated ? t('simClose') : copyText('rooms.close.this.card.this.action.does.not')],
            input: () => ({ cardId: card.id, status: 'closed' }),
            verifyOutcome,
          })
        }
      >
        <Text k="rooms.close.card" />
      </Button>
    </div>
  );
}

export function OwnerCards({ open }: { open: (spec: ActionSpec) => void }) {
  const { Copy, t, languageFor, directionFor } = cardCopy.useCopy();
  const current = useBankView();
  const [limit, setLimit] = usePageLimit();
  const programme = useBankRecord(BANK_CARDS_PROGRAMME, undefined);
  const query = useBankRecord(BANK_CARDS_LIST, { limit });
  const held = useHoldings();
  const orderProgramme =
    programme.resource.status === 'loading'
      ? undefined
      : programme.resource.status === 'ready'
        ? { id: programme.resource.data.id, simulated: programme.resource.data.simulated }
        : null;
  const orderAssets = held.resource.status === 'ready' ? held.resource.data.assets : held.resource.status === 'failed' ? [] : undefined;
  const rows = query.resource.status === 'ready' ? query.resource.data : [];
  const refresh = () => {
    if (current()) query.reload();
  };
  return (
    <div lang={languageFor('records')} dir={directionFor('records')}>
      <div>
        <ResourceView
          resource={programme.resource}
          reload={() => {
            if (current()) programme.reload();
          }}
        >
          {(info) => (
            <>
              <h3 lang={info.id === 'none' ? undefined : 'und'} dir="auto">
                {info.id === 'none' ? <Text k="rooms.card.issuer.is.not.connected" /> : info.displayName}
              </h3>
              {info.id !== 'none' && (
                <p className="lt-hint">
                  {info.simulated ? (
                    <Text k="rooms.simulation.programme.it.does.not.issue.a" />
                  ) : (
                    <Text k="rooms.issuer.programme.confirmed.by.the.service" />
                  )}
                </p>
              )}
            </>
          )}
        </ResourceView>
      </div>
      <CardCashback />
      <CardPayFrom />
      <OrderCard open={open} programme={orderProgramme} assets={orderAssets} />
      <Panel
        id="cards-list"
        title={
          <span id="money-card-list-heading">
            <Copy k="records" />
          </span>
        }
        actions={
          <Button tone="quiet" onClick={refresh}>
            <Copy k="refreshCards" />
          </Button>
        }
      >
        <ResourceView resource={query.resource} reload={refresh}>
          {() => (
            <>
              {rows.length ? (
                rows.map((row, index) => (
                  <article key={row.id} data-testid={`card-${row.id}`} data-index={index}>
                    <CardIdentity card={row} />
                    <div>
                      <CardActions card={row} programme={orderProgramme} disabled={!currentOwnerRecord(rows, row.id)} open={open} />
                    </div>
                    <CardConfiguration card={row} />
                  </article>
                ))
              ) : (
                <div role="status">
                  <h3>
                    <Copy k="noCards" />
                  </h3>
                  <p>
                    <Copy k="listWindow" />
                  </p>
                </div>
              )}
              <Continuation
                count={rows.length}
                limit={limit}
                onMore={() => {
                  if (current()) setLimit(Math.min(200, limit + 50));
                }}
              />
              <p className="lt-hint">
                <Copy k="listWindow" />
              </p>
            </>
          )}
        </ResourceView>
      </Panel>
    </div>
  );
}
