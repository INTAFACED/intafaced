import { t as copyText, Text } from './copy';
import { useState } from 'react';
import { z } from 'zod';
import { tradeSchema } from '@intafaced/exchange-contract/schemas';
import { useApi, useSession } from '../session';
import { useResource } from '../../shared/resource';
import { decimalSchema } from '../../shared/money';
import { Button, Checkbox } from '@intafaced/ui/lit';
import { SelectField } from '@intafaced/ui/lit/templates';
import { KitDetails } from './volt-action';
import { KitRead, ScrollTable, Section } from './volt-parts';
import { callAs } from '../../shared/api';
import { ACADEMY_PAPER_DRILL, ACADEMY_PAPER_DRILL_RESULT } from '@intafaced/contracts/academy-paper-drill-procedures';
import { marketSchema, drill, result } from '@intafaced/contracts/customer-more-workbook';
export function Workbook({ slug }: { slug: string }) {
  const api = useApi(),
    { userId } = useSession();
  const [selected, setSelected] = useState(''),
    [steps, setSteps] = useState<string[]>([]),
    [fillIds, setFillIds] = useState<string[]>([]),
    [request, setRequest] = useState<z.input<typeof ACADEMY_PAPER_DRILL_RESULT.input> | null>(null);
  const catalogue = useResource(
    (signal) =>
      api.rest(
        '/markets',
        z
          .array(marketSchema)
          .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, copyText('workbook.market.ids.are.duplicated')),
        { query: { limit: 500 }, signal },
      ),
    'workbook-markets',
  );
  const market = catalogue.resource.status === 'ready' ? catalogue.resource.data.find((m) => m.id === selected && m.paper) : undefined,
    flag = market ? { marketId: market.id, paper: market.paper, symbol: market.symbol } : null;
  const gate = useResource(
      (signal) =>
        flag
          ? callAs(
              api,
              ACADEMY_PAPER_DRILL,
              { slug, market: flag },
              drill.refine(
                (r) => !r.ok || (r.marketId === flag.marketId && r.symbol === flag.symbol),
                copyText('workbook.drill.does.not.match.this.published.market'),
              ),
              { signal },
            )
          : Promise.resolve({ ok: true as const, data: null }),
      `workbook-drill:${userId}:${slug}:${selected}`,
    ),
    fills = useResource(
      (signal) =>
        market
          ? api.rest(
              '/account/trades',
              z
                .array(tradeSchema.extend({ price: decimalSchema, amount: decimalSchema, cost: decimalSchema }))
                .refine(
                  (rows) => rows.every((r) => r.symbol === market.symbol) && new Set(rows.map((r) => r.id)).size === rows.length,
                  copyText('workbook.fill.identity.does.not.match.this.drill'),
                ),
              { query: { symbol: market.symbol, limit: 100 }, signal },
            )
          : Promise.resolve({ ok: true as const, data: [] }),
      `workbook-fills:${userId}:${market?.symbol}`,
    ),
    reading = useResource(
      (signal) =>
        request ? callAs(api, ACADEMY_PAPER_DRILL_RESULT, request, result, { signal }) : Promise.resolve({ ok: true as const, data: null }),
      `workbook-result:${userId}:${JSON.stringify(request)}`,
    );
  const drillFor = JSON.stringify([selected, userId, slug]);
  const [seenDrill, setSeenDrill] = useState(drillFor);
  if (seenDrill !== drillFor) {
    setSeenDrill(drillFor);
    setSteps([]);
    setFillIds([]);
    setRequest(null);
  }
  return (
    <Section title={copyText('workbook.simulated.workbook.drill')} className="lt-stack">
      <KitRead resource={catalogue.resource} retry={catalogue.reload}>
        {(rows) => (
          <SelectField
            label={copyText('workbook.simulated.market')}
            value={selected}
            onChange={setSelected}
            options={[
              { value: '', label: copyText('workbook.choose.a.published.paper.market') },
              ...rows.filter((r) => r.paper).map((r) => ({ value: r.id, label: r.symbol })),
            ]}
          />
        )}
      </KitRead>
      {market && (
        <a className="lt-link lt-link-alone" href={`/exchange/${encodeURIComponent(market.symbol)}?simulated=true`}>
          <Text k="workbook.open" />
          {market.symbol}
          <Text k="workbook.on.the.simulated.desk" />
        </a>
      )}
      <KitRead resource={gate.resource} retry={gate.reload} empty={copyText('workbook.choose.a.published.simulated.market.to.begin')}>
        {(d) =>
          d ? (
            d.ok ? (
              <>
                <p className="lt-hint">
                  {d.disclaimer}
                  <Text k="workbook.no.real.ledger.not.withdrawable" />
                </p>
                <div className="lt-stack">
                  {d.steps.map((s) => (
                    <Checkbox
                      key={s.id}
                      aria-label={copyText('workbook.complete.2', { value1: s.instruction })}
                      checked={steps.includes(s.id)}
                      onCheckedChange={(checked) => setSteps((ids) => (checked ? [...ids, s.id] : ids.filter((id) => id !== s.id)))}
                    >
                      {s.instruction}
                    </Checkbox>
                  ))}
                </div>
                <h3>
                  <Text k="workbook.attach.your.published.fills" />
                </h3>
                <KitRead resource={fills.resource} retry={fills.reload} empty={copyText('workbook.no.fills.for.this.simulated.market')}>
                  {(rows) => (
                    <ScrollTable
                      headers={[
                        copyText('workbook.attach'),
                        copyText('workbook.fill'),
                        copyText('workbook.side'),
                        copyText('workbook.price'),
                        copyText('workbook.quantity'),
                      ]}
                      label={copyText('workbook.published.simulated.fills')}
                    >
                      {rows.map((f) => (
                        <tr key={f.id}>
                          <td>
                            <Checkbox
                              aria-label={copyText('workbook.attach.fill', { value1: f.id })}
                              checked={fillIds.includes(f.id)}
                              onCheckedChange={(checked) =>
                                setFillIds((ids) => (checked ? [...ids, f.id] : ids.filter((id) => id !== f.id)))
                              }
                            >
                              {null}
                            </Checkbox>
                          </td>
                          <td>{f.id}</td>
                          <td>{f.side}</td>
                          <td>{f.price}</td>
                          <td>{f.amount}</td>
                        </tr>
                      ))}
                    </ScrollTable>
                  )}
                </KitRead>
                <p className="lt-hint">
                  <Text k="workbook.a.maximum.of.100.fills.can.be" />
                </p>
                <Button
                  tone="secondary"
                  disabled={fills.resource.status !== 'ready' || !userId}
                  onClick={() => {
                    if (!market || fills.resource.status !== 'ready') return;
                    setRequest({
                      slug,
                      market: flag,
                      completedStepIds: steps,
                      fills: fills.resource.data
                        .filter((f) => fillIds.includes(f.id))
                        .map((f) => ({ fillId: f.id, marketId: market.id, side: f.side, price: f.price, size: f.amount })),
                      markPrice: null,
                    });
                  }}
                >
                  <Text k="workbook.read.drill.result" />
                </Button>
              </>
            ) : (
              <p role="status">{d.message}</p>
            )
          ) : null
        }
      </KitRead>
      {Boolean(request) && (
        <KitRead resource={reading.resource} retry={reading.reload}>
          {(r) =>
            r ? (
              r.ok ? (
                <>
                  <p>{r.disclaimer}</p>
                  <KitDetails
                    items={[
                      [
                        copyText('workbook.progress'),
                        copyText('common.progress.count', { completed: r.result.completedCount, required: r.result.stepCount }),
                      ],
                      [copyText('workbook.complete'), copyText(r.result.complete ? 'common.yes' : 'common.no')],
                      [copyText('workbook.attached.fills'), r.result.valuation.fillCount],
                      [copyText('workbook.open.size'), r.result.valuation.openSize],
                      [
                        copyText('workbook.realised.p.l'),
                        copyText('workbook.simulated.amount', {
                          amount: r.result.valuation.realisedPnl,
                          asset: market?.quote ?? copyText('workbook.quote.asset.identity.unavailable'),
                        }),
                      ],
                      [
                        copyText('workbook.unrealised.p.l'),
                        r.result.valuation.unrealisedPnl ?? copyText('workbook.unavailable.no.authoritative.mark'),
                      ],
                      [
                        copyText('workbook.total.p.l'),
                        r.result.valuation.totalPnl ?? copyText('workbook.unavailable.no.authoritative.mark'),
                      ],
                    ]}
                  />
                </>
              ) : (
                <p role="status">{r.message}</p>
              )
            ) : null
          }
        </KitRead>
      )}
    </Section>
  );
}
