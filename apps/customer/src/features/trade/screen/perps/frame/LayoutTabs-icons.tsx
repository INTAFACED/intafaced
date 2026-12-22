import { CalendarDays, Clock, Flag, Flame, Layers, Moon, Shield, Star, Sun, Target, Zap, type LucideIcon } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { DeskIcon, type DeskIconName } from '../desk-icons';
import type { PerpLayout } from '../layouts';
import { layoutTabsCopy } from '../layouts-book-copy';
import { iconOf, LAYOUT_ICONS, type LayoutIcon } from '../layouts-book-merge';

const DRAWN: Record<Exclude<LayoutIcon, DeskIconName>, LucideIcon> = {
  zap: Zap,
  clock: Clock,
  target: Target,
  calendar: CalendarDays,
  layers: Layers,
  star: Star,
  flag: Flag,
  flame: Flame,
  sun: Sun,
  moon: Moon,
  shield: Shield,
};

export function LayoutMark({ name }: { name: LayoutIcon }) {
  if (!(name in DRAWN)) return <DeskIcon name={name as DeskIconName} />;
  const Mark = DRAWN[name as keyof typeof DRAWN];
  return <Mark className="icon lt-drawn-icon" size={16} strokeWidth={1.4} aria-hidden="true" />;
}

export function IconDialog({ layout, choose, close }: { layout: PerpLayout; choose: (icon: LayoutIcon) => void; close: () => void }) {
  const { t } = layoutTabsCopy.useCopy();
  const shown = iconOf(layout.desk);
  return (
    <Dialog title={t('Icon title', { name: layout.name })} closeLabel={t('Dismiss')} onClose={close} data-testid="perps-icon">
      <div className="lt-icon-choices" role="group" aria-label={t('Choose icon')}>
        {LAYOUT_ICONS.map((icon) => (
          <Button
            key={icon}
            tone="bare"
            className="lt-icon-choice"
            aria-pressed={icon === shown}
            data-autofocus={icon === shown || undefined}
            onClick={() => choose(icon)}
            data-testid={`perps-icon-${icon}`}
          >
            <LayoutMark name={icon} />
            <span>{t(`Icon ${icon}`)}</span>
          </Button>
        ))}
      </div>
    </Dialog>
  );
}
