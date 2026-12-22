import { useCallback, useState } from 'react';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { EMPTY_DOC, parseDoc, type DrawingDoc } from '../../../charts';
import { drawingsOf, newChartId, withDrawings, type ChartPlace } from './desk-chart-record';
import type { DeskSettingsValue } from './desk-settings';

export const sharesDrawings = (panel: DeskPanel): boolean => panel.type === 'chart' && panel.settings.shareDrawings === true;

const chartIdOf = (panel: DeskPanel): string | null => (typeof panel.settings.chartId === 'string' ? panel.settings.chartId : null);

function groupCharts(desk: DeskWorkspaceV2, panelId: string): DeskPanel[] {
  const colour = desk.links?.members[panelId];
  if (colour === undefined) return [];
  return desk.panels.filter((one) => one.id !== panelId && one.type === 'chart' && desk.links?.members[one.id] === colour);
}

export function drawingPeers(desk: DeskWorkspaceV2, panelId: string): string[] {
  const panel = desk.panels.find((one) => one.id === panelId);
  if (!panel || !sharesDrawings(panel)) return [];
  return groupCharts(desk, panelId)
    .filter(sharesDrawings)
    .flatMap((one) => chartIdOf(one) ?? []);
}

export function withDrawingShare(desk: DeskWorkspaceV2, panelId: string, on: boolean, now = Date.now()): DeskWorkspaceV2 {
  const joined = new Set([panelId, ...groupCharts(desk, panelId).map((one) => one.id)]);
  let made = 0;
  return {
    ...desk,
    panels: desk.panels.map((one) => {
      if (!joined.has(one.id) || one.type !== 'chart') return one;
      const chartId = chartIdOf(one) ?? (on ? newChartId(one.id, now + made++) : null);
      return { ...one, settings: { ...one.settings, shareDrawings: on, ...(chartId === null ? {} : { chartId }) } };
    }),
  };
}

function joined(first: DrawingDoc, second: DrawingDoc): DrawingDoc {
  const drawn = new Set(first.drawings.map((one) => one.id));
  const grouped = new Set(first.groups.map((one) => one.id));
  return {
    ...first,
    drawings: [...first.drawings, ...second.drawings.filter((one) => !drawn.has(one.id))],
    groups: [...first.groups, ...second.groups.filter((one) => !grouped.has(one.id))],
  };
}

export function sharedDrawingsOf(
  value: DeskSettingsValue,
  symbol: string,
  own: string | null,
  peers: readonly string[],
  room: DrawingDoc = EMPTY_DOC,
): DrawingDoc {
  const mine = drawingsOf(value, symbol, own, room);
  return peers.filter((peer) => peer !== own).reduce((doc, peer) => joined(doc, drawingsOf(value, symbol, peer, room)), mine);
}

export function withSharedDrawings(
  value: DeskSettingsValue,
  symbol: string,
  doc: DrawingDoc,
  chart: ChartPlace | undefined,
  peers: readonly string[],
  room: DrawingDoc = EMPTY_DOC,
): DeskSettingsValue {
  const mine = withDrawings(value, symbol, doc, chart, room);
  if (!chart) return mine;
  const live = new Set([...(chart.live ?? []), chart.id, ...peers]);
  return peers.filter((peer) => peer !== chart.id).reduce((next, peer) => withDrawings(next, symbol, doc, { id: peer, live }, room), mine);
}

const textOf = (doc: DrawingDoc | null): string | null => (doc ? JSON.stringify(parseDoc(doc) ?? doc) : null);

export type SharedTurn = { text: string | null; turn: number; sent: readonly string[] };

export function seeShared(seen: SharedTurn, text: string | null, sharing: boolean): SharedTurn {
  if (text === seen.text) return seen;
  const own = text === null ? -1 : seen.sent.indexOf(text);
  if (own >= 0) return { text, turn: seen.turn, sent: seen.sent.slice(own + 1) };
  return { text, turn: sharing && text !== null ? seen.turn + 1 : seen.turn, sent: seen.sent };
}

export function sendShared(seen: SharedTurn, text: string | null): SharedTurn {
  return text === null || text === seen.text ? seen : { ...seen, sent: [...seen.sent, text] };
}

export function useSharedDrawingsTurn(
  doc: DrawingDoc | null,
  sharing: boolean,
): { turn: number; saving: (next: DrawingDoc) => void; unsaved: (next: DrawingDoc) => void } {
  const text = textOf(doc);
  const [held, setHeld] = useState<SharedTurn>({ text, turn: 0, sent: [] });
  const seen = seeShared(held, text, sharing);
  if (seen !== held) setHeld(seen);
  const saving = useCallback((next: DrawingDoc) => setHeld((now) => sendShared(now, textOf(next))), []);
  const unsaved = useCallback((next: DrawingDoc) => {
    const gone = textOf(next);
    setHeld((now) => ({ ...now, sent: now.sent.filter((one) => one !== gone) }));
  }, []);
  return { turn: seen.turn, saving, unsaved };
}
