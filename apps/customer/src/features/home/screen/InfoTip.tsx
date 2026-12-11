import { InfoTip as KitTip } from '@intafaced/ui/lit';

export function InfoTip({ text, label, side = 'bottom' }: { text: string; label: string; side?: 'bottom' | 'right' }) {
  return <KitTip text={text} label={label} side={side === 'right' ? 'end' : 'below'} data-testid="if-tip" />;
}
