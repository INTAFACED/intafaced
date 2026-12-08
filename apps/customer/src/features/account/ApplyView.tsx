import { usePreferences, useResolvedTheme } from '../../shared/preferences';
import { renderedUiLanguage, useCopyRevision } from '../../shared/i18n';
import { uiDirection } from '../../shared/locale';
import { useRootView } from '../../shared/root-view';

/**
 * Puts the person's view on the page's root: the theme, the up colour, the phone chart, the language and its direction.
 * Every page draws it, so it keeps a file of its own, apart from the View page and its copy.
 */
export function ApplyView() {
  const preferences = usePreferences();
  const theme = useResolvedTheme(preferences.theme);
  useCopyRevision();
  const rendered = renderedUiLanguage(preferences.language);
  useRootView({
    theme,
    upColor: preferences.upColor,
    phoneChart: preferences.phoneChart,
    lang: rendered,
    dir: uiDirection(rendered),
  });
  return null;
}
