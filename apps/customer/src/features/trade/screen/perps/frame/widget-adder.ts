import type { DeskLinkContext, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { addWidget, joinNew, newPanel, onDesk, onlyOnce, type NewPanel, type Widget } from '../../summit/desk-plan';
import { addPanel, addRefusal, orderColour } from '../layouts';
import { measureRoom, placeSomewhere } from '../layouts-room';
import { liftByPointer, type Lift } from './desk-drag';

export type AdderDesk = {
  summit: boolean;
  desk: DeskWorkspaceV2;
  market: DeskLinkContext;
  symbols: readonly string[];
  template: DeskWorkspaceV2 | undefined;
  layout: string;
  oneChart: boolean;
  layer: React.RefObject<HTMLElement | null>;
  show: (next: DeskWorkspaceV2, type: Widget['type']) => void;
};
export type WidgetAdder = ReturnType<typeof widgetAdder>;

export function widgetAdder({ summit, desk, market, symbols, template, layout, oneChart, layer, show }: AdderDesk) {
  const room = () => measureRoom(layer.current?.querySelector<HTMLElement>('.sm-canvas'));
  const from = () => ({ template, layout, room: room() });

  function made(widget: Widget): NewPanel | null {
    if (summit) return newPanel(desk, widget, market, symbols, from());
    const next = addPanel(desk, widget.type, market, oneChart);
    return next === desk ? null : { panel: next.panels.at(-1)!, colour: orderColour(desk), home: false };
  }

  return {
    refusal(widget: Widget): 'there' | 'full' | null {
      if (!summit) return addRefusal(desk, widget.type, oneChart);
      if (onlyOnce(widget) && onDesk(desk, widget)) return 'there';
      if (oneChart && widget.type === 'chart' && onDesk(desk, widget)) return 'there';
      const added = made(widget);
      return added && placeSomewhere(desk, added.panel, room(), false) ? null : 'full';
    },
    add(widget: Widget): string | null {
      const next = summit ? addWidget(desk, widget, market, symbols, from()) : addPanel(desk, widget.type, market, oneChart);
      if (next === desk) return null;
      show(next, widget.type);
      return next.panels.at(-1)!.id;
    },
    drag(e: React.PointerEvent<HTMLElement>, widget: Widget, name: string, onLift: () => void) {
      const lift = (): Lift | null => {
        const added = made(widget);
        if (!added || !layer.current) return null;
        const drop = (next: DeskWorkspaceV2) => show(joinNew(next, added, market), widget.type);
        return { room: layer.current, desk, panel: added.panel, name, drop };
      };
      liftByPointer(e, lift, onLift);
    },
  };
}
