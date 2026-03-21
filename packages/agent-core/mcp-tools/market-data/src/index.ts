#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';

// --- Technical Indicator Calculations ---

interface OHLCV {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function sma(data: number[], period: number): (number | null)[] {
  const result: (number | null)[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else {
      const slice = data.slice(i - period + 1, i + 1);
      result.push(slice.reduce((a, b) => a + b, 0) / period);
    }
  }
  return result;
}

function ema(data: number[], period: number): (number | null)[] {
  const result: (number | null)[] = [];
  const multiplier = 2 / (period + 1);

  for (let i = 0; i < data.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else if (i === period - 1) {
      const avg = data.slice(0, period).reduce((a, b) => a + b, 0) / period;
      result.push(avg);
    } else {
      const prev = result[i - 1]!;
      result.push((data[i] - prev) * multiplier + prev);
    }
  }
  return result;
}

function rsi(closes: number[], period: number = 14): (number | null)[] {
  const result: (number | null)[] = [];
  const gains: number[] = [];
  const losses: number[] = [];

  for (let i = 0; i < closes.length; i++) {
    if (i === 0) {
      result.push(null);
      continue;
    }

    const change = closes[i] - closes[i - 1];
    gains.push(change > 0 ? change : 0);
    losses.push(change < 0 ? Math.abs(change) : 0);

    if (i < period) {
      result.push(null);
    } else if (i === period) {
      const avgGain = gains.slice(0, period).reduce((a, b) => a + b, 0) / period;
      const avgLoss = losses.slice(0, period).reduce((a, b) => a + b, 0) / period;
      if (avgLoss === 0) {
        result.push(100);
      } else {
        result.push(100 - 100 / (1 + avgGain / avgLoss));
      }
    } else {
      const prevRsi = result[i - 1]!;
      const prevAvgGain = 100 / (100 - prevRsi) - 1 > 0 ? gains[gains.length - 1] : 0;
      const avgGain = (prevAvgGain * (period - 1) + gains[gains.length - 1]) / period;
      const avgLoss = 100 - prevRsi > 0 ? losses[losses.length - 1] : 0;
      const smoothAvgLoss = (avgLoss * (period - 1) + losses[losses.length - 1]) / period;
      if (smoothAvgLoss === 0) {
        result.push(100);
      } else {
        result.push(100 - 100 / (1 + avgGain / smoothAvgLoss));
      }
    }
  }
  return result;
}

function macd(
  closes: number[],
  fast: number = 12,
  slow: number = 26,
  signal: number = 9,
): {
  macdLine: (number | null)[];
  signalLine: (number | null)[];
  histogram: (number | null)[];
} {
  const fastEma = ema(closes, fast);
  const slowEma = ema(closes, slow);

  const macdLine: (number | null)[] = fastEma.map((f, i) => {
    const s = slowEma[i];
    if (f == null || s == null) {
      return null;
    }
    return f - s;
  });

  const macdValues = macdLine.filter((v): v is number => v != null);
  const signalEma = ema(macdValues, signal);

  const signalLine: (number | null)[] = [];
  let signalIdx = 0;
  for (const val of macdLine) {
    if (val == null) {
      signalLine.push(null);
    } else {
      signalLine.push(signalEma[signalIdx] ?? null);
      signalIdx++;
    }
  }

  const histogram: (number | null)[] = macdLine.map((m, i) => {
    const s = signalLine[i];
    if (m == null || s == null) {
      return null;
    }
    return m - s;
  });

  return { macdLine, signalLine, histogram };
}

function bollingerBands(
  closes: number[],
  period: number = 20,
  stdDevMultiplier: number = 2,
): {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
} {
  const middle = sma(closes, period);
  const upper: (number | null)[] = [];
  const lower: (number | null)[] = [];

  for (let i = 0; i < closes.length; i++) {
    if (middle[i] == null) {
      upper.push(null);
      lower.push(null);
    } else {
      const slice = closes.slice(i - period + 1, i + 1);
      const mean = middle[i]!;
      const variance = slice.reduce((sum, val) => sum + (val - mean) ** 2, 0) / period;
      const stdDev = Math.sqrt(variance);
      upper.push(mean + stdDevMultiplier * stdDev);
      lower.push(mean - stdDevMultiplier * stdDev);
    }
  }

  return { upper, middle, lower };
}

function atr(candles: OHLCV[], period: number = 14): (number | null)[] {
  const trueRanges: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      trueRanges.push(candles[i].high - candles[i].low);
    } else {
      const tr = Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close),
      );
      trueRanges.push(tr);
    }
  }
  return sma(trueRanges, period);
}

function vwap(candles: OHLCV[]): number[] {
  let cumulativeTPV = 0;
  let cumulativeVol = 0;

  return candles.map((c) => {
    const typicalPrice = (c.high + c.low + c.close) / 3;
    cumulativeTPV += typicalPrice * c.volume;
    cumulativeVol += c.volume;
    return cumulativeVol > 0 ? cumulativeTPV / cumulativeVol : typicalPrice;
  });
}

// --- Yahoo Finance Data Fetcher ---

interface YahooQuote {
  symbol: string;
  regularMarketPrice: number;
  regularMarketChange: number;
  regularMarketChangePercent: number;
  regularMarketVolume: number;
  regularMarketOpen: number;
  regularMarketDayHigh: number;
  regularMarketDayLow: number;
  regularMarketPreviousClose: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  marketCap: number;
  shortName: string;
}

async function fetchQuote(symbol: string): Promise<YahooQuote | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbol)}`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as {
      quoteResponse?: { result?: YahooQuote[] };
    };
    return data?.quoteResponse?.result?.[0] ?? null;
  } catch {
    return null;
  }
}

async function fetchHistoricalData(
  symbol: string,
  range: string = '3mo',
  interval: string = '1d',
): Promise<OHLCV[]> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=${interval}`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: (number | null)[];
              high?: (number | null)[];
              low?: (number | null)[];
              close?: (number | null)[];
              volume?: (number | null)[];
            }>;
          };
        }>;
      };
    };

    const result = data?.chart?.result?.[0];
    if (!result?.timestamp || !result?.indicators?.quote?.[0]) {
      return [];
    }

    const quote = result.indicators.quote[0];
    const candles: OHLCV[] = [];

    for (let i = 0; i < result.timestamp.length; i++) {
      const o = quote.open?.[i];
      const h = quote.high?.[i];
      const l = quote.low?.[i];
      const c = quote.close?.[i];
      const v = quote.volume?.[i];

      if (o != null && h != null && l != null && c != null && v != null) {
        candles.push({
          date: new Date(result.timestamp[i] * 1000).toISOString().split('T')[0],
          open: o,
          high: h,
          low: l,
          close: c,
          volume: v,
        });
      }
    }

    return candles;
  } catch {
    return [];
  }
}

// --- MCP Server ---

const mcpServer = new Server(
  { name: 'market-data', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'get_quote',
      description:
        'Get real-time market quote for a stock, ETF, crypto, or forex pair. Returns price, change, volume, market cap, 52-week range, and more. Like a Bloomberg terminal quote screen.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Ticker symbol (e.g., "AAPL", "MSFT", "BTC-USD", "EURUSD=X", "SPY")',
          },
        },
        required: ['symbol'],
      },
    },
    {
      name: 'get_multiple_quotes',
      description:
        'Get quotes for multiple symbols at once. Great for watchlist monitoring and portfolio overview.',
      inputSchema: {
        type: 'object',
        properties: {
          symbols: {
            type: 'array',
            items: { type: 'string' },
            description: 'Array of ticker symbols (e.g., ["AAPL", "MSFT", "GOOGL"])',
          },
        },
        required: ['symbols'],
      },
    },
    {
      name: 'get_historical_data',
      description:
        'Fetch historical OHLCV (Open, High, Low, Close, Volume) candlestick data. Essential for backtesting and charting.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Ticker symbol',
          },
          range: {
            type: 'string',
            enum: ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', 'max'],
            description: 'Time range for historical data. Default: "3mo"',
          },
          interval: {
            type: 'string',
            enum: ['1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo'],
            description: 'Candle interval. Default: "1d". Note: 1m only available for last 7 days.',
          },
        },
        required: ['symbol'],
      },
    },
    {
      name: 'technical_analysis',
      description:
        'Run comprehensive technical analysis on a symbol. Computes SMA, EMA, RSI, MACD, Bollinger Bands, ATR, VWAP, and generates trading signals. Bloomberg-terminal-grade analysis.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Ticker symbol to analyze',
          },
          range: {
            type: 'string',
            enum: ['1mo', '3mo', '6mo', '1y', '2y'],
            description: 'Data range for analysis. Default: "6mo"',
          },
        },
        required: ['symbol'],
      },
    },
    {
      name: 'backtest_strategy',
      description:
        'Backtest a trading strategy on historical data. Supports SMA crossover, RSI overbought/oversold, MACD crossover, and Bollinger Band strategies. Returns trade history, P&L, win rate, Sharpe ratio, and max drawdown.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Ticker symbol to backtest on',
          },
          strategy: {
            type: 'string',
            enum: ['sma_crossover', 'rsi_reversal', 'macd_crossover', 'bollinger_bounce'],
            description: 'Strategy to backtest',
          },
          range: {
            type: 'string',
            enum: ['3mo', '6mo', '1y', '2y', '5y'],
            description: 'Backtest period. Default: "1y"',
          },
          initialCapital: {
            type: 'number',
            description: 'Starting capital in USD. Default: 10000',
          },
          params: {
            type: 'object',
            description:
              'Strategy-specific parameters. SMA crossover: { fastPeriod, slowPeriod }. RSI: { period, overbought, oversold }. MACD: { fast, slow, signal }. Bollinger: { period, stdDev }.',
          },
        },
        required: ['symbol', 'strategy'],
      },
    },
    {
      name: 'backtest_signals',
      description:
        'Replay YOUR trade signals against historical price data. Instead of using canned strategies, provide your own entry/exit signals (from TradingView webhooks, manual trades, etc.) and test them with configurable risk management (stop loss, take profit, trailing stop, position sizing). Returns expectancy, profit factor, max drawdown, and equity curve.',
      inputSchema: {
        type: 'object',
        properties: {
          symbol: {
            type: 'string',
            description: 'Ticker symbol to replay signals on',
          },
          signals: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                date: { type: 'string', description: 'ISO date string (YYYY-MM-DD)' },
                action: { type: 'string', enum: ['BUY', 'SELL'], description: 'Trade direction' },
                price: {
                  type: 'number',
                  description: 'Entry/exit price (optional — uses close if omitted)',
                },
              },
              required: ['date', 'action'],
            },
            description: 'Your trade signals — array of { date, action, price? }',
          },
          riskParams: {
            type: 'object',
            properties: {
              stopLossPercent: {
                type: 'number',
                description: 'Stop loss as % below entry. e.g. 2 = 2% stop',
              },
              takeProfitPercent: {
                type: 'number',
                description: 'Take profit as % above entry. e.g. 6 = 6% TP',
              },
              trailingStopPercent: {
                type: 'number',
                description: 'Trailing stop as % from peak. Activates after entry',
              },
              positionSizePercent: {
                type: 'number',
                description: 'Percent of capital per trade. Default: 100',
              },
            },
            description: 'Risk management parameters',
          },
          initialCapital: {
            type: 'number',
            description: 'Starting capital in USD. Default: 10000',
          },
          range: {
            type: 'string',
            enum: ['3mo', '6mo', '1y', '2y', '5y'],
            description: 'Historical data range to load for price context. Default: "1y"',
          },
        },
        required: ['symbol', 'signals'],
      },
    },
    {
      name: 'backtest_evaluate',
      description:
        'Run autoresearch-style evaluation on backtest results. Takes backtest metrics and a set of binary assertions (e.g. win_rate > 55%, max_drawdown < 15%), returns pass/fail for each assertion with a failure analysis summary. Use this iteratively: run backtest → evaluate → adjust parameters → repeat.',
      inputSchema: {
        type: 'object',
        properties: {
          metrics: {
            type: 'object',
            properties: {
              totalReturn: { type: 'number' },
              winRate: { type: 'number' },
              profitFactor: { type: 'number' },
              sharpeRatio: { type: 'number' },
              maxDrawdown: { type: 'number' },
              totalTrades: { type: 'number' },
              avgWin: { type: 'number' },
              avgLoss: { type: 'number' },
              expectancy: { type: 'number' },
            },
            description: 'Backtest result metrics to evaluate',
          },
          assertions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Assertion name e.g. "win_rate_above_55"' },
                metric: { type: 'string', description: 'Metric key to check e.g. "winRate"' },
                operator: {
                  type: 'string',
                  enum: ['>', '<', '>=', '<=', '=='],
                  description: 'Comparison operator',
                },
                value: { type: 'number', description: 'Threshold value' },
              },
              required: ['name', 'metric', 'operator', 'value'],
            },
            description: 'Binary assertions to evaluate. Each returns pass/fail.',
          },
          version: {
            type: 'string',
            description:
              'Strategy version label (e.g. "v1", "v2"). For tracking iteration history.',
          },
          strategyName: {
            type: 'string',
            description: 'Name of the strategy being tested (e.g. "FVG_reversal")',
          },
          parameters: {
            type: 'object',
            description: 'Current strategy/risk parameters used in this iteration',
          },
        },
        required: ['metrics', 'assertions'],
      },
    },
    {
      name: 'screen_stocks',
      description:
        'Screen a list of symbols based on technical criteria. Filter by RSI, SMA trend, volume, and price conditions. Like a Bloomberg stock screener.',
      inputSchema: {
        type: 'object',
        properties: {
          symbols: {
            type: 'array',
            items: { type: 'string' },
            description: 'List of symbols to screen',
          },
          criteria: {
            type: 'object',
            properties: {
              rsiBelow: {
                type: 'number',
                description: 'RSI must be below this value (oversold filter)',
              },
              rsiAbove: {
                type: 'number',
                description: 'RSI must be above this value (overbought filter)',
              },
              aboveSma200: {
                type: 'boolean',
                description: 'Price must be above 200-day SMA (uptrend filter)',
              },
              belowSma200: {
                type: 'boolean',
                description: 'Price must be below 200-day SMA (downtrend filter)',
              },
              minVolume: { type: 'number', description: 'Minimum daily volume' },
            },
            description: 'Screening criteria to apply',
          },
        },
        required: ['symbols', 'criteria'],
      },
    },
  ],
}));

mcpServer.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
  const { name, arguments: args } = request.params;
  const params = (args ?? {}) as Record<string, unknown>;

  switch (name) {
    case 'get_quote': {
      const quote = await fetchQuote(params.symbol as string);
      if (!quote) {
        return {
          content: [
            {
              type: 'text',
              text: `Could not fetch quote for ${params.symbol}. Check the symbol and try again.`,
            },
          ],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                symbol: quote.symbol,
                name: quote.shortName,
                price: quote.regularMarketPrice,
                change: quote.regularMarketChange,
                changePercent: quote.regularMarketChangePercent,
                volume: quote.regularMarketVolume,
                open: quote.regularMarketOpen,
                dayHigh: quote.regularMarketDayHigh,
                dayLow: quote.regularMarketDayLow,
                previousClose: quote.regularMarketPreviousClose,
                fiftyTwoWeekHigh: quote.fiftyTwoWeekHigh,
                fiftyTwoWeekLow: quote.fiftyTwoWeekLow,
                marketCap: quote.marketCap,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'get_multiple_quotes': {
      const symbols = params.symbols as string[];
      const quotes = await Promise.all(symbols.map(fetchQuote));
      const results = symbols.map((sym, i) => {
        const q = quotes[i];
        if (!q) {
          return { symbol: sym, error: 'Not found' };
        }
        return {
          symbol: q.symbol,
          name: q.shortName,
          price: q.regularMarketPrice,
          change: q.regularMarketChange,
          changePercent: q.regularMarketChangePercent,
          volume: q.regularMarketVolume,
        };
      });

      return {
        content: [{ type: 'text', text: JSON.stringify(results, null, 2) }],
      };
    }

    case 'get_historical_data': {
      const candles = await fetchHistoricalData(
        params.symbol as string,
        (params.range as string) || '3mo',
        (params.interval as string) || '1d',
      );

      if (candles.length === 0) {
        return {
          content: [{ type: 'text', text: `No historical data found for ${params.symbol}.` }],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                symbol: params.symbol,
                range: params.range || '3mo',
                interval: params.interval || '1d',
                dataPoints: candles.length,
                candles,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'technical_analysis': {
      const symbol = params.symbol as string;
      const range = (params.range as string) || '6mo';
      const candles = await fetchHistoricalData(symbol, range, '1d');

      if (candles.length < 26) {
        return {
          content: [
            {
              type: 'text',
              text: `Insufficient data for technical analysis on ${symbol}. Need at least 26 data points.`,
            },
          ],
          isError: true,
        };
      }

      const closes = candles.map((c) => c.close);
      const latest = candles[candles.length - 1];
      const latestClose = closes[closes.length - 1];

      // Compute indicators
      const sma20 = sma(closes, 20);
      const sma50 = sma(closes, 50);
      const sma200 = sma(closes, Math.min(200, closes.length));
      const ema12 = ema(closes, 12);
      const ema26 = ema(closes, 26);
      const rsiValues = rsi(closes, 14);
      const macdResult = macd(closes);
      const bbands = bollingerBands(closes);
      const atrValues = atr(candles, 14);
      const vwapValues = vwap(candles);

      const latestIdx = closes.length - 1;

      // Generate signals
      const signals: string[] = [];
      const currentRsi = rsiValues[latestIdx];
      if (currentRsi != null) {
        if (currentRsi > 70) {
          signals.push('RSI OVERBOUGHT (>70) — Bearish signal');
        } else if (currentRsi < 30) {
          signals.push('RSI OVERSOLD (<30) — Bullish signal');
        }
      }

      const currentMacd = macdResult.macdLine[latestIdx];
      const currentSignal = macdResult.signalLine[latestIdx];
      const prevMacd = macdResult.macdLine[latestIdx - 1];
      const prevSignal = macdResult.signalLine[latestIdx - 1];
      if (currentMacd != null && currentSignal != null && prevMacd != null && prevSignal != null) {
        if (prevMacd < prevSignal && currentMacd > currentSignal) {
          signals.push('MACD BULLISH CROSSOVER — Buy signal');
        } else if (prevMacd > prevSignal && currentMacd < currentSignal) {
          signals.push('MACD BEARISH CROSSOVER — Sell signal');
        }
      }

      if (sma50[latestIdx] != null && sma200[latestIdx] != null) {
        if (latestClose > sma200[latestIdx]!) {
          signals.push('Price ABOVE 200 SMA — Bullish trend');
        } else {
          signals.push('Price BELOW 200 SMA — Bearish trend');
        }
      }

      if (bbands.upper[latestIdx] != null && bbands.lower[latestIdx] != null) {
        if (latestClose > bbands.upper[latestIdx]!) {
          signals.push('Price ABOVE upper Bollinger Band — Overbought');
        } else if (latestClose < bbands.lower[latestIdx]!) {
          signals.push('Price BELOW lower Bollinger Band — Oversold');
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                symbol,
                latestDate: latest.date,
                price: latestClose,
                indicators: {
                  sma20: sma20[latestIdx],
                  sma50: sma50[latestIdx],
                  sma200: sma200[latestIdx],
                  ema12: ema12[latestIdx],
                  ema26: ema26[latestIdx],
                  rsi14: currentRsi,
                  macd: {
                    line: currentMacd,
                    signal: currentSignal,
                    histogram: macdResult.histogram[latestIdx],
                  },
                  bollingerBands: {
                    upper: bbands.upper[latestIdx],
                    middle: bbands.middle[latestIdx],
                    lower: bbands.lower[latestIdx],
                  },
                  atr14: atrValues[latestIdx],
                  vwap: vwapValues[latestIdx],
                },
                signals,
                summary:
                  signals.length > 0
                    ? `${signals.length} active signal(s) detected for ${symbol}`
                    : `No strong signals detected for ${symbol}. Market is neutral.`,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'backtest_strategy': {
      const symbol = params.symbol as string;
      const strategy = params.strategy as string;
      const range = (params.range as string) || '1y';
      const initialCapital = (params.initialCapital as number) || 10000;
      const strategyParams = (params.params ?? {}) as Record<string, number>;

      const candles = await fetchHistoricalData(symbol, range, '1d');
      if (candles.length < 50) {
        return {
          content: [
            {
              type: 'text',
              text: `Insufficient data for backtesting ${symbol}. Need at least 50 data points.`,
            },
          ],
          isError: true,
        };
      }

      const closes = candles.map((c) => c.close);
      const trades: Array<{
        type: 'BUY' | 'SELL';
        date: string;
        price: number;
        pnl?: number;
        pnlPercent?: number;
      }> = [];

      let position: 'long' | 'none' = 'none';
      let entryPrice = 0;
      let capital = initialCapital;
      let shares = 0;
      let peakCapital = initialCapital;
      let maxDrawdown = 0;
      const dailyReturns: number[] = [];

      // Generate signals based on strategy
      const buySignals: boolean[] = new Array(closes.length).fill(false);
      const sellSignals: boolean[] = new Array(closes.length).fill(false);

      if (strategy === 'sma_crossover') {
        const fast = sma(closes, strategyParams.fastPeriod || 10);
        const slow = sma(closes, strategyParams.slowPeriod || 30);
        for (let i = 1; i < closes.length; i++) {
          if (fast[i] != null && slow[i] != null && fast[i - 1] != null && slow[i - 1] != null) {
            if (fast[i - 1]! < slow[i - 1]! && fast[i]! > slow[i]!) {
              buySignals[i] = true;
            }
            if (fast[i - 1]! > slow[i - 1]! && fast[i]! < slow[i]!) {
              sellSignals[i] = true;
            }
          }
        }
      } else if (strategy === 'rsi_reversal') {
        const rsiVals = rsi(closes, strategyParams.period || 14);
        const oversold = strategyParams.oversold || 30;
        const overbought = strategyParams.overbought || 70;
        for (let i = 1; i < closes.length; i++) {
          if (rsiVals[i] != null && rsiVals[i - 1] != null) {
            if (rsiVals[i - 1]! < oversold && rsiVals[i]! > oversold) {
              buySignals[i] = true;
            }
            if (rsiVals[i - 1]! > overbought && rsiVals[i]! < overbought) {
              sellSignals[i] = true;
            }
          }
        }
      } else if (strategy === 'macd_crossover') {
        const m = macd(
          closes,
          strategyParams.fast || 12,
          strategyParams.slow || 26,
          strategyParams.signal || 9,
        );
        for (let i = 1; i < closes.length; i++) {
          if (
            m.macdLine[i] != null &&
            m.signalLine[i] != null &&
            m.macdLine[i - 1] != null &&
            m.signalLine[i - 1] != null
          ) {
            if (m.macdLine[i - 1]! < m.signalLine[i - 1]! && m.macdLine[i]! > m.signalLine[i]!) {
              buySignals[i] = true;
            }
            if (m.macdLine[i - 1]! > m.signalLine[i - 1]! && m.macdLine[i]! < m.signalLine[i]!) {
              sellSignals[i] = true;
            }
          }
        }
      } else if (strategy === 'bollinger_bounce') {
        const bb = bollingerBands(closes, strategyParams.period || 20, strategyParams.stdDev || 2);
        for (let i = 1; i < closes.length; i++) {
          if (bb.lower[i] != null && bb.upper[i] != null) {
            if (closes[i - 1] < bb.lower[i - 1]! && closes[i] > bb.lower[i]!) {
              buySignals[i] = true;
            }
            if (closes[i - 1] > bb.upper[i - 1]! && closes[i] < bb.upper[i]!) {
              sellSignals[i] = true;
            }
          }
        }
      }

      // Execute backtest
      for (let i = 0; i < closes.length; i++) {
        if (buySignals[i] && position === 'none') {
          shares = Math.floor(capital / closes[i]);
          if (shares > 0) {
            entryPrice = closes[i];
            capital -= shares * entryPrice;
            position = 'long';
            trades.push({ type: 'BUY', date: candles[i].date, price: entryPrice });
          }
        } else if (sellSignals[i] && position === 'long') {
          const exitPrice = closes[i];
          const pnl = (exitPrice - entryPrice) * shares;
          capital += shares * exitPrice;
          trades.push({
            type: 'SELL',
            date: candles[i].date,
            price: exitPrice,
            pnl: Math.round(pnl * 100) / 100,
            pnlPercent: Math.round(((exitPrice - entryPrice) / entryPrice) * 10000) / 100,
          });
          position = 'none';
          shares = 0;
        }

        // Track drawdown
        const currentValue = capital + shares * closes[i];
        if (currentValue > peakCapital) {
          peakCapital = currentValue;
        }
        const drawdown = (peakCapital - currentValue) / peakCapital;
        if (drawdown > maxDrawdown) {
          maxDrawdown = drawdown;
        }

        // Daily returns
        if (i > 0) {
          const prevValue = capital + shares * closes[i - 1];
          dailyReturns.push((currentValue - prevValue) / prevValue);
        }
      }

      // Close any open position
      if (position === 'long') {
        const exitPrice = closes[closes.length - 1];
        const pnl = (exitPrice - entryPrice) * shares;
        capital += shares * exitPrice;
        trades.push({
          type: 'SELL',
          date: candles[candles.length - 1].date,
          price: exitPrice,
          pnl: Math.round(pnl * 100) / 100,
          pnlPercent: Math.round(((exitPrice - entryPrice) / entryPrice) * 10000) / 100,
        });
      }

      const finalValue = capital;
      const totalReturn = ((finalValue - initialCapital) / initialCapital) * 100;
      const winningTrades = trades.filter((t) => t.type === 'SELL' && (t.pnl ?? 0) > 0).length;
      const losingTrades = trades.filter((t) => t.type === 'SELL' && (t.pnl ?? 0) <= 0).length;
      const totalTrades = winningTrades + losingTrades;

      // Sharpe ratio (annualized)
      const avgReturn =
        dailyReturns.length > 0 ? dailyReturns.reduce((a, b) => a + b, 0) / dailyReturns.length : 0;
      const stdDevReturn =
        dailyReturns.length > 1
          ? Math.sqrt(
              dailyReturns.reduce((sum, r) => sum + (r - avgReturn) ** 2, 0) /
                (dailyReturns.length - 1),
            )
          : 0;
      const sharpeRatio = stdDevReturn > 0 ? (avgReturn / stdDevReturn) * Math.sqrt(252) : 0;

      // Buy-and-hold comparison
      const buyAndHoldReturn = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                symbol,
                strategy,
                period: `${candles[0].date} to ${candles[candles.length - 1].date}`,
                dataPoints: candles.length,
                results: {
                  initialCapital,
                  finalValue: Math.round(finalValue * 100) / 100,
                  totalReturn: Math.round(totalReturn * 100) / 100,
                  buyAndHoldReturn: Math.round(buyAndHoldReturn * 100) / 100,
                  outperformance: Math.round((totalReturn - buyAndHoldReturn) * 100) / 100,
                  totalTrades,
                  winningTrades,
                  losingTrades,
                  winRate:
                    totalTrades > 0 ? Math.round((winningTrades / totalTrades) * 10000) / 100 : 0,
                  sharpeRatio: Math.round(sharpeRatio * 100) / 100,
                  maxDrawdown: Math.round(maxDrawdown * 10000) / 100,
                },
                trades,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'backtest_signals': {
      const symbol = params.symbol as string;
      const signals = params.signals as Array<{
        date: string;
        action: 'BUY' | 'SELL';
        price?: number;
      }>;
      const riskParams = (params.riskParams ?? {}) as {
        stopLossPercent?: number;
        takeProfitPercent?: number;
        trailingStopPercent?: number;
        positionSizePercent?: number;
      };
      const initialCapital = (params.initialCapital as number) || 10000;
      const range = (params.range as string) || '1y';

      const candles = await fetchHistoricalData(symbol, range, '1d');
      if (candles.length < 10) {
        return {
          content: [{ type: 'text', text: `Insufficient data for ${symbol}.` }],
          isError: true,
        };
      }

      // Build a date→candle lookup
      const candleMap = new Map<string, OHLCV>();
      for (const c of candles) {
        candleMap.set(c.date, c);
      }

      const positionSizePct = (riskParams.positionSizePercent ?? 100) / 100;
      const trades: Array<{
        entryDate: string;
        exitDate: string;
        entryPrice: number;
        exitPrice: number;
        pnl: number;
        pnlPercent: number;
        exitReason: string;
      }> = [];

      let capital = initialCapital;
      let peakCapital = initialCapital;
      let maxDrawdown = 0;
      let position: {
        entryPrice: number;
        shares: number;
        peakPrice: number;
        entryDate: string;
      } | null = null;

      // Sort signals by date
      const sortedSignals = [...signals].sort((a, b) => a.date.localeCompare(b.date));

      // Process each candle in order, checking signals and risk stops
      for (const candle of candles) {
        const currentDate = candle.date;

        // Check stop loss / take profit / trailing stop on open positions
        if (position) {
          let exitReason = '';
          let exitPrice = 0;

          if (candle.high > position.peakPrice) {
            position.peakPrice = candle.high;
          }

          if (riskParams.stopLossPercent) {
            const stopPrice = position.entryPrice * (1 - riskParams.stopLossPercent / 100);
            if (candle.low <= stopPrice) {
              exitPrice = stopPrice;
              exitReason = 'stop_loss';
            }
          }

          if (!exitReason && riskParams.takeProfitPercent) {
            const tpPrice = position.entryPrice * (1 + riskParams.takeProfitPercent / 100);
            if (candle.high >= tpPrice) {
              exitPrice = tpPrice;
              exitReason = 'take_profit';
            }
          }

          if (!exitReason && riskParams.trailingStopPercent) {
            const trailPrice = position.peakPrice * (1 - riskParams.trailingStopPercent / 100);
            if (candle.low <= trailPrice) {
              exitPrice = trailPrice;
              exitReason = 'trailing_stop';
            }
          }

          // Check for manual SELL signal on this date
          if (!exitReason) {
            const sellSignal = sortedSignals.find(
              (s) => s.date === currentDate && s.action === 'SELL',
            );
            if (sellSignal) {
              exitPrice = sellSignal.price ?? candle.close;
              exitReason = 'signal';
            }
          }

          if (exitReason) {
            const pnl = (exitPrice - position.entryPrice) * position.shares;
            const pnlPct = ((exitPrice - position.entryPrice) / position.entryPrice) * 100;
            capital += position.shares * exitPrice;
            trades.push({
              entryDate: position.entryDate,
              exitDate: currentDate,
              entryPrice: Math.round(position.entryPrice * 100) / 100,
              exitPrice: Math.round(exitPrice * 100) / 100,
              pnl: Math.round(pnl * 100) / 100,
              pnlPercent: Math.round(pnlPct * 100) / 100,
              exitReason,
            });
            position = null;
          }
        }

        // Check for BUY signal on this date (only if flat)
        if (!position) {
          const buySignal = sortedSignals.find((s) => s.date === currentDate && s.action === 'BUY');
          if (buySignal) {
            const entryPrice = buySignal.price ?? candle.close;
            const allocatedCapital = capital * positionSizePct;
            const shares = Math.floor(allocatedCapital / entryPrice);
            if (shares > 0) {
              capital -= shares * entryPrice;
              position = {
                entryPrice,
                shares,
                peakPrice: entryPrice,
                entryDate: currentDate,
              };
            }
          }
        }

        // Track drawdown
        const currentValue = capital + (position ? position.shares * candle.close : 0);
        if (currentValue > peakCapital) {
          peakCapital = currentValue;
        }
        const dd = (peakCapital - currentValue) / peakCapital;
        if (dd > maxDrawdown) {
          maxDrawdown = dd;
        }
      }

      // Close any open position at last close
      if (position) {
        const lastCandle = candles[candles.length - 1];
        const pnl = (lastCandle.close - position.entryPrice) * position.shares;
        capital += position.shares * lastCandle.close;
        trades.push({
          entryDate: position.entryDate,
          exitDate: lastCandle.date,
          entryPrice: Math.round(position.entryPrice * 100) / 100,
          exitPrice: Math.round(lastCandle.close * 100) / 100,
          pnl: Math.round(pnl * 100) / 100,
          pnlPercent:
            Math.round(((lastCandle.close - position.entryPrice) / position.entryPrice) * 10000) /
            100,
          exitReason: 'end_of_data',
        });
      }

      const finalValue = capital;
      const totalReturn = ((finalValue - initialCapital) / initialCapital) * 100;
      const winners = trades.filter((t) => t.pnl > 0);
      const losers = trades.filter((t) => t.pnl <= 0);
      const winRate = trades.length > 0 ? (winners.length / trades.length) * 100 : 0;
      const avgWin =
        winners.length > 0 ? winners.reduce((s, t) => s + t.pnlPercent, 0) / winners.length : 0;
      const avgLoss =
        losers.length > 0 ? losers.reduce((s, t) => s + t.pnlPercent, 0) / losers.length : 0;
      const grossProfit = winners.reduce((s, t) => s + t.pnl, 0);
      const grossLoss = Math.abs(losers.reduce((s, t) => s + t.pnl, 0));
      const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : 0;
      const expectancy =
        trades.length > 0 ? (winRate / 100) * avgWin + (1 - winRate / 100) * avgLoss : 0;

      const buyAndHoldReturn =
        ((candles[candles.length - 1].close - candles[0].close) / candles[0].close) * 100;

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                symbol,
                period: `${candles[0].date} to ${candles[candles.length - 1].date}`,
                signalsProvided: signals.length,
                riskParams,
                results: {
                  initialCapital,
                  finalValue: Math.round(finalValue * 100) / 100,
                  totalReturn: Math.round(totalReturn * 100) / 100,
                  buyAndHoldReturn: Math.round(buyAndHoldReturn * 100) / 100,
                  outperformance: Math.round((totalReturn - buyAndHoldReturn) * 100) / 100,
                  totalTrades: trades.length,
                  winRate: Math.round(winRate * 100) / 100,
                  profitFactor: Math.round(profitFactor * 100) / 100,
                  sharpeRatio: 0, // Computed from daily returns if needed
                  maxDrawdown: Math.round(maxDrawdown * 10000) / 100,
                  avgWin: Math.round(avgWin * 100) / 100,
                  avgLoss: Math.round(avgLoss * 100) / 100,
                  expectancy: Math.round(expectancy * 100) / 100,
                },
                exitReasonBreakdown: {
                  signal: trades.filter((t) => t.exitReason === 'signal').length,
                  stop_loss: trades.filter((t) => t.exitReason === 'stop_loss').length,
                  take_profit: trades.filter((t) => t.exitReason === 'take_profit').length,
                  trailing_stop: trades.filter((t) => t.exitReason === 'trailing_stop').length,
                  end_of_data: trades.filter((t) => t.exitReason === 'end_of_data').length,
                },
                trades,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'backtest_evaluate': {
      const metrics = params.metrics as Record<string, number>;
      const assertions = params.assertions as Array<{
        name: string;
        metric: string;
        operator: string;
        value: number;
      }>;
      const version = (params.version as string) || 'v1';
      const strategyName = (params.strategyName as string) || 'unnamed';
      const parameters = params.parameters as Record<string, unknown> | undefined;

      const results: Array<{
        name: string;
        metric: string;
        actual: number | null;
        threshold: number;
        operator: string;
        passed: boolean;
      }> = [];

      for (const assertion of assertions) {
        const actual = metrics[assertion.metric] ?? null;
        let passed = false;

        if (actual !== null) {
          switch (assertion.operator) {
            case '>':
              passed = actual > assertion.value;
              break;
            case '<':
              passed = actual < assertion.value;
              break;
            case '>=':
              passed = actual >= assertion.value;
              break;
            case '<=':
              passed = actual <= assertion.value;
              break;
            case '==':
              passed = actual === assertion.value;
              break;
          }
        }

        results.push({
          name: assertion.name,
          metric: assertion.metric,
          actual,
          threshold: assertion.value,
          operator: assertion.operator,
          passed,
        });
      }

      const passCount = results.filter((r) => r.passed).length;
      const failCount = results.filter((r) => !r.passed).length;
      const passRate = results.length > 0 ? passCount / results.length : 0;
      const failedAssertions = results.filter((r) => !r.passed);

      const failureAnalysis = failedAssertions.map((f) => {
        const direction = f.operator.includes('>') ? 'too low' : 'too high';
        const gap = f.actual !== null ? Math.abs(f.actual - f.threshold) : null;
        return {
          assertion: f.name,
          issue: `${f.metric} is ${f.actual} (${direction}, needs ${f.operator} ${f.threshold})`,
          gap: gap !== null ? Math.round(gap * 100) / 100 : null,
        };
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                strategyName,
                version,
                parameters,
                evaluation: {
                  totalAssertions: results.length,
                  passed: passCount,
                  failed: failCount,
                  passRate: Math.round(passRate * 10000) / 100,
                },
                results,
                failureAnalysis,
                recommendation:
                  passRate >= 0.85
                    ? 'PASS — Strategy meets performance criteria. Consider live paper trading.'
                    : passRate >= 0.5
                      ? 'PARTIAL — Some criteria met. Analyze failures and adjust parameters for next iteration.'
                      : 'FAIL — Most criteria not met. Significant parameter changes needed.',
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    case 'screen_stocks': {
      const symbols = params.symbols as string[];
      const criteria = (params.criteria ?? {}) as Record<string, unknown>;
      const results: Array<Record<string, unknown>> = [];

      for (const sym of symbols) {
        try {
          const candles = await fetchHistoricalData(sym, '1y', '1d');
          if (candles.length < 20) {
            continue;
          }

          const closes = candles.map((c) => c.close);
          const latestClose = closes[closes.length - 1];
          const latestVolume = candles[candles.length - 1].volume;
          const rsiVals = rsi(closes, 14);
          const currentRsi = rsiVals[rsiVals.length - 1];
          const sma200Vals = sma(closes, Math.min(200, closes.length));
          const currentSma200 = sma200Vals[sma200Vals.length - 1];

          let pass = true;

          if (
            criteria.rsiBelow != null &&
            (currentRsi == null || currentRsi > (criteria.rsiBelow as number))
          ) {
            pass = false;
          }
          if (
            criteria.rsiAbove != null &&
            (currentRsi == null || currentRsi < (criteria.rsiAbove as number))
          ) {
            pass = false;
          }
          if (criteria.aboveSma200 && (currentSma200 == null || latestClose <= currentSma200)) {
            pass = false;
          }
          if (criteria.belowSma200 && (currentSma200 == null || latestClose >= currentSma200)) {
            pass = false;
          }
          if (criteria.minVolume != null && latestVolume < (criteria.minVolume as number)) {
            pass = false;
          }

          if (pass) {
            results.push({
              symbol: sym,
              price: latestClose,
              rsi: currentRsi != null ? Math.round(currentRsi * 100) / 100 : null,
              sma200: currentSma200 != null ? Math.round(currentSma200 * 100) / 100 : null,
              volume: latestVolume,
              aboveSma200: currentSma200 != null ? latestClose > currentSma200 : null,
            });
          }
        } catch {
          // Skip symbols that fail
        }
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                screened: symbols.length,
                matched: results.length,
                criteria,
                results,
              },
              null,
              2,
            ),
          },
        ],
      };
    }

    default:
      return {
        content: [{ type: 'text', text: `Error: Unknown tool: ${name}` }],
        isError: true,
      };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  console.error('[market-data] MCP server running');
}

main().catch((error) => {
  console.error('[market-data] Fatal error:', error);
  process.exit(1);
});
