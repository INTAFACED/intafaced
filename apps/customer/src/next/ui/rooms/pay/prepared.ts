/** A payment that somebody's assistant wrote down. It opens as the review of exactly that; one that has gone already opens as itself, so it never goes twice. */
import { useEffect, useRef, useState } from 'react';
import { useLive } from '../../../base/use-live.ts';
import { NOT_YET } from '../../../base/known.ts';
import type { Known, Refused } from '../../../plug.ts';
import type { PayItem, Payee } from '../../../plug/pay.ts';
import type { AssistantJob } from '../../../plug/person.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { Page } from '../../columns/trail.ts';

type Written = Extract<AssistantJob['proposals'][number], { tool: 'prepare_payment' }>;
type Prepared =
  | { readonly is: 'wait' }
  | { readonly is: 'went' }
  | { readonly is: 'stays'; readonly words: string }
  | { readonly is: 'opens'; readonly of: Written };
/** What stands behind that address now. What can't be read is never taken for a payment that is gone, nor for one that hasn't been sent. */
export function preparedOf(
  id: string,
  inbox: Known<{ readonly jobs: readonly AssistantJob[] }>,
  items: readonly Pick<PayItem, 'id'>[] | null,
  now: number,
): Prepared {
  if (!items) return { is: 'wait' };
  if (items.some((one) => one.id === id)) return { is: 'went' };
  if (inbox.is === 'unknown') return { is: 'stays', words: 'What your assistant wrote down can’t be read right now. Nothing was opened.' };
  if (inbox.is !== 'known') return { is: 'wait' };
  const job = inbox.value.jobs.find((one) => one.id === id),
    of = job?.proposals.find((one): one is Written => one.tool === 'prepare_payment');
  if (!job || !of) return { is: 'stays', words: 'Your assistant didn’t write down this payment, or wrote down another one since.' };
  if (job.state !== 'open' || Date.parse(job.until) <= now)
    return { is: 'stays', words: 'The connection that wrote this payment down has ended. Nothing was opened.' };
  if (of.membership) return { is: 'stays', words: 'This one is for a group. Open it from Your AI.' };
  return { is: 'opens', of };
}
/** Exactly the person it wrote down, and nobody the name may stand for by now. */
export const isThem = (found: Payee | null | Refused, handle: string): found is Payee =>
  !!found && !('refused' in found) && !found.other && !found.was && !found.noWallet && found.handle.toLowerCase() === handle.toLowerCase();

/** `id`: the job it belongs to. Null: none was asked for. What it answers is why it doesn't open. */
export function usePrepared(id: string | null, opens: (page: Page) => void): string | null {
  const { pay, person } = usePlug(),
    keys = useKnown(person?.keys),
    inbox = useLive(keys?.assistant?.now ?? NOT_YET),
    items = useKnown(pay?.items),
    [why, say] = useState<{ of: string; words: string } | null>(null),
    asked = useRef(''),
    go = useRef(opens);
  useEffect(() => {
    go.current = opens;
  });
  useEffect(() => {
    if (!id || !pay || asked.current === id) return;
    const it = preparedOf(id, inbox, items ?? null, Date.now());
    if (it.is === 'wait') return;
    if (it.is === 'stays') return say({ of: id, words: it.words });
    asked.current = id;
    say(null);
    if (it.is === 'went') return go.current({ k: 'paid', id });
    const { handle, amount, note } = it.of,
      no = `@${handle} can’t be confirmed right now, so nothing was opened. Look the name up here yourself.`;
    pay.find(handle).then(
      (to) => {
        if (asked.current !== id) return;
        if (!isThem(to, handle)) return say({ of: id, words: no });
        go.current({ k: 'surepay', draft: { do: 'pay', assistantJob: id, to, amount, ...(note ? { note } : {}), opened: Date.now() } });
      },
      () => say({ of: id, words: no }),
    );
  }, [id, pay, inbox, items]);
  return why && why.of === id ? why.words : null;
}
