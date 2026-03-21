---
name: tradingview-backtest
description: Visual backtesting on TradingView using browser automation. Opens TradingView charts, applies strategies, annotates buy/sell points, captures screenshots, and tracks wins/losses. Use when users want to backtest strategies visually on TradingView.
command: /backtest-tv
verified: true
---

# TradingView Visual Backtesting

Perform visual backtesting directly on TradingView charts using browser automation. This skill opens TradingView, navigates to the specified chart, annotates buy/sell signals, captures screenshots, and tracks trade performance.

## Prerequisites

- TradingView must be accessible (free or paid account)
- Browser automation (dev-browser MCP) must be enabled

## Workflow

### Step 1: Setup

1. Use `browser_navigate` to open TradingView: `https://www.tradingview.com/chart/`
2. Take a `browser_snapshot` to verify the page loaded
3. If a login wall appears, use `AskUserQuestion` to request the user logs in

### Step 2: Navigate to Chart

1. Use `browser_click` on the symbol search box
2. Use `browser_type` to enter the requested ticker symbol
3. Select the correct result
4. Set the requested timeframe (1m, 5m, 15m, 1H, 4H, 1D, 1W)

### Step 3: Apply Strategy Indicators

For the requested strategy, add indicators via TradingView's indicator panel:

**SMA Crossover:**

1. Open indicators panel (click "Indicators" button or press `/`)
2. Search and add "Moving Average" twice
3. Configure fast/slow periods in settings

**RSI Strategy:**

1. Add "Relative Strength Index" indicator
2. Configure period and overbought/oversold levels

**MACD Strategy:**

1. Add "MACD" indicator
2. Configure fast, slow, signal parameters

**Bollinger Bands:**

1. Add "Bollinger Bands" indicator
2. Configure period and standard deviation

### Step 4: Identify Trade Signals

1. Scroll through the chart history
2. At each signal point, use `browser_screenshot` to capture the setup
3. Use the drawing tools to annotate:
   - **Buy signals**: Add a green arrow or "Long" label below the candle
   - **Sell signals**: Add a red arrow or "Short" label above the candle
4. Use TradingView's built-in annotation tools:
   - Click the drawing toolbar on the left
   - Select "Arrow Up" for buys, "Arrow Down" for sells
   - Or use "Text" tool to label entry/exit points

### Step 5: Track Trades

Maintain a trade log as you annotate:

```
Trade #1: BUY @ $150.00 (2024-01-15) → SELL @ $158.50 (2024-01-22) = +5.67% WIN
Trade #2: BUY @ $162.00 (2024-02-01) → SELL @ $155.00 (2024-02-08) = -4.32% LOSS
```

### Step 6: Capture Results

1. Take a full chart screenshot showing all annotations
2. Calculate and present:
   - Total trades
   - Win rate
   - Average win/loss
   - Profit factor
   - Max consecutive losses

### Step 7: Cross-Validate

Use the `backtest_strategy` tool from market-data MCP to run the same strategy programmatically and compare results against the visual backtest.

## Annotation Guide

### Using TradingView Drawing Tools via Browser

**To add a buy arrow:**

```
1. browser_click on the drawing toolbar (left sidebar)
2. browser_click on "Arrow Up" tool
3. browser_click on the chart at the signal candle
```

**To add a text label:**

```
1. browser_click on "Text" in drawing toolbar
2. browser_click on the chart position
3. browser_type the label ("BUY $150" or "SELL $158")
```

**To take a screenshot:**

```
browser_screenshot — captures current chart state
```

Screenshots are saved to a temp file path (returned in the tool output). Read the file at that path to analyze the chart visually. Files auto-delete after the configured TTL (default: 1 hour, configurable in Settings).

## Output Format

After completing the backtest, present results:

```
=== BACKTEST RESULTS: AAPL SMA(10/30) Crossover ===
Period: 2024-01-01 to 2024-12-31
Timeframe: 1D

Total Trades: 12
Winning Trades: 8 (66.7%)
Losing Trades: 4 (33.3%)

Gross Profit: $3,240
Gross Loss: -$1,180
Net Profit: $2,060

Profit Factor: 2.75
Average Win: $405.00
Average Loss: -$295.00
Risk/Reward: 1.37

Max Consecutive Wins: 4
Max Consecutive Losses: 2
Max Drawdown: -6.8%

vs Buy & Hold: +18.5% (Strategy) vs +12.3% (B&H)
Alpha: +6.2%
```

## Rules

- Always capture screenshots at key decision points
- Log every trade with entry/exit prices and dates
- Note any subjective decisions made during annotation
- Remind users that past performance is not indicative of future results
- If TradingView requires login, ask the user to authenticate manually
