import { useState, useRef, useEffect, useSyncExternalStore } from 'react';
import type { CardPart, Metal, PocketCard, NewCard } from '../../../plug/rooms/card.ts';
import type { ScreenProps } from '../screen.ts';
import { Finish, names, metal } from './metal.tsx';
import { Activity } from './activity.tsx';
import './card.css';

type Props = ScreenProps<CardPart>;
export function Cards(props: Props) {
  const { owner } = props.engine;
  const user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  if (!user)
    return (
      <div className="pc-inner">
        <h2>A card for each part of life</h2>
        <p>Set a spending limit and choose where each card works.</p>
        <button type="button" onClick={props.door}>
          Sign in
        </button>
      </div>
    );
  return <Collection key={user} {...props} />;
}
function Collection({ engine, to, at }: Props) {
  const [all, set] = useState<readonly PocketCard[] | null>(null),
    [message, say] = useState(''),
    [busy, hold] = useState(false),
    [round, reload] = useState(0);
  const working = useRef(false);
  useEffect(() => {
    let gone = false;
    void engine
      .list()
      .then((list) => {
        if (!gone) set(list);
      })
      .catch(() => {
        if (!gone) say('Couldn’t read your cards. Try again.');
      });
    return () => {
      gone = true;
    };
  }, [engine, round]);
  async function run(action: () => Promise<string>) {
    if (working.current) return;
    working.current = true;
    hold(true);
    say('');
    try {
      const next = await action();
      set(await engine.list());
      to(next);
    } catch (error) {
      say(error instanceof Error ? error.message : 'Check your cards before trying again.');
      reload((n) => n + 1);
    } finally {
      working.current = false;
      hold(false);
    }
  }
  const available = all?.filter((c) => c.status !== 'closed') ?? [];
  const card = all?.find((c) => c.id === at || at === 'lost/' + c.id) ?? available[0] ?? all?.[0];
  const old = all?.find((c) => at === 'replace/' + c.id && c.status === 'closed' && !c.replacedByCardId);
  const creating = at === 'new' || !!old || !card;
  const design = metal(card?.designId ?? null);
  return (
    <div className="pc-inner">
      {message ? (
        <div className="pc-error" role="alert">
          {message}{' '}
          <button
            type="button"
            onClick={() => {
              say('');
              reload((n) => n + 1);
            }}
          >
            Refresh
          </button>
        </div>
      ) : null}
      {!all ? (
        message ? null : (
          <p>Reading your cards…</p>
        )
      ) : creating ? (
        <Create
          key={at}
          engine={engine}
          first={!all.length}
          old={old}
          busy={busy}
          start={(draft) => void run(() => engine.issue(draft))}
          back={() => to('')}
        />
      ) : (
        <>
          <div className="pc-layout">
            <div className="pc-stack">
              <div className="pc-line">
                <h2>{card.purpose ?? 'Everyday'}</h2>
                <button type="button" onClick={() => to('new')}>
                  + New card
                </button>
              </div>
              <Finish key={design} engine={engine} design={design} card={card} />
              <div className="pc-line">
                <span>{names[design]}</span>
                <span>
                  {card.status === 'active'
                    ? 'Active'
                    : card.status === 'frozen'
                      ? 'Frozen'
                      : card.status === 'closed'
                        ? 'Closed'
                        : 'Inactive'}
                </span>
              </div>
              {all.length > 1 ? (
                <label>
                  Choose a card
                  <select value={card.id} onChange={(e) => to(e.target.value)}>
                    {all.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.purpose ?? 'Everyday'} · {c.panTail} · {c.status}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
            <div className="pc-stack">
              <h3>Where it works</h3>
              <div className="pc-line">
                <span>Per purchase</span>
                <b>{card.perAuthorizationLimit} USDC</b>
              </div>
              <div className="pc-line">
                <span>Shop</span>
                <b>{card.onlyMerchant ?? 'Any shop'}</b>
              </div>
              {card.onlyCategory ? (
                <div className="pc-line">
                  <span>Shop category</span>
                  <b>{card.onlyCategory}</b>
                </div>
              ) : null}
              <p>Only Spending pays. This card can’t take money from trades or pay a real shop.</p>
              {card.status === 'active' || card.status === 'frozen' ? (
                <button
                  type="button"
                  className="pc-main"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await engine.change(card.id, card.status === 'active' ? 'frozen' : 'active');
                      return card.id;
                    })
                  }
                >
                  {card.status === 'active' ? 'Freeze card' : 'Unfreeze card'}
                </button>
              ) : null}
              {card.status === 'frozen' && at === 'lost/' + card.id ? (
                <>
                  <p>Closing this card is permanent. Purchases already approved can still clear.</p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await engine.change(card.id, 'closed');
                        return 'replace/' + card.id;
                      })
                    }
                  >
                    Close and choose a replacement
                  </button>
                  <button type="button" onClick={() => to(card.id)}>
                    Keep frozen
                  </button>
                </>
              ) : card.status === 'frozen' ? (
                <button type="button" disabled={busy} onClick={() => to('lost/' + card.id)}>
                  I lost this card
                </button>
              ) : null}
              {card.status === 'closed' && !card.replacedByCardId ? (
                <button type="button" onClick={() => to('replace/' + card.id)}>
                  Replace lost card
                </button>
              ) : null}
              {card.status === 'frozen' ? <small>Purchases already approved can still clear.</small> : null}
            </div>
          </div>
          <Activity engine={engine} key={card.id} cardId={card.id} />
        </>
      )}
    </div>
  );
}
interface CreateProps {
  engine: CardPart;
  first: boolean;
  old: PocketCard | undefined;
  busy: boolean;
  start(draft: NewCard): void;
  back(): void;
}
function Create({ engine, first, old, busy, start, back }: CreateProps) {
  const [id] = useState(() => crypto.randomUUID());
  const [design, choose] = useState<Metal>(metal(old?.designId ?? null)),
    [purpose, name] = useState(old?.purpose ?? (first ? 'Everyday' : '')),
    [limit, cap] = useState(old?.perAuthorizationLimit ?? ''),
    [shop, restrict] = useState(old?.onlyMerchant ?? ''),
    [mcc, category] = useState(old?.onlyCategory ?? '');
  const valid = purpose.trim() && /^(?:0|[1-9]\d{0,10})(?:\.\d{1,2})?$/.test(limit) && /[1-9]/.test(limit) && (!mcc || /^\d{4}$/.test(mcc));
  return (
    <form
      className="pc-layout"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid)
          start({
            cardId: id,
            designId: design,
            purpose: purpose.trim(),
            perAuthorizationLimit: limit,
            ...(shop.trim() ? { onlyMerchant: shop.trim() } : {}),
            ...(mcc ? { onlyCategory: mcc } : {}),
            ...(old ? { replacesCardId: old.id } : {}),
          });
      }}
    >
      <div className="pc-stack">
        <h2>{first ? 'Your first card' : old ? 'Replace lost card' : 'New card'}</h2>
        <Finish key={design} engine={engine} design={design} />
        {first ? (
          <span>{names.dragon}</span>
        ) : (
          <label>
            Finish
            <select value={design} onChange={(e) => choose(metal(e.target.value))}>
              {Object.entries(names).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <p>Only Spending pays. This card can’t take money from trades or pay a real shop.</p>
      </div>
      <div className="pc-stack">
        <label>
          Card name
          <input value={purpose} onChange={(e) => name(e.target.value)} maxLength={48} placeholder="Groceries" required />
        </label>
        <label>
          Maximum per purchase · USDC
          <input value={limit} onChange={(e) => cap(e.target.value)} inputMode="decimal" placeholder="0.00" required />
        </label>
        <label>
          Only this shop
          <input value={shop} onChange={(e) => restrict(e.target.value)} maxLength={96} placeholder="Any shop" />
        </label>
        <label>
          Only this shop category
          <input
            value={mcc}
            onChange={(e) => category(e.target.value)}
            maxLength={4}
            inputMode="numeric"
            placeholder="Any category · four digits"
          />
        </label>
        <small>The shop name must match the receipt exactly.</small>
        <button className="pc-main" disabled={!valid || busy} type="submit">
          {busy ? 'Checking…' : 'Create card'}
        </button>
        {first ? null : (
          <button type="button" disabled={busy} onClick={back}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
