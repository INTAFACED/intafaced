/** Canvas has no var(). The drawing surface uses the same Obsidian inks as the DOM. */
export const ink = {
  last: '#deeee5',
  text: '#dce2e1',
  warn: '#f9d593',
  up: '#7aff90',
  risk: '#ff8285',
  down: '#f38877',
  draft: '#bdcbd7',
  soft: '#b9bfc1',
  rise: '#28ed39',
  fall: '#e7491a',
  dim: '#aeb1b4',
  fade: '#e8fff700',
  shine: '#e8fff730',
  stopClear: '#f9d59300',
  stopShade: '#f9d59326',
  stopHaze: '#f9d5930c',
  stopLine: '#f9d593bb',
  cross: '#dfe5e56e',
  crossStrong: '#dfe5e580',
  surface: '#35393d',
  fg: '#fff',
  axis: '450 11px Inter, sans-serif',
};

/** Ordered plot colours shared across comparisons, drawings and studies. */
export const studyInk = ['#ddbf81', '#8fbcf4', '#c3a5f2', '#74cfc8', '#f0a3bd', '#c9d3d8'] as const;
