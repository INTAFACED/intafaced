import { usePreferences, useResolvedTheme } from '../../shared/preferences';
import { renderedUiLanguage, useCopyRevision } from '../../shared/i18n';
import { uiDirection } from '../../shared/locale';
import { useRootView } from '../../shared/root-view';

/**
 * Applies the person's view (theme, up colour, phone chart, language and its direction) to the page root. Kept apart from
 * the View room (./View.tsx) so the app's first file, which mounts this on every page, does not carry that room's words
 * and settings.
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
