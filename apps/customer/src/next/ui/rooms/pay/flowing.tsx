/** On the laptop: the form that pays somebody, its review and what became of it, in the pane it was opened in. Pay has it, and so has the till. */
import { useCallback, useContext, useEffect, useMemo, type JSX } from 'react';
import { cmp, sub } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { HouseIs, useKnown, usePlug, type House } from '../../columns/kit.tsx';
import { canUse } from '../family.tsx';
import type { Page } from '../../columns/trail.ts';
import { MoveCard, Review } from '../../glass/money-form.tsx';
import { tellLine } from '../../pay/tells-line.ts';
import type { PayAsked } from '../../pay/form.ts';
import { GlassPaid, GlassPay, GlassSurePay } from '../../pay/glass.tsx';
import { CanSend, sendsNow } from './parts.tsx';
import '../../glass/money.css';
import './pay.css';

export interface Flow {
  readonly n: number;
  readonly asked: PayAsked;
  /** An ask that is answered has no form. */ readonly bare?: true;
  /** What stands over the form: its review, then what became of it, and between them the money that has to come over first. */
  readonly over: Extract<Page, { k: 'surepay' | 'paid' | 'suremoney' | 'move' }> | null;
  /** It is for the shop's bill under it, which stays as it is. */ readonly bill?: true;
  /** Where that money was missing: there it goes on. */ readonly goesOn?: Extract<Page, { k: 'surepay' }> | null;
}
/** A move that was worked out already, for the bill under it: its review is next. Null: it is over. */
export const bringing = (page: Page | null): Flow | null => {
  const flow = { n: 0, asked: {}, bare: true, bill: true } as const;
  if (page?.k === 'shift' && page.amount)
    return { ...flow, over: { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: page.amount, from: page.from, to: page.to } } };
  return page?.k === 'move' || page?.k === 'suremoney' ? { ...flow, over: page } : null;
};
/** The form, its review and its receipt, one after the other in the same place. They are those of the Money room, so a payment is agreed to in one way only. */
export function Flowing({
  flow,
  set,
  end,
  leaves,
  take,
}: {
  flow: Flow;
  set(next: Flow): void;
  end(): void;
  leaves: Dec | null;
  take(amount: Dec | null): void;
}): JSX.Element {
  const house = useContext(HouseIs),
    { say, money } = useSpeech(),
    now = useKnown(usePlug().pay?.now),
    most = now ? sendsNow(now) : null,
    { over } = flow,
    here = useMemo<House>(
      () => ({
        ...house,
        open(lane, at, id, page, walk) {
          if (page?.k === 'surepay' || page?.k === 'paid') set({ ...flow, over: page });
          else if (page?.k === 'move') set({ ...flow, over: page, goesOn: over?.k === 'surepay' ? over : (flow.goesOn ?? null) });
          else if (page?.k === 'suremoney') set({ ...flow, over: page, goesOn: over?.k === 'surepay' ? over : null });
          // What is missing, its fee included, was worked out already: its review is next, and the payment stays filled in under it.
          else if (page?.k === 'shift' && page.amount)
            set({
              ...flow,
              over: { k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: page.amount, from: page.from, to: page.to } },
              goesOn: over?.k === 'surepay' ? over : null,
            });
          else if (page?.k === 'pay')
            set({
              n: flow.n + 1,
              asked: { ...page, ...(flow.asked.supplier ? { supplier: flow.asked.supplier } : {}) },
              over: null,
            });
          else house.open(lane, at, id, page, walk);
        },
      }),
      [house, flow, set, over],
    ),
    isBringing = over?.k === 'suremoney' || over?.k === 'move',
    moved = useKnown(usePlug().money?.moves)?.find((m) => over?.k === 'move' && m.id === over.id),
    goOn = useCallback(() => {
      if (flow.goesOn) set({ ...flow, over: flow.goesOn, goesOn: null });
      else if (flow.bare) end();
      else set({ ...flow, over: null });
    }, [flow, set, end]),
    after =
      leaves && most && cmp(leaves, most) <= 0 ? say('{amount} left after this.', { amount: money(canUse(sub(most, leaves))) }) : undefined;
  // It is here: back to the payment, with everything still filled in.
  useEffect(() => {
    if (moved?.state === 'arrived') goOn();
  }, [moved?.state, goOn]);
  return (
    <HouseIs.Provider value={here}>
      <div className="py-top">
        {flow.bill ? <span className="rk-note">{say('For the shop’s bill')}</span> : <CanSend after={over ? undefined : after} filled />}
        <button
          type="button"
          className="m-copy"
          onClick={() => (isBringing ? goOn() : over?.k === 'surepay' && !flow.bare ? set({ ...flow, over: null }) : end())}
        >
          {say(
            isBringing && (flow.goesOn || flow.bill || !flow.bare)
              ? 'Back to the payment'
              : over?.k === 'surepay' && !flow.bare
                ? 'Edit'
                : over?.k === 'paid' || over?.k === 'move'
                  ? 'Done'
                  : 'Cancel',
          )}
        </button>
      </div>
      <div className="money in-sheet py-flow">
        <div className="m-form" hidden={!!over || flow.bare}>
          <GlassPay
            key={flow.n}
            asked={flow.asked}
            address={(one) => house.open('home', 0, 'pay', one ? { k: 'send', name: null, asset: 'USDC', ...one } : { k: 'people' })}
            line={(text) => {
              tellLine(text);
              end();
            }}
            flows={take}
          />
        </div>
        {over?.k === 'surepay' ? <GlassSurePay key={JSON.stringify(over.draft)} draft={over.draft} /> : null}
        {over?.k === 'paid' ? <GlassPaid key={over.id} id={over.id} leave={end} /> : null}
        {over?.k === 'suremoney' ? <Review key={JSON.stringify(over.draft)} draft={over.draft} leave={goOn} /> : null}
        {over?.k === 'move' ? <MoveCard key={over.id} id={over.id} /> : null}
      </div>
    </HouseIs.Provider>
  );
}
