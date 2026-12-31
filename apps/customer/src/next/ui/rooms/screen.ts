/** What the app gives to the rooms that came later, and what each of them gets. */
import type { Plug } from '../../plug.ts';

export interface RoomsProps {
  readonly plug: Plug;
  /** The room and its part, as they stand in the address: "card/limits". Empty: everything they can do. Null: another room is seen now, and this one rests. */
  readonly at: string | null;
  readonly to: (at: string) => void;
  /** To the door, and back here after it. */
  readonly door: () => void;
  /** One step back, on the phone, where nothing else leads out. */
  readonly back?: () => void;
}
export interface ScreenProps<Engine = unknown> {
  readonly plug: Plug;
  /** What `engine` of this room in `live/rooms/index.ts` made. */
  readonly engine: Engine;
  /** Where in this room, as the address has it after the room's own name. Empty: its first page. Encode what a person typed. */
  readonly at: string;
  /** To another part of this room. The browser's Back leads out of it again. */
  readonly to: (at: string) => void;
  readonly door: () => void;
}
