import type { ReactNode } from 'react';
import { useShell } from './core';
import { Drawer, Window } from './look';

export { Window };

export function Card({ title, typed, children }: { title: string; typed?: boolean; children: ReactNode }) {
  const { popup } = useShell();
  return (
    <Drawer title={title} close={() => popup(null)} typed={typed}>
      {children}
    </Drawer>
  );
}
