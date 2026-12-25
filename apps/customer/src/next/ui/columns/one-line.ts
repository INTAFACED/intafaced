/**
 * Home & Phone integration for ONE LINE (`plug.lines`): reads the single winning line behind the off-by-default
 * `one-line` switch and translates its button press into the existing Home/Phone navigation and confirmation pages.
 */
import { isDraft, isMoneyMove, isOpen } from '../../base/one-line.ts';
import { still } from '../../base/still.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { coinOf, idOf, leadsTo, type Page } from './trail.ts';

const NO_LINE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

/** Single winning line for Home or Phone, or `null` when calm, watching, or switched off. */
export function useHomeOneLine(plug: Plug): Line | null {
  const active = Boolean(plug.lines?.on && plug.mode !== 'watching');
  const state = useLive(active && plug.lines ? plug.lines.now : NO_LINE);
  if (!active) return null;
  return 'value' in state ? state.value : null;
}

/**
 * Resolve a `LinePress` to a Home/Phone `Page` when it navigates or opens a confirmation sheet.
 * Returns `null` for `dismiss`, `null`, or `day-limit` (which opens the command line or inline rule confirm).
 */
export function pageForLine(plug: Plug, line: Line): Page | null {
  const press = line.press;
  if (!press) return null;
  if (isDraft(press)) {
    if (press.do === 'protect' && press.stop !== 'keep' && press.stop !== 'none' && press.stop !== 'entry') {
      return leadsTo(plug, press.market, press).page;
    }
    return { k: 'sure', draft: press };
  }
  if (isMoneyMove(press)) return { k: 'suremoney', draft: press };
  if (isOpen(press)) {
    switch (press.open) {
      case 'safe-money':
        return { k: 'money' };
      case 'money':
        return press.part === 'add'
          ? { k: 'add' }
          : press.part === 'withdraw'
            ? { k: 'shift', from: 'trading', to: 'wallet' }
            : { k: 'money' };
      case 'desk':
        return coinOf(plug, press.market);
      case 'stop':
        return { k: 'exit', id: idOf(plug, press.market), market: press.market, what: 'stop', ...(press.at ? { at: press.at } : {}) };
      case 'walk':
        return { k: 'next' };
      case 'day-limit':
      case 'dismiss':
        return null;
    }
  }
  return null;
}
