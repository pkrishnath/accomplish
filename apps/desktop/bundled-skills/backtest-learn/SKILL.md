---
name: backtest-learn
description: Autoresearch-style iterative backtesting. Replay your own trade signals, evaluate with binary assertions, and iteratively optimize risk parameters (stop loss, take profit, trailing stop, position sizing). Inspired by Karpathy's AutoResearch loop.
command: /backtest-learn
verified: true
---

# Backtest & Learn (AutoResearch Loop)

Run iterative backtesting with your own trade signals. Your signals (from TradingView webhooks, manual entries, or any source) stay fixed — the system optimizes risk management parameters around them using an evaluate → adjust → re-test loop.

## Available Tools

### Signal Replay (market-data MCP)

- `backtest_signals` — Replay your signals against historical OHLCV data with configurable risk management
- `backtest_evaluate` — Run binary assertions on backtest results (pass/fail checks)
- `backtest_strategy` — Legacy canned strategy backtesting (SMA, RSI, MACD, Bollinger)
- `technical_analysis` — Technical indicator suite for context

### TradingView Alerts (tradingview-webhook MCP)

- `get_tradingview_alerts` — Fetch your actual signals from TradingView webhooks

### Browser (dev-browser MCP)

- `browser_screenshot` — Capture charts (saved to temp file for vision analysis)

## Workflow

### Step 1: Gather Signals

Get the user's trade signals from one of:

- TradingView webhook alerts: `get_tradingview_alerts`
- Manual input: user provides dates and actions
- Historical strategy: use `backtest_strategy` to generate signals, then refine

### Step 2: Define Assertions

Ask the user what "good" looks like. Default assertions:

```json
[
  { "name": "win_rate_above_55", "metric": "winRate", "operator": ">", "value": 55 },
  { "name": "max_drawdown_below_15", "metric": "maxDrawdown", "operator": "<", "value": 15 },
  { "name": "profit_factor_above_1_5", "metric": "profitFactor", "operator": ">", "value": 1.5 },
  { "name": "positive_expectancy", "metric": "expectancy", "operator": ">", "value": 0 },
  { "name": "min_10_trades", "metric": "totalTrades", "operator": ">=", "value": 10 }
]
```

### Step 3: Initial Backtest (v1)

Run `backtest_signals` with default risk parameters:

```json
{
  "stopLossPercent": 3,
  "takeProfitPercent": 9,
  "trailingStopPercent": 5,
  "positionSizePercent": 100
}
```

### Step 4: Evaluate

Run `backtest_evaluate` with the results and assertions. Check pass rate.

### Step 5: Analyze Failures & Adjust

For each failed assertion:

- `maxDrawdown` too high → tighten stop loss, reduce position size
- `winRate` too low → add entry filters, tighten stop
- `profitFactor` too low → widen take profit, add trailing stop
- `expectancy` negative → fundamental signal problem

Propose ONE specific parameter change per iteration.

### Step 6: Re-Test (v2, v3, ...)

Run `backtest_signals` with updated parameters. Evaluate again. Continue until:

- Pass rate >= 85% → recommend paper trading
- 5 iterations reached → present best version
- No improvement in 2 consecutive iterations → stop and report

### Step 7: Report

Present final comparison table:

```
=== AUTORESEARCH RESULTS: {strategy_name} ===

Version | Pass Rate | Return | Win Rate | Max DD | Profit Factor | Changes
--------|-----------|--------|----------|--------|---------------|--------
v1      | 40%       | 8.2%   | 48%      | 22%    | 1.1           | baseline
v2      | 60%       | 12.1%  | 54%      | 16%    | 1.4           | SL 3%→2%
v3      | 80%       | 14.5%  | 58%      | 11%    | 1.8           | trail 5%→3%
v4      | 80%       | 13.8%  | 56%      | 10%    | 1.7           | pos 100%→75%

Best: v3 (80% pass rate, 14.5% return)
Recommendation: PARTIAL — close to target. Consider adding RSI filter.
```

## Rules

- Never generate signals — only replay what the user provides
- One parameter change per iteration (isolate variables)
- Always show the full iteration history
- Remind users: past performance does not guarantee future results
- Track exit reason breakdown (signal vs stop vs trailing vs take profit)
- Maximum 5 iterations per session unless user requests more
