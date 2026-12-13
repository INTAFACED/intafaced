import {
  describeQuantHonestyPolicy,
  gateBacktestRender,
  gateLiveVsBacktestCompare,
  gateReturnsLeaderboard,
  type BacktestRenderGate,
  type BacktestRenderInput,
  type LiveVsBacktestCompareInput,
  type ReturnsLeaderboardInput,
} from './quant-honesty-policy.js';

export type QuantSurfaceRenderInput = {
  readonly backtest: BacktestRenderInput;
  readonly leaderboard: ReturnsLeaderboardInput;
  readonly compare: LiveVsBacktestCompareInput;
};

export function gateQuantSurfaceRender(input: QuantSurfaceRenderInput): BacktestRenderGate {
  const backtest = gateBacktestRender(input.backtest);
  if (!backtest.ok) return backtest;
  const leaderboard = gateReturnsLeaderboard(input.leaderboard);
  if (!leaderboard.ok) return leaderboard;
  return gateLiveVsBacktestCompare(input.compare);
}

export function describeQuantHonestyMount() {
  return {
    ...describeQuantHonestyPolicy(),
    compositeGateWired: true as const,
    inventsFraming: false as const,
  };
}
