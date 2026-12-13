import { useRef, type ReactNode } from 'react';
import { IconKey } from './balance-hero.js';
import { Icon } from './icon.js';

export function FileChip({
  name,
  label,
  off = false,
  onPress,
  children,
}: {
  name: string;
  label?: string;
  off?: boolean;
  onPress?: () => void;
  children?: ReactNode;
}) {
  const inside = (
    <>
      <Icon name="clip" small />
      <span className="app-file__name" lang="und">
        {name}
      </span>
      {children}
    </>
  );
  if (!onPress) return <span className="app-file">{inside}</span>;
  return (
    <button type="button" className="app-file" aria-label={label} aria-disabled={off || undefined} onClick={() => !off && onPress()}>
      {inside}
    </button>
  );
}

export function FileKey({
  label,
  inputLabel,
  accept,
  off,
  onPick,
}: {
  label: string;
  inputLabel: string;
  accept?: string;
  off: boolean;
  onPick: (files: readonly File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={inputLabel}
        disabled={off}
        accept={accept}
        onChange={(event) => {
          onPick([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      <IconKey icon="clip" label={label} off={off} onPress={() => input.current?.click()} />
    </>
  );
}

export function SheetWord({ onPress, children }: { onPress: () => void; children: ReactNode }) {
  return (
    <button type="button" className="app-statuskey" aria-haspopup="dialog" onClick={onPress}>
      {children}
      <Icon name="chev" small />
    </button>
  );
}
