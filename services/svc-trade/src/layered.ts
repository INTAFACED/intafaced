export function layered<C>(base: C, ...layers: ReadonlyArray<(c: C) => C>): C {
  return layers.reduce((c, layer) => layer(c), base);
}
