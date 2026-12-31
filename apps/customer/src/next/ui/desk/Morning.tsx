import { MorningPage, type MorningOpen } from '../columns/morning';
import { Card } from './card';
import { useShell } from './core';

/** A whole morning on one page, in a window of the desk. */
export function Morning({ open }: { open: MorningOpen }) {
  const { popup } = useShell();
  return (
    <Card title="Your morning">
      <MorningPage {...open} write={({ line }) => line && popup('search', line)} close={() => popup(null)} />
    </Card>
  );
}
