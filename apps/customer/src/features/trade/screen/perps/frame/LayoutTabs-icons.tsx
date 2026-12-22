import { CalendarDays, Clock, Flag, Flame, Layers, Moon, Shield, Star, Sun, Target, Zap, type LucideIcon } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import { DeskIcon, type DeskIconName } from '../desk-icons';
import type { PerpLayout } from '../layouts';
import { layoutTabsCopy } from '../layouts-book-copy';
import { iconOf, type LayoutIcon } from '../layouts-book-merge';

const DRAWN: Record<LayoutIcon, LucideIcon | null> = {
  layout: null,
  grid: null,
  market: null,
  list: null,
  scan: null,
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

const CHOICES = Object.keys(DRAWN) as LayoutIcon[];

export function LayoutMark({ name }: { name: LayoutIcon }) {
  const Mark = DRAWN[name];
  if (!Mark) return <DeskIcon name={name as DeskIconName} />;
  return <Mark className="icon lt-drawn-icon" size={16} strokeWidth={1.4} aria-hidden="true" />;
}

export function IconDialog({ layout, choose, close }: { layout: PerpLayout; choose: (icon: LayoutIcon) => void; close: () => void }) {
  const { t } = layoutTabsCopy.useCopy();
  const shown = iconOf(layout.desk);
  return (
    <Dialog title={t('Icon title', { name: layout.name })} closeLabel={t('Dismiss')} onClose={close} data-testid="perps-icon">
      <div className="lt-icon-choices" role="group" aria-label={t('Choose icon')}>
        {CHOICES.map((icon) => (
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
