import { Icon, type IconName } from './icon.js';

export function IconKey({
  icon,
  label,
  pressed,
  off = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  off?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="app-iconkey"
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={off || undefined}
      onClick={off ? undefined : onPress}
    >
      <Icon name={icon} small />
    </button>
  );
}
