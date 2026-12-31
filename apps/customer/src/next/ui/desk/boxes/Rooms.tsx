// A whole desk on the second screen. It is the same desk that is kept, and it follows the same markets as the first window.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Bench, BenchContext, Desk, useBench } from './Boxes';
import { DeskBar } from './DeskBar';
import { withWindows } from './store';
import { WindowKeys } from './WindowKeys';

interface Room {
  n: number;
  win: Window;
  bench: Bench;
}
let count = 0;
export function Rooms() {
  const bench = useBench(),
    [rooms, set] = useState<readonly Room[]>([]);
  useLayoutEffect(() => {
    bench.room = (id) =>
      withWindows(bench.store, ({ openRoom }) => {
        const s = bench.store.read().desks.all.find((x) => x.id === id),
          win = s && openRoom(s.name, Math.min(1440, screen.availWidth), Math.min(900, screen.availHeight));
        if (!win) {
          bench.store.tell('Allow pop-ups here to open a separate window.');
          return;
        }
        const next: Room = { n: ++count, win, bench: bench.second(id) };
        next.bench.room = bench.room;
        win.addEventListener('pagehide', () => set((all) => all.filter((r) => r !== next)));
        set((all) => [...all, next]);
      });
  }, [bench]);
  return rooms.map((r) =>
    createPortal(
      <BenchContext.Provider value={r.bench}>
        <Inside room={r} />
      </BenchContext.Provider>,
      r.win.document.querySelector('.deskWindow')!,
      String(r.n),
    ),
  );
}
function Inside({ room: { win, bench } }: { room: Room }) {
  const here = useRef(false);
  useEffect(() => bench.store.listen(), [bench]);
  useEffect(() => {
    here.current = true;
    const shut = () => win.close();
    window.addEventListener('pagehide', shut);
    return () => {
      window.removeEventListener('pagehide', shut);
      for (const home of Array.from(bench.homes.values())) home();
      here.current = false;
      setTimeout(() => {
        if (!here.current) shut();
      });
    };
  }, [win, bench]);
  useEffect(
    () =>
      bench.store.watch(() => {
        win.document.title = bench.store.read().setUp.name;
      }),
    [win, bench],
  );
  return (
    <>
      <header className="roomBar">
        <nav>
          <DeskBar alone />
        </nav>
      </header>
      <Desk />
      <WindowKeys win={win} />
    </>
  );
}
