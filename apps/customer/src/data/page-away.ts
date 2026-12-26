/** Chrome opens a page out of sight because somebody is about to look at it, as the desk at the end of the film. */
export const opensAhead = (): boolean => typeof document !== 'undefined' && 'prerendering' in document && document.prerendering === true;
/** Nobody looks at this page, and nobody is about to. What rests then goes on in a page that opens ahead: it has to stand when they come. */
export const pageAway = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden' && !opensAhead();
