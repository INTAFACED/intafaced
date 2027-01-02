/** A mail with a code speaks the language of the page it was asked for on. */
export const mailLang = (): { lang?: 'es' } => (globalThis.document?.documentElement.lang === 'es' ? { lang: 'es' } : {});
