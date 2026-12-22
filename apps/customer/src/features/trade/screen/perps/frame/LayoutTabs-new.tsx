import { DESK_LAYOUTS_HARD_MAX } from '@intafaced/contracts/desk-layouts-preferences';
import { Button } from '@intafaced/ui/lit';
import { stamp } from '../../../../../shared/time';
import { PLAN_CHARTS_MAX, summitDesk, type Plan } from '../../summit/desk-plan';
import { perpsCopy } from '../copy';
import { startFrom, type DeskPerpPresetId, type Markets } from '../layouts';
import { useLayoutsDesk } from '../layouts-book';
import { layoutTabsCopy } from '../layouts-book-copy';
import { iconOf } from '../layouts-book-merge';
import { LayoutMark } from './LayoutTabs-icons';
import { PLAN_TEMPLATES, PRESET_PURPOSE } from './LayoutTabs-templates';
import { PresetArt, ScratchArt } from './preset-art';

const WALLS = [2, 3, 4, 6, 8, 9, 12, 16].filter((count) => count <= PLAN_CHARTS_MAX);

export type NewLayoutChoice = { plan: Plan; template?: (typeof PLAN_TEMPLATES)[number] };

export function NewLayoutChoices({
  create,
  summit,
  presets,
  names,
  markets,
  first,
  close,
}: {
  create: (from: DeskPerpPresetId | 'scratch') => void;
  summit: ((choice: NewLayoutChoice) => void) | undefined;
  presets: readonly DeskPerpPresetId[];
  names: Record<DeskPerpPresetId, string>;
  markets: Markets;
  first: React.Ref<HTMLButtonElement>;
  close: () => void;
}) {
  const { t } = perpsCopy.useCopy();
  const { t: w } = layoutTabsCopy.useCopy();
  const { book, layouts, aside } = useLayoutsDesk();
  const full = (layouts?.layouts.length ?? 0) >= DESK_LAYOUTS_HARD_MAX;
  const artOf = (plan: Plan) =>
    summitDesk({ market: markets.desk, others: [markets.other.symbol], width: Math.min(window.innerWidth, 2560), plan });
  return (
    <div className="lt-new" data-wide={summit ? true : undefined}>
      {full ? (
        <p className="lt-new-full" role="status">
          {w('Full', { count: DESK_LAYOUTS_HARD_MAX })}
        </p>
      ) : null}
      <div className="lt-new-cards">
        <Button
          ref={first}
          tone="bare"
          className="lo-preset-card"
          disabled={full}
          onClick={() => create('scratch')}
          data-testid="perps-preset-scratch"
        >
          <span className="lo-preset-title">{t('Start from scratch')}</span>
          <span className="lt-new-for">{w('Scratch for')}</span>
          <span className="lo-preset-art">
            <ScratchArt />
          </span>
        </Button>
        {summit
          ? PLAN_TEMPLATES.map((template) => (
              <Button
                key={template.id}
                tone="bare"
                className="lo-preset-card"
                disabled={full}
                onClick={() => summit({ plan: template.plan, template })}
                data-testid={`perps-preset-${template.id}`}
              >
                <span className="lo-preset-title">
                  {template.title === 'Scalping' || template.title === 'Swing trading' ? w(template.title) : t(template.title)}
                </span>
                <span className="lt-new-for">{w(template.purpose)}</span>
                <PresetArt desk={template.tune?.(artOf(template.plan)) ?? artOf(template.plan)} />
              </Button>
            ))
          : null}
        {presets.map((preset) => (
          <Button
            key={preset}
            tone="bare"
            className="lo-preset-card"
            disabled={full}
            onClick={() => create(preset)}
            data-testid={`perps-preset-${preset}`}
          >
            <span className="lo-preset-title">{names[preset]}</span>
            <span className="lt-new-for">{w(PRESET_PURPOSE[preset])}</span>
            <PresetArt desk={startFrom(preset, markets)} />
          </Button>
        ))}
      </div>
      {summit ? (
        <div className="lt-new-walls" role="group" aria-label={w('Chart wall')}>
          <span>{w('Chart wall')}</span>
          {WALLS.map((count) => (
            <Button
              key={count}
              tone="bare"
              disabled={full}
              aria-label={t('Summit charts', { count })}
              data-testid={`perps-preset-charts-${count}`}
              onClick={() => summit({ plan: count })}
            >
              {count}
            </Button>
          ))}
        </div>
      ) : null}
      {aside.length > 0 ? (
        <section className="lt-new-aside" aria-label={w('Bring back title')} data-testid="perps-layouts-removed">
          <h3>{w('Bring back title')}</h3>
          <ul>
            {aside.map(({ layout, why, at }) => (
              <li key={`${layout.id}:${at}`}>
                <LayoutMark name={iconOf(layout.desk)} />
                <span className="lt-new-name">{layout.name}</span>
                <span className="lt-new-when">{w(why === 'deleted' ? 'Removed deleted' : 'Removed replaced', { when: stamp(at) })}</span>
                <Button
                  tone="quiet"
                  size="sm"
                  disabled={full}
                  onClick={() => {
                    book.bringBack(layout.id, at);
                    close();
                  }}
                >
                  {w('Bring back')}
                  <span className="sr-only"> {layout.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
