import { defineCopy } from '../../shared/i18n';

export const helpCopy = defineCopy(
  'public.help',
  {
    loadingArticle: 'Loading this answer…',
    articleLanguage: 'Article language',
    languageFallback: 'This answer is not translated into {wanted}. It is shown in {shown}.',
    englishFallback: 'Some article text is shown in English because a translation is not available.',
    textUnavailable: 'Article text unavailable',
    bodyUnavailable: 'The published article has no readable text in the available language catalogue.',
    retry: 'Try again',
    breadcrumbs: 'Where you are',
  } as const,
  {
    es: {
      loadingArticle: 'Cargando esta respuesta…',
      articleLanguage: 'Idioma del artículo',
      languageFallback: 'Esta respuesta no está traducida a este idioma: {wanted}. Se muestra en: {shown}.',
      englishFallback: 'Parte del texto del artículo se muestra en inglés porque no hay una traducción disponible.',
      textUnavailable: 'Texto del artículo no disponible',
      bodyUnavailable: 'El artículo publicado no tiene texto legible en el catálogo de idiomas disponible.',
      retry: 'Intentar de nuevo',
      breadcrumbs: 'Dónde estás',
    },
    fr: {
      loadingArticle: 'Chargement de cette réponse…',
      articleLanguage: 'Langue de l’article',
      languageFallback: 'Cette réponse n’est pas traduite dans cette langue : {wanted}. Elle est affichée en : {shown}.',
      englishFallback: 'Une partie du texte de l’article est affichée en anglais car aucune traduction n’est disponible.',
      textUnavailable: 'Texte de l’article indisponible',
      bodyUnavailable: 'L’article publié ne contient aucun texte lisible dans le catalogue de langues disponible.',
      retry: 'Réessayer',
      breadcrumbs: 'Où vous êtes',
    },
  },
);
