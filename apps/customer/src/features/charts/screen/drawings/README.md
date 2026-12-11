# Chart drawings

The drawing tools of the chart workbench; the workbench chart only hands them its host.

- Call `useDrawings(host, candles, { userId, workbench, symbol, tickSize, limits })` from WorkbenchChart; render `DrawingToolbar` and `ObjectTree` beside the chart element, not inside it.
- Key the component that calls the hook by `${symbol}:${workbench}`, so a new market or workbench reads its own stored drawings.
- `drawingLimits` is `{ drawingCap, brushPointCap }` from the owner's settings. A blank value (`null`) refuses: no number is assumed.
