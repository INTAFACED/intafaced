import { HELD } from '../../base/keys';

/** What each key of the desk does. An action that came later stands last. */
export const defaults: Record<string, string> = {
  'Buy at market': 'B',
  'Sell at market': 'S',
  'Buy at limit': 'Shift+B',
  'Sell at limit': 'Shift+S',
  'Focus size': 'Shift+Q',
  'Close market': 'F',
  'Close half': 'Shift+H',
  'Reverse position': 'Shift+R',
  'Close all': 'Shift+F',
  'Move stop': 'M',
  'Stop to entry with fees': 'E',
  'Cancel market orders': 'X',
  'Cancel all orders': 'Shift+X',
  Ladder: 'Shift+L',
  'Leverage and margin': 'L',
  'Edit margin': 'Shift+M',
  Withdraw: 'W',
  Send: 'Shift+W',
  Settings: ',',
  Shortcuts: HELD + '/',
  ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['Size ' + (i + 1) * 10 + '%', String(i + 1)])),
  'All stops to entry': 'Shift+E',
};
/** The person's own keys. One they gave to something else before an action came keeps doing that, and the new action has none until they pick one. */
export function keysOf(saved: Readonly<Record<string, string>>): Record<string, string> {
  const taken = new Set(Object.values(saved));
  return {
    ...Object.fromEntries(Object.entries(defaults).map(([action, key]) => [action, taken.has(key) ? '' : key])),
    ...saved,
  };
}
export function shortcut(e: KeyboardEvent) {
  if (e.isComposing || ['Shift', 'Alt', 'Meta', 'Control'].includes(e.key)) return '';
  return (e.metaKey || e.ctrlKey ? HELD : '') + (e.shiftKey ? 'Shift+' : '') + (e.altKey ? 'Alt+' : '') + e.key.toUpperCase();
}
