import { LOSS_LEVERAGE } from '../../../base/loss.ts';
import { useStored } from '../core';
import { Switch, Leverage } from '../look';

const defaults = {
  kind: 'market' as 'market' | 'limit',
  leverage: LOSS_LEVERAGE,
  sizes: [10, 25, 50, 100],
  sounds: false,
};
export const useTicketOptions = () => useStored('order-preferences', defaults);
const same = (now: typeof defaults): boolean =>
  now.kind === defaults.kind &&
  now.leverage === defaults.leverage &&
  now.sounds === defaults.sounds &&
  now.sizes.join() === defaults.sizes.join();

export function TicketOptions() {
  const [options, set] = useTicketOptions();
  return (
    <div className="facts ticketPreferences">
      <b>Order defaults</b>
      <label className="spread">
        Order type
        <select value={options.kind} onChange={(e) => set({ ...options, kind: e.target.value as typeof options.kind })}>
          <option value="market">Market</option>
          <option value="limit">Limit</option>
        </select>
      </label>
      <Leverage
        name="Default leverage"
        value={options.leverage}
        change={(leverage) => set({ ...options, leverage })}
        choices={[1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 40, 50]}
      />
      <small>Open positions keep their leverage.</small>
      <div className="spread sizeButtons">
        Sizes
        <span>
          {options.sizes.map((value, i) => (
            <select
              key={i}
              value={value}
              aria-label={'Size button ' + (i + 1)}
              onChange={(e) => set({ ...options, sizes: options.sizes.map((n, j) => (j === i ? Number(e.target.value) : n)) })}
            >
              {[1, 2, 5, 10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100].map((n) => (
                <option key={n} value={n} disabled={n !== value && options.sizes.includes(n)}>
                  {n}%
                </option>
              ))}
            </select>
          ))}
        </span>
      </div>
      <Switch
        label="Fill and refusal sounds"
        on={options.sounds}
        change={(sounds) => {
          if (sounds) chime('fill');
          set({ ...options, sounds });
        }}
      />
      {/* Dark while there is nothing to bring back: a press that changes nothing looks broken. */}
      <button className="minor" disabled={same(options)} onClick={() => set(defaults)}>
        Reset defaults
      </button>
    </div>
  );
}

// Never ask for audio permission during a trade. The switch unlocks sound.
let audio: AudioContext | undefined;
export function chime(kind: 'fill' | 'refused') {
  try {
    const a = (audio ??= new AudioContext());
    if (a.state === 'suspended') void a.resume().catch(() => {});
    const note = a.createOscillator(),
      volume = a.createGain(),
      now = a.currentTime;
    note.frequency.value = kind === 'fill' ? 660 : 330;
    note.frequency.exponentialRampToValueAtTime(kind === 'fill' ? 880 : 247, now + 0.08);
    volume.gain.setValueAtTime(0.0001, now);
    volume.gain.exponentialRampToValueAtTime(0.035, now + 0.012);
    volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    note.connect(volume).connect(a.destination);
    note.start(now);
    note.stop(now + 0.2);
  } catch {
    /* Audio is optional. */
  }
}
