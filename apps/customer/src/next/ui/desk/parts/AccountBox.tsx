/** The account on the desk: what it holds and what can be done with it. It opens on a press, so it comes once the desk stands. */
import { Accounts, AccountGlance } from './public-accounts';
import { ShutWallet, useShut } from '../../columns/shut.tsx';
import { Simulated } from '../../columns/simulated.tsx';
import { useState } from 'react';
import { Buffered, cash, gets, Cash, Icon, inTrading, Pair, useFeed, usePlug, useShell, val } from '../core';
import { useKeyOf } from '../key-of';
import { GuestDoor, useVisits } from './TakeOver';
import { Card } from '../card';
import { useLook } from '../look-up';
import { wholeMissingSays, wholeOf } from '../../../base/aside';
import { accountWord } from '../../../base/borrowed';
import { chosenName } from '../../../base/named';

export function AccountBox() {
  const p = usePlug(),
    s = useFeed(p.account),
    a = val(s),
    lies = a && inTrading(a),
    { go, popup, connected, out } = useShell(),
    name = val(useFeed(p.who))?.name,
    visits = useVisits(),
    keyOf = useKeyOf(),
    shut = useShut(p);
  const { look, busy, message } = useLook(),
    [address, type] = useState('');
  return (
    <Card title={p.borrowed ? accountWord(p.borrowed.address) : 'Trading account'}>
      {visits ? (
        <GuestDoor says="No account open. Prices, charts and books here are live." />
      ) : (
        <>
          {shut && <ShutWallet next={shut} press="" />}
          {(a || !shut) && (
            <Buffered of={s}>
              {a && (
                <>
                  <h2>{lies!.all === null ? '…' : cash(lies!.all)}</h2>
                  <Simulated plug={p} as="small" />
                  {lies!.parts.map(({ name, of, cents }) => (
                    <Pair key={name} name={name}>
                      <Cash of={of} says={cents} />
                    </Pair>
                  ))}
                  <Pair name="Available">{gets(wholeOf(a).free)}</Pair>
                  <Pair name="Margin used">{cash(wholeOf(a).marginUsed)}</Pair>
                  <Pair name="Unrealized PnL">{cash(a.openProfit, true)}</Pair>
                  {!a.unread?.includes('withdrawable') && <Pair name="Withdrawable">{gets(a.withdrawable)}</Pair>}
                  {wholeMissingSays(a, cash) && <p className="warn">{wholeMissingSays(a, cash)}</p>}
                </>
              )}
            </Buffered>
          )}
        </>
      )}
      {p.mode === 'watching' && p.glance && <AccountGlance feed={p.glance} />}
      {p.mode !== 'watching' && connected && !visits && (
        <>
          <button className="primary" onClick={() => go('money')}>
            Money and activity
          </button>
          <div className="moneyLines">
            <button className="spread" title={'Withdraw' + keyOf('Withdraw')} onClick={() => go('money', undefined, 'withdraw')}>
              Withdraw
              <Icon name="arrow" size={13} />
            </button>
            <button className="spread" title={'Send' + keyOf('Send')} onClick={() => go('money', undefined, 'send')}>
              Send
              <Icon name="arrow" size={13} />
            </button>
          </div>
        </>
      )}
      <button onClick={() => popup('risk')}>What can hurt me?</button>
      {p.real && !p.borrowed && (
        <button className="spread" onClick={() => popup('real')}>
          What my real trades made and lost
          <Icon name="arrow" size={13} />
        </button>
      )}
      {p.look && !p.borrowed && (
        <div className="facts publicAccounts">
          <b>Public positions · View only</b>
          <form
            className="field"
            onSubmit={(e) => {
              e.preventDefault();
              if (address.trim()) void look(address.trim());
            }}
          >
            <input
              placeholder="Public address"
              aria-label="Public address"
              autoComplete="off"
              spellCheck={false}
              value={address}
              onChange={(e) => type(e.target.value)}
            />
            <button disabled={!address.trim() || busy}>View</button>
          </form>
          {p.toWatch ? (
            <Accounts feed={p.toWatch} examples={p.examples ?? []} busy={busy} look={look} />
          ) : (
            p.examples?.map((e) => (
              <button className="spread" key={e.name} disabled={busy} onClick={() => void look(e.address)}>
                {e.name}
                <Icon name="arrow" size={13} />
              </button>
            ))
          )}
          {busy && <span role="status">Loading account…</span>}
          {message && (
            <p role="alert" className="warn">
              {message}
            </p>
          )}
          {p.mode === 'watching' && (
            <button className="minor" onClick={() => void look(null)}>
              Leave view
            </button>
          )}
        </div>
      )}
      {out && (
        <div className="facts">
          <div className="spread">
            {chosenName(name) ?? 'Your account'}
            <button className="signOut" onClick={out}>
              Sign out
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
