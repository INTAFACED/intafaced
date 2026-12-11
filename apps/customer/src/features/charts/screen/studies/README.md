# Studies (indicator layer) for the chart workbench

Wire it into `WorkbenchChart` by keeping the chart's host in state (set once, when the Lightweight Charts instance is ready, never rebuilt per render) and rendering `StudiesBar` as a sibling of the canvas, never inside it, with `host`, `market`, `interval`, the memoized bars the chart draws, and `workbench`.

## Rules the code keeps

- A blank input is a refusal, never a default.
- A missing value is a gap, never a zero. Flat series have no RSI; a bar with no volume is not a zero-volume bar.
- Prices stay decimal strings in the bars. The maths reads them as numbers for display arithmetic only; every shown or drawn value is rounded to the market's tick (price studies), lot (volume) or two decimals (oscillator), and the drawn value is the shown text read back.
- Volume delta and the profile read the public tape (the last 500 prints); a bar the tape does not fully cover is absent.
- Funding is drawn only where the venue publishes it, from our listed perpetual on the chart's base asset, in its own pane; a TEST venue's line is named TEST. With no such perpetual or no funding history, it is refused by name.
- Open interest and on-chain series are refused by name (`X is not published for <market>`): nothing is drawn.
- The higher-timeframe study reads only higher bars closed by the end of the chart bar (no look-ahead).
- The technical rating shows its signals and counts but no score: the weights and thresholds are the owner's decision, so none shows until they are entered.
- A pane the chart adds itself (volume) shares the stretch factors; check heights once wired.
