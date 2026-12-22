import { Button } from '@intafaced/ui/lit';
import { OverviewTemplate } from '@intafaced/ui/lit/templates';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { BANK_CARDS_LIST, BANK_CARDS_SET_STATUS } from '@intafaced/contracts/bank-cards-procedures';
import { ReadView } from '../../../shared/read-state';
import { BankSection, BankTabs, NoRows } from '../bank-frame/BankFrame';
import { maskedPan } from '../card-controls';
import { useBankRecord, type ActionSpec } from '../components';
import { t as copyText, Text } from '../copy';

type Card = ProcedureOutput<typeof BANK_CARDS_LIST>[number];

function statusSpec(card: Card, status: 'active' | 'frozen' | 'closed'): ActionSpec {
  const words = {
    active: [copyText('rooms.unfreeze.card'), copyText('rooms.resume.issuer.use.of.this.existing.card')],
    frozen: [copyText('rooms.freeze.card'), copyText('rooms.ask.the.issuer.to.freeze.this.existing')],
    closed: [copyText('rooms.close.card'), copyText('rooms.close.this.card.this.action.does.not')],
  } as const;
  const [title, note] = words[status];
  return {
    title,
    record: BANK_CARDS_SET_STATUS,
    facts: [
      [copyText('rooms.card'), maskedPan(card.panTail)],
      [copyText('rooms.funding.asset'), card.assetId],
    ],
    notes: [note],
    input: () => ({ cardId: card.id, status }),
    verifyOutcome: (data, input) =>
      !!data &&
      typeof data === 'object' &&
      'id' in data &&
      typeof data.id === 'string' &&
      typeof input.cardId === 'string' &&
      data.id.toLowerCase() === input.cardId.toLowerCase() &&
      'status' in data &&
      data.status === input.status,
  };
}

export function CardsRoom({ open }: { open: (spec: ActionSpec) => void }) {
  const cards = useBankRecord(BANK_CARDS_LIST, { limit: 200 });
  return (
    <OverviewTemplate
      title={copyText('nav.cards')}
      state={{ kind: 'ready' }}
      section={<BankTabs />}
      hero={
        <BankSection
          title={copyText('nav.cards')}
          actions={
            <Button tone="quiet" onClick={cards.reload}>
              <Text k="rooms.refresh" />
            </Button>
          }
        >
          <ReadView resource={cards.resource} reload={cards.reload}>
            {(rows) =>
              rows.length ? (
                rows.map((card) => (
                  <article key={card.id} data-testid={`card-${card.id}`} className="lt-title-row lt-title-row-wrap">
                    <div className="lt-lines">
                      <strong>
                        <Text k={card.simulated ? 'rooms.simulation.record' : 'rooms.card'} />{' '}
                        <bdi lang="zxx" dir="ltr">
                          {maskedPan(card.panTail)}
                        </bdi>
                      </strong>
                      <span className="lt-hint">
                        {card.assetId} · {card.status}
                      </span>
                    </div>
                    {card.status !== 'closed' && (
                      <div className="lt-actions">
                        <Button tone="secondary" onClick={() => open(statusSpec(card, card.status === 'frozen' ? 'active' : 'frozen'))}>
                          <Text k={card.status === 'frozen' ? 'rooms.unfreeze' : 'rooms.freeze'} />
                        </Button>
                        <Button tone="quiet" onClick={() => open(statusSpec(card, 'closed'))}>
                          <Text k="rooms.close.card" />
                        </Button>
                      </div>
                    )}
                  </article>
                ))
              ) : (
                <NoRows title={copyText('rooms.no.cards.returned')} />
              )
            }
          </ReadView>
        </BankSection>
      }
    />
  );
}
