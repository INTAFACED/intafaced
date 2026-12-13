import type { MouseEvent } from 'react';

export const linkPress = (onPress?: () => void) =>
  onPress &&
  ((event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onPress();
  });
