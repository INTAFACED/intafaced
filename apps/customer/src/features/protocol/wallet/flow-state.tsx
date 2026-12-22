import { RefusalBox, type RoomState } from '@intafaced/ui/lit/templates';
import type { FlowState } from './FlowDesk';

export function flowState(state: RoomState): FlowState {
  if (state.kind === 'refused') return { refused: <RefusalBox refusal={state.refusal} /> };
  if (state.kind === 'loading') return { loading: true };
  return state.kind === 'ready' && state.partial ? { missing: <RefusalBox refusal={state.partial.missing} /> } : {};
}
