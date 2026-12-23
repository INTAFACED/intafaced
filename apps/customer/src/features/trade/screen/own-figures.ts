import { UNKNOWN } from '../../../data/format';
import { usePreferences } from '../../../shared/preferences';

export type OwnFigure = (figure: string) => string;
export const asWritten: OwnFigure = (figure) => figure;
const masked: OwnFigure = (figure) => (figure === UNKNOWN ? figure : '••••');

export function useOwnFigures(): { hidden: boolean; own: OwnFigure } {
  const { hideBalances: hidden } = usePreferences();
  return { hidden, own: hidden ? masked : asWritten };
}
