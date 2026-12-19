import type { ComponentProps } from 'react';
import { Button } from '@intafaced/ui/lit';

export function HoldKey({
  holding,
  onHold,
  onLetGo,
  ...key
}: Pick<ComponentProps<typeof Button>, 'children' | 'size' | 'aria-disabled' | 'aria-describedby'> & {
  holding: boolean;
  onHold: () => void;
  onLetGo: () => void;
}) {
  return (
    <Button
      tone="secondary"
      className="xd-hold"
      {...key}
      data-holding={holding || undefined}
      onPointerDown={onHold}
      onPointerUp={onLetGo}
      onPointerLeave={onLetGo}
      onPointerCancel={onLetGo}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          onHold();
        }
      }}
      onKeyUp={onLetGo}
    />
  );
}
