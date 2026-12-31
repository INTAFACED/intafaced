import { useState } from 'react';
import type { MarketsPart, List, ListChange } from '../../../plug/markets';
import { Card } from '../card';
import { base, called, Buffered, Icon, Tool, useFeed, usePlug, useShell, val } from '../core';
import './lists.css';

/** A list file is a column of public market IDs, never the account. Import only known IDs. */
export function Lists({ daily }: { daily: MarketsPart }) {
  const s = useFeed(daily.lists),
    lists = val(s),
    [chosen, choose] = useState('');
  const [message, say] = useState(''),
    [busy, setBusy] = useState(false),
    [name, type] = useState('');
  const [remove, ask] = useState(false);
  const mkts = useFeed(usePlug().markets),
    { market } = useShell();
  const current = lists?.find((l) => l.id === chosen) ?? lists?.[0];
  function select(l: List) {
    choose(l.id);
    ask(false);
    say('');
    type('');
  }
  async function update(action: 'change' | 'create' | 'delete', change?: ListChange) {
    if (busy || !current) return;
    setBusy(true);
    say('');
    try {
      const result = await (action === 'change'
        ? daily.lists.change(current.id, change!)
        : action === 'delete'
          ? daily.lists.drop(current.id)
          : daily.lists.make(name.trim(), change?.add));
      if ('refused' in result) say(result.words);
      else if ('id' in result) select(result);
      else if (action === 'delete' && lists?.[0]) select(lists[0]);
      else type('');
    } catch {
      say('Couldn’t save. Check your connection.');
    } finally {
      setBusy(false);
    }
  }
  async function importFile(file?: File) {
    if (!file) return;
    if (file.size > 64000) {
      say('Choose a smaller list.');
      return;
    }
    try {
      const ids = [...new Set((await file.text()).trim().split(/[\s,]+/))];
      const wrong = ids.filter((id) => !val(mkts)?.some((m) => m.id === id));
      if (wrong.length) {
        say('Some markets weren’t found: ' + wrong.slice(0, 3).join(', ') + '. Use market names from an exported list.');
        return;
      }
      await update('change', { add: ids });
    } catch {
      say('Choose a text file of market names.');
    }
  }
  return (
    <Card title="Watchlists">
      <Buffered of={s}>
        {current && (
          <>
            <div className="spread">
              <select aria-label="Edit watchlist" value={current.id} onChange={(e) => select(lists!.find((x) => x.id === e.target.value)!)}>
                {lists?.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
              <button disabled={busy || current.markets.includes(market)} onClick={() => update('change', { add: [market] })}>
                <Icon name="plus" size={12} />
                Add {base(market)}
              </button>
            </div>
            <div className="listEdit scroll">
              {current.markets.map((id, i) => {
                const move = (by: number) => {
                  const order = [...current.markets];
                  order.splice(i, 1);
                  order.splice(i + by, 0, id);
                  void update('change', { order });
                };
                return (
                  <div className="spread" key={id}>
                    <span>{called(id)}</span>
                    <i className="grow" />
                    {i > 0 && <Tool name="up" label={'Move ' + called(id) + ' up'} click={() => move(-1)} />}
                    {i < current.markets.length - 1 && <Tool name="down" label={'Move ' + called(id) + ' down'} click={() => move(1)} />}
                    <Tool name="close" label={'Remove ' + called(id)} click={() => update('change', { remove: [id] })} />
                  </div>
                );
              })}
            </div>
            <div className="spread">
              <label className="importList">
                Import
                <input
                  type="file"
                  accept=".txt,.csv"
                  onChange={(e) => {
                    void importFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <a download="watchlist.txt" href={'data:text/plain;charset=utf-8,' + encodeURIComponent(current.markets.join('\n'))}>
                Export
              </a>
              {current !== lists?.[0] && (
                <button className="dangerAction" disabled={busy} onClick={() => (remove ? update('delete') : ask(true))}>
                  {remove ? 'Confirm removal' : 'Remove list'}
                </button>
              )}
            </div>
            <div className="field">
              <input placeholder="List name" aria-label="List name" value={name} onChange={(e) => type(e.target.value)} maxLength={38} />
              <button disabled={!name.trim() || busy} onClick={() => update('change', { name: name.trim() })}>
                Rename
              </button>
              <button disabled={!name.trim() || busy} onClick={() => update('create')}>
                New list
              </button>
            </div>
            {message && (
              <p className="warn" role="alert">
                {message}
              </p>
            )}
          </>
        )}
      </Buffered>
    </Card>
  );
}
