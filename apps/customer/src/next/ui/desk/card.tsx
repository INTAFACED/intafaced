import type { ReactNode } from 'react';
import { useShell } from './core';
import { Drawer, Window } from './look';

export { Window };

export function Card({
  title,
  typed,
  passes,
  children,
}: {
  title: string;
  typed?: boolean;
  /** Only shows something: a press beside it reaches what it was meant for. */ passes?: boolean;
  children: ReactNode;
}) {
  const { popup } = useShell();
  return (
    <Drawer title={title} close={() => popup(null)} typed={typed} passes={passes}>
      {children}
    </Drawer>
  );
}
