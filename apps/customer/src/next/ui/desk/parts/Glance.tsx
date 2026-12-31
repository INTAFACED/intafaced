import { useState } from 'react';
import type { Example, Glance, Live } from '../../../plug';
import { dollars } from '../../../base/dollars';
import { Icon, State, useFeed, useShell, val } from '../core';
import './glance.css';

/** The list can finish loading just as a person presses an account.
 * Hold the displayed choices through the click or keyboard selection. */
export function Accounts({
  feed,
  examples,
  busy,
  look,
}: {
  feed: Live<readonly Example[]>;
  examples: readonly Example[];
  busy: boolean;
  look: (address: string) => void;
}) {
  const s = useFeed(feed),
    now = val(s) ?? examples;
  const [held, set] = useState<readonly Example[] | null>(null);
  const rows = held ?? now;
  return (
    <div
      onPointerEnter={() => set(now)}
      onPointerLeave={(e) => {
        if (!e.currentTarget.matches(':focus-within')) set(null);
      }}
      onFocus={() => set((prev) => prev ?? now)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) set(null);
      }}
    >
      {rows.map((e) => (
        <button className="spread" key={e.address} disabled={busy} onClick={() => look(e.address)}>
          {e.name}
          <Icon name="arrow" size={13} />
        </button>
      ))}
      {!rows.length && <State of={s} />}
    </div>
  );
}

export function AccountGlance({ feed }: { feed: Live<readonly Glance[]> }) {
  const s = useFeed(feed),
    { go } = useShell(),
    rows = val(s);
  if (!rows?.length) return null;
  return (
    <section className="accountGlance">
      <div className="spread">
        <b>Account</b>
        <State of={s} />
      </div>
      {rows.map((r) =>
        r.market ? (
          <button type="button" key={r.id} onClick={() => go('desk', r.market!)}>
            <span>{dollars(r.words)}</span>
            <Icon name="arrow" size={12} />
          </button>
        ) : (
          <p key={r.id} className={r.state === 'unknown' ? 'muted' : ''}>
            {dollars(r.words)}
          </p>
        ),
      )}
    </section>
  );
}
