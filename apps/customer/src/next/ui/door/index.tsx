/**
 * The door: every way into an account, as one sheet of glass over the room it leads to. That room is the real one, so whoever signs in is standing in
 * it already, and only the sheet goes. It never waits for the room: until that is there it stands alone, and can be typed in. What it says and
 * what may be done next comes from the plug's door.
 */
import { Feedback } from '../../base/feedback.tsx';
import { useEffect, useState, type JSX } from 'react';
import { kept, KEPT } from '../../base/felt-here.ts';
import { isApple } from '../../base/keys';
import { known, useLive } from '../../base/use-live.ts';
import type { Door, Person } from '../../plug/person.ts';
import { SHUT, SignPath } from '../columns/sign.tsx';
import { Mark } from '../columns/mark.tsx';
import { Over } from '../over/index.tsx';
import { PickLanguage } from '../../speech/app/pick.tsx';
import type { Turn } from './back-in.tsx';
import { SAFE } from './parts.tsx';
import { Step } from './steps.tsx';
import { forgetTyped } from './typed.ts';
import './door.css';

export type AtDoor = Pick<Person, 'door' | 'enter' | 'removal'>;
/** The pages of the door beside signing in. The last five help somebody back in. */
export type DoorPart = 'new' | 'help' | 'password' | 'handle' | 'second step' | 'frozen' | 'write';
export type In = Extract<Door, { at: 'in' }>;

export default function DoorSheet({
  door,
  part,
  turn,
  back,
  invite,
  goOn,
  leave,
  alone,
  brings,
  link = false,
}: {
  door: AtDoor;
  /** The page they came for. None: signing in. */ part?: DoorPart | undefined;
  /** To another page of the door. */ turn: Turn;
  /** Where they were: signed in, they land there again. */ back: string | null;
  /** The invitation they came with. */ invite: string | null;
  /** They are in, and have read what there was to read. */ goOn(at: In): void;
  /** Looks around without signing in. */ leave(): void;
  /** The room behind it isn't there yet. */ alone: boolean;
  /** They have read an account before they had one here, and it becomes theirs once they are in. */ brings: boolean;
  /** A payment link brought them, and it waits until they are in. */ link?: boolean;
}): JSX.Element {
  const at = known(useLive(door.door)),
    fresh = part === 'new',
    help = part !== undefined && !fresh;
  useEffect(
    () =>
      void door.enter({
        do: 'open',
        ...(back ? { back } : {}),
        ...(invite ? { invite } : {}),
        ...(help ? { help } : {}),
        ...(fresh ? { fresh } : {}),
      }),
    [door, back, invite, help, fresh],
  );
  // What the door says to somebody stands beside signing in, so the page that helped them leads there.
  const told = help && at?.at === 'name' && at.said !== undefined;
  useEffect(() => {
    // The order above has already taken away what was said before this page.
    const now = known(door.door.read());
    if (told && now?.at === 'name' && now.said !== undefined) turn();
  }, [told, turn, door]);
  const isIn = at?.at === 'in';
  useEffect(() => {
    if (isIn) forgetTyped();
  }, [isIn]);
  // Whoever has nothing to read is on their way at once.
  const through = at?.at === 'in' && at.codesLeft === undefined && !at.limits?.length ? at : null;
  useEffect(() => {
    // The order above has already taken away an "in" from before this page.
    if (through && known(door.door.read())?.at === 'in') goOn(through);
  }, [through, goOn, door]);
  // Who is in has nothing to close: the sheet goes by itself, or has something to say first.
  const shut = at?.at === 'in' ? null : leave;
  useEffect(() => {
    if (!shut) return;
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      e.preventDefault();
      shut();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [shut]);
  // The search waits behind the sheet. Without this, Chrome on Windows takes Ctrl K itself and puts the cursor in its address line.
  useEffect(() => {
    if (isApple()) return;
    const key = (e: KeyboardEvent): void => {
      if (e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  const [comes] = useState(!alone);
  return (
    <div className={`glass over surfaceControls dr${alone ? ' alone' : ''}${comes ? ' comes' : ''}`}>
      {alone ? (
        <header className="bar">
          <span className="brand">
            <Mark />
          </span>
        </header>
      ) : null}
      {/* A press beside it leaves too, but not where that would lose what somebody has filled in. */}
      <div className="ov-veil" onClick={shut && at?.at === 'name' ? shut : undefined} />
      <Over alone={alone} role="dialog" aria-modal aria-label="Your account">
        <Feedback />
        {shut ? (
          <button type="button" className="x ov-x" aria-label="Look around without signing in" onClick={shut}>
            <SignPath d={SHUT} />
          </button>
        ) : null}
        {at ? (
          <Step at={at} door={door} part={part} turn={turn} gotIn={back === SAFE.gotIn} goOn={goOn} brings={brings} link={link} />
        ) : null}
        {at?.at === 'name' ? <PickLanguage /> : null}
        {at?.at === 'name' && kept() ? <p className="dr-kept">{KEPT}</p> : null}
      </Over>
    </div>
  );
}
