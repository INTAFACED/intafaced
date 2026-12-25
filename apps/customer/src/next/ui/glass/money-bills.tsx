/**
 * Quiet Night-look upcoming bills pane on Money (next 45 days).
 * Empty by default for every account: a person enters only the real bills they want guarded while trading.
 */
import { useState, type JSX } from 'react';
import { cmp, isDec } from '../../base/dec.ts';
import type { Bill } from '../../plug.ts';
import { cash, useKnown, usePlug } from '../columns/kit.tsx';
import { plainly } from '../columns/number.ts';
import { Pane } from './pool.tsx';

const DAY_MS = 86_400_000;

function daysLeft(b: Bill): number {
  if (b.dueAt !== undefined && Number.isFinite(b.dueAt)) {
    return Math.ceil((b.dueAt - Date.now()) / DAY_MS);
  }
  return Math.trunc(b.dueDays);
}

function dueLabel(left: number): string {
  if (left < 0) return 'overdue';
  if (left === 0) return 'due today';
  if (left === 1) return 'due tomorrow';
  return `in ${left}d`;
}

export function BillsPane(): JSX.Element | null {
  const plug = usePlug();
  const who = useKnown(plug.who);
  const bills = useKnown(plug.bills);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [days, setDays] = useState('7');
  const [error, setError] = useState<string | null>(null);

  if (!plug.bills || plug.mode === 'watching') return null;
  const list = bills ?? [];

  const save = (): void => {
    if (!who || who.as !== 'person') {
      setError('Sign in before saving a bill.');
      return;
    }
    const cleanName = name.trim();
    const stripped = amount.trim().replace(/^\$\s*/, '');
    const cleanAmount = plainly(stripped);
    const trimmedDays = days.trim();
    const cleanDays = /^\d+$/.test(trimmedDays) ? Number(trimmedDays) : Number.NaN;
    if (!cleanName) {
      setError('Enter a name for this bill.');
      return;
    }
    if (!isDec(cleanAmount) || cmp(cleanAmount, '0') <= 0) {
      setError('Enter an amount above zero.');
      return;
    }
    if (!Number.isFinite(cleanDays) || cleanDays < 0 || cleanDays > 45) {
      setError('Due days must be between 0 and 45.');
      return;
    }
    const dueAt = Date.now() + cleanDays * DAY_MS;
    const beforeCount = list.length;
    plug.bills!.set([
      ...list,
      {
        id: '',
        name: cleanName,
        amount: cleanAmount,
        dueAt,
        dueDays: cleanDays,
      },
    ]);
    const afterRead = plug.bills!.read();
    const saved = (afterRead.is === 'known' || afterRead.is === 'old') && afterRead.value.length > beforeCount;
    if (!saved) {
      setError('Your account is still loading. Try saving again in a moment.');
      return;
    }
    setName('');
    setAmount('');
    setDays('7');
    setError(null);
    setAdding(false);
  };

  const toggleLock = (id: string): void => {
    plug.bills!.set(list.map((b) => (b.id === id ? { ...b, locked: !b.locked } : b)));
  };

  const remove = (id: string): void => {
    plug.bills!.set(list.filter((b) => b.id !== id));
  };

  return (
    <Pane className="m-bills" label="Upcoming bills">
      <div className="mb-head">
        <h3>Upcoming bills</h3>
        <button
          type="button"
          className="mb-add"
          onClick={() => {
            setAdding((v) => !v);
            setError(null);
          }}
        >
          {adding ? 'Cancel' : '+ Add bill'}
        </button>
      </div>
      {adding ? (
        <form
          className="mb-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label className="mb-field">
            <span>Bill</span>
            <input type="text" value={name} placeholder="Rent on the 1st" maxLength={40} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="mb-pair">
            <label className="mb-field">
              <span>Amount ($)</span>
              <input type="text" inputMode="decimal" value={amount} placeholder="2500" onChange={(e) => setAmount(e.target.value)} />
            </label>
            <label className="mb-field">
              <span>Due in (days)</span>
              <input type="number" min={0} max={45} value={days} onChange={(e) => setDays(e.target.value)} />
            </label>
          </div>
          {error ? (
            <p className="mb-err" role="status">
              {error}
            </p>
          ) : null}
          <button type="submit" className="mb-save">
            Guard while trading
          </button>
        </form>
      ) : list.length === 0 ? (
        <p className="mb-empty">Add bills due in the next 45 days so orders warn before putting them short.</p>
      ) : (
        <ul className="mb-list">
          {list.map((b) => {
            const left = daysLeft(b);
            return (
              <li key={b.id} className={`mb-row${b.locked ? ' locked' : ''}`}>
                <span className="mb-name">
                  <b>{b.name}</b>
                  <small>{dueLabel(left)}</small>
                </span>
                <span className="mb-amt">{cash(b.amount)}</span>
                <button
                  type="button"
                  className="mb-act"
                  aria-label={b.locked ? `Count ${b.name} while trading` : `Set ${b.name} aside`}
                  onClick={() => toggleLock(b.id)}
                  title={b.locked ? 'Already covered outside trading' : 'Counted when checking new orders'}
                >
                  {b.locked ? 'Aside' : 'Guarded'}
                </button>
                <button type="button" className="mb-del" aria-label={`Remove ${b.name}`} onClick={() => remove(b.id)}>
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Pane>
  );
}
