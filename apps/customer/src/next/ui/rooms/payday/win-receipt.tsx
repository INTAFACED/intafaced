import { useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { add, apportion, cmp } from '../../../base/dec.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import { veil } from '../../../base/veil.ts';
import type { Live } from '../../../plug.ts';
import type { Money } from '../../../plug/money.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import type { SpendPart } from '../../../plug/spend.ts';
import { Sign } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { lastFriday, paidFor, walletPocket, type Story } from './paid-for.ts';
import { sentence, drawSentence } from './win-picture.ts';
import './win.css';

type Room = { money: Money; spend: SpendPart | undefined; open: (id: string) => void };
export default function Receipt({ plan, ...room }: Room & { plan: Live<PaydayPlan> }): JSX.Element | null {
  const read = useLive(plan);
  const covered = useSyncExternalStore(veil.watch, veil.on);
  if (covered || read.is !== 'known') return null;
  const week = lastFriday(read.value);
  if (!week || Date.now() >= week.to + 7 * 86400000) return null;
  return <Week {...room} plan={read.value} lookup={week.lookup} from={week.from} to={week.to} />;
}

function Week({
  money,
  spend,
  plan,
  lookup,
  from,
  to,
  open,
}: Room & { plan: PaydayPlan; lookup: string; from: number; to: number }): JSX.Element | null {
  // The sending browser uses its local id. Activity resolves both names of that same withdrawal.
  const receipt = useLive(money.move(lookup));
  const account = useLive(money.places);
  const moves = useLive(money.moves);
  const history = useLive(money.activity({ from, to }));
  const gaps = useLive(money.gaps);
  // All that moved dollars of the own wallet since that Friday, and what it can pay now.
  const since = useLive(money.activity({ from: to, what: 'money' }));
  const pays = useLive(spend?.now ?? NOT_YET);
  if (
    receipt.is !== 'known' ||
    !receipt.value ||
    !('value' in account) ||
    moves.is !== 'known' ||
    history.is !== 'known' ||
    !('value' in gaps)
  )
    return null;
  const into = receipt.value.to.where;
  if (gaps.value.some((g) => g.where === into)) return null;
  const place = account.value.find((p) => p.where === into && !p.aside);
  const pocket =
    into !== 'wallet' ? place : since.is === 'known' && pays.is === 'known' ? walletPocket(place, pays.value, since.value) : null;
  const { sums, coming } = history.value;
  if (!pocket || !sums || coming?.length) return null;
  const story = paidFor(plan, moves.value, pocket, sums, receipt.value.id);
  return story ? <Proof key={story.deposit} story={story} open={open} /> : null;
}

function Proof({ story, open }: { story: Story; open: Room['open'] }): JSX.Element {
  const spend = story.lines.reduce((sum, l) => add(sum, l.part), '0');
  const reserve = story.held.reduce((sum, l) => add(sum, l.part), '0');
  const parts = apportion([spend, reserve, story.free], 1000);
  const save = useRef<HTMLDivElement>(null);
  const [share, show] = useState(false);
  const [amounts, include] = useState(false);
  const [image, preview] = useState<{ words: string; url: string } | null>(null);
  useLayoutEffect(() => {
    if (share) save.current?.scrollIntoView?.({ block: 'center', behavior: 'instant' });
  }, [share]);
  const words = sentence(story.lines, amounts);
  const picture = share && image?.words === words ? image.url : null;
  const prepare = (withAmount: boolean) => {
    const text = sentence(story.lines, withAmount);
    include(withAmount);
    preview({ words: text, url: drawSentence(text) });
    show(true);
  };
  return (
    <details
      className="pd-win"
      onToggle={(e) => {
        if (e.currentTarget.open) e.currentTarget.scrollIntoView?.({ block: 'center', behavior: 'instant' });
        else show(false);
      }}
    >
      <summary>
        <span>What this win paid for</span>
        <span>{sentence(story.lines, false)}</span>
        <Sign of="go" />
      </summary>
      <div className="pd-proof">
        <div className="pd-win-bar" aria-hidden="true">
          {parts?.map((weight, i) => (
            <i key={['spent', 'held', 'free'][i]} style={{ flex: weight.toString() }} />
          ))}
        </div>
        <button type="button" onClick={() => open(story.deposit)}>
          <span>{story.into === 'wallet' ? 'Friday, into your wallet' : 'Friday, into Spending'}</span>
          <b>{cash(story.payday)}</b>
          <Sign of="go" />
        </button>
        {story.lines.map((line) => (
          <button type="button" key={line.id} onClick={() => open(line.id)}>
            <span>
              Spent · <bdi>{line.title}</bdi>
              {cmp(line.part, line.amount) < 0 ? <small>Part of {cash(line.amount)}</small> : null}
            </span>
            <b>{cash(line.part)}</b>
            <Sign of="go" />
          </button>
        ))}
        {story.held.map((line) => (
          <button type="button" key={line.id} onClick={() => open(line.id)}>
            <span>
              Set aside · <bdi>{line.title}</bdi>
            </span>
            <b>{cash(line.part)}</b>
            <Sign of="go" />
          </button>
        ))}
        <div className="pd-win-left">
          <span>{story.into === 'wallet' ? 'In your wallet now' : 'Free in Spending now'}</span>
          <strong>{cash(story.free)}</strong>
        </div>
        <p>Older dollars are spent first.</p>
        <button type="button" className="pd-win-picture" aria-expanded={share} onClick={() => (share ? show(false) : prepare(false))}>
          {share ? 'Close picture' : 'Share as a picture'}
        </button>
        {share ? (
          <div className="pd-win-save" ref={save}>
            {picture ? <img src={picture} alt={words} /> : <p role="status">The picture changed or couldn’t be drawn.</p>}
            <label>
              <input type="checkbox" checked={amounts} onChange={(e) => prepare(e.target.checked)} /> Include the amount paid
            </label>
            <p>Only this sentence. Nothing is uploaded.</p>
            {picture ? (
              <a href={picture} download="friday.png">
                Save picture
              </a>
            ) : (
              <button type="button" onClick={() => prepare(false)}>
                Refresh picture
              </button>
            )}
          </div>
        ) : null}
      </div>
    </details>
  );
}
