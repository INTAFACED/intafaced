import type { Ref } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';

export function DeskSearchKey({
  ref,
  words,
  expanded,
  onPress,
}: {
  ref: Ref<HTMLButtonElement>;
  words?: string;
  expanded: boolean;
  onPress: () => void;
}) {
  return (
    <Button
      tone="bare"
      className="topbar-icon"
      aria-expanded={expanded}
      aria-haspopup="dialog"
      ref={ref}
      aria-label={words}
      aria-keyshortcuts="Meta+K Control+K"
      onClick={onPress}
    >
      <Search size={18} aria-hidden="true" />
    </Button>
  );
}
