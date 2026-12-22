export const DESK_OUTLINE_KEY = 'intafaced.trade.desk.outline.v1';

const LOOK = ['backgroundColor', 'backgroundImage', 'borderRadius', 'boxShadow'] as const;
type Surface = { box: [x: number, y: number, width: number, height: number]; look: Record<string, string> };
export type DeskOutline = { width: number; height: number; layout: string | null; room: Surface; panels: Surface[] };

function surfaceOf(element: Element): Surface {
  const { x, y, width, height } = element.getBoundingClientRect();
  const drawn = getComputedStyle(element);
  return { box: [x, y, width, height], look: Object.fromEntries(LOOK.map((name) => [name, drawn[name]])) };
}

export function keepDeskOutline(): void {
  const room = document.querySelector('.pd-room');
  const panels = [...document.querySelectorAll('.pd-room .pd-slot[data-panel] .pd-panel')].map(surfaceOf);
  const seen = panels.filter(({ box: [, , width, height] }) => width > 0 && height > 0);
  if (!room || seen.length === 0) return;
  const outline: DeskOutline = {
    width: innerWidth,
    height: innerHeight,
    layout: new URLSearchParams(location.search).get('layout'),
    room: surfaceOf(room),
    panels: seen,
  };
  try {
    localStorage.setItem(DESK_OUTLINE_KEY, JSON.stringify(outline));
  } catch {
    return;
  }
}
