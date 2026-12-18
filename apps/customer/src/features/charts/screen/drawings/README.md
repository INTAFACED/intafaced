# Chart drawings

Call `useDrawings(host, candles, { userId, workbench, symbol, tickSize, limits })` from WorkbenchChart; render `DrawingToolbar` and `ObjectTree` beside the chart element, and key the calling component by `${symbol}:${workbench}`.
A blank (`null`) `drawingLimits` value from the owner's settings refuses; no number is assumed.
