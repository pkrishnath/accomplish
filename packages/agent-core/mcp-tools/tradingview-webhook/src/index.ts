#!/usr/bin/env node
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from '@modelcontextprotocol/sdk/types.js';
import { createServer, type IncomingMessage, type ServerResponse } from 'http';
import { spawn, type ChildProcess } from 'child_process';

const WEBHOOK_PORT = parseInt(process.env.TRADINGVIEW_WEBHOOK_PORT || '9230', 10);

// --- Cloudflare Tunnel ---

let tunnelProcess: ChildProcess | null = null;
let tunnelUrl: string | null = null;
let tunnelStatus: 'stopped' | 'starting' | 'running' | 'error' = 'stopped';
let tunnelError: string | null = null;

function startCloudfareTunnel(port: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (tunnelProcess) {
      if (tunnelUrl) {
        resolve(tunnelUrl);
        return;
      }
      reject(new Error('Tunnel is already starting'));
      return;
    }

    tunnelStatus = 'starting';
    tunnelError = null;

    // Use cloudflared quick tunnel (no account needed)
    const proc = spawn('cloudflared', ['tunnel', '--url', `http://localhost:${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    tunnelProcess = proc;
    let resolved = false;

    const handleOutput = (data: Buffer) => {
      const line = data.toString();
      console.error(`[cloudflared] ${line.trim()}`);

      // cloudflared outputs the tunnel URL to stderr
      const urlMatch = line.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
      if (urlMatch && !resolved) {
        resolved = true;
        tunnelUrl = urlMatch[0];
        tunnelStatus = 'running';
        console.error(`[tradingview-webhook] Tunnel active: ${tunnelUrl}`);
        resolve(tunnelUrl);
      }
    };

    proc.stdout?.on('data', handleOutput);
    proc.stderr?.on('data', handleOutput);

    proc.on('error', (err) => {
      tunnelStatus = 'error';
      tunnelError = err.message;
      tunnelProcess = null;
      if (!resolved) {
        resolved = true;
        reject(new Error(`Failed to start cloudflared: ${err.message}. Install it with: brew install cloudflared (macOS) or download from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/`));
      }
    });

    proc.on('exit', (code) => {
      if (!resolved) {
        resolved = true;
        tunnelStatus = 'error';
        tunnelError = `cloudflared exited with code ${code}`;
        reject(new Error(tunnelError));
      } else {
        tunnelStatus = 'stopped';
        tunnelUrl = null;
      }
      tunnelProcess = null;
    });

    // Timeout after 30 seconds
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        tunnelStatus = 'error';
        tunnelError = 'Tunnel startup timed out after 30s';
        reject(new Error(tunnelError));
      }
    }, 30000);
  });
}

function stopCloudfareTunnel(): void {
  if (tunnelProcess) {
    tunnelProcess.kill('SIGTERM');
    tunnelProcess = null;
    tunnelUrl = null;
    tunnelStatus = 'stopped';
    tunnelError = null;
  }
}

interface TradingViewAlert {
  id: string;
  timestamp: string;
  ticker: string;
  exchange?: string;
  interval?: string;
  action: string;
  price?: number;
  volume?: number;
  strategy?: string;
  rawPayload: Record<string, unknown>;
}

// In-memory alert store (most recent 500 alerts)
const MAX_ALERTS = 500;
const alerts: TradingViewAlert[] = [];
let alertIdCounter = 0;

function parseWebhookPayload(body: Record<string, unknown>): TradingViewAlert {
  alertIdCounter += 1;
  const now = new Date().toISOString();

  return {
    id: `tv-${alertIdCounter}-${Date.now()}`,
    timestamp: (body.timestamp as string) || now,
    ticker: (body.ticker as string) || (body.symbol as string) || 'UNKNOWN',
    exchange: body.exchange as string | undefined,
    interval: (body.interval as string) || (body.timeframe as string) || undefined,
    action: (body.action as string) || (body.order as string) || (body.signal as string) || 'alert',
    price: body.price != null ? Number(body.price) : (body.close != null ? Number(body.close) : undefined),
    volume: body.volume != null ? Number(body.volume) : undefined,
    strategy: (body.strategy as string) || (body.strategy_name as string) || undefined,
    rawPayload: body,
  };
}

function addAlert(alert: TradingViewAlert): void {
  alerts.unshift(alert);
  if (alerts.length > MAX_ALERTS) {
    alerts.length = MAX_ALERTS;
  }
}

// --- HTTP Webhook Server ---

function handleWebhook(req: IncomingMessage, res: ServerResponse): void {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method not allowed. Use POST.' }));
    return;
  }

  let body = '';
  req.on('data', (chunk: Buffer) => {
    body += chunk.toString();
  });

  req.on('end', () => {
    try {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      const alert = parseWebhookPayload(parsed);
      addAlert(alert);

      console.error(`[tradingview-webhook] Alert received: ${alert.ticker} ${alert.action} @ ${alert.price ?? 'N/A'}`);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', alertId: alert.id }));
    } catch {
      // Try plain text (TradingView can send plain text alerts)
      const textAlert: TradingViewAlert = {
        id: `tv-${++alertIdCounter}-${Date.now()}`,
        timestamp: new Date().toISOString(),
        ticker: 'UNKNOWN',
        action: body.trim() || 'alert',
        rawPayload: { text: body },
      };
      addAlert(textAlert);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', alertId: textAlert.id, note: 'Parsed as plain text' }));
    }
  });
}

const httpServer = createServer((req, res) => {
  // CORS headers for testing
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/webhook' || req.url === '/') {
    handleWebhook(req, res);
  } else if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'healthy', alertCount: alerts.length }));
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }
});

httpServer.listen(WEBHOOK_PORT, () => {
  console.error(`[tradingview-webhook] HTTP server listening on port ${WEBHOOK_PORT}`);
  console.error(`[tradingview-webhook] Webhook URL: http://localhost:${WEBHOOK_PORT}/webhook`);
});

// --- MCP Server ---

const server = new Server(
  { name: 'tradingview-webhook', version: '1.0.0' },
  { capabilities: { tools: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'get_tradingview_alerts',
      description:
        'Retrieve recent TradingView webhook alerts. Returns alerts received from TradingView via the webhook endpoint. Use this to check for new trading signals, price alerts, and strategy notifications.',
      inputSchema: {
        type: 'object',
        properties: {
          ticker: {
            type: 'string',
            description: 'Filter alerts by ticker symbol (e.g., "AAPL", "BTCUSD"). Case-insensitive.',
          },
          action: {
            type: 'string',
            description: 'Filter by action type (e.g., "buy", "sell", "long", "short").',
          },
          limit: {
            type: 'number',
            description: 'Maximum number of alerts to return. Default: 20, Max: 100.',
          },
          since: {
            type: 'string',
            description: 'ISO 8601 timestamp. Only return alerts after this time.',
          },
        },
      },
    },
    {
      name: 'get_webhook_status',
      description:
        'Check the status of the TradingView webhook receiver. Returns the webhook URL, port, and number of stored alerts.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'clear_alerts',
      description: 'Clear all stored TradingView alerts. Use after processing alerts to start fresh.',
      inputSchema: {
        type: 'object',
        properties: {
          ticker: {
            type: 'string',
            description: 'Only clear alerts for this specific ticker. Omit to clear all.',
          },
        },
      },
    },
    {
      name: 'simulate_alert',
      description:
        'Simulate a TradingView alert for testing. Creates an alert as if it came from a webhook.',
      inputSchema: {
        type: 'object',
        properties: {
          ticker: {
            type: 'string',
            description: 'Ticker symbol (e.g., "AAPL", "BTCUSD")',
          },
          action: {
            type: 'string',
            description: 'Trade action: "buy", "sell", "long", "short", or custom',
          },
          price: {
            type: 'number',
            description: 'Current price at alert time',
          },
          strategy: {
            type: 'string',
            description: 'Strategy name that triggered the alert',
          },
          interval: {
            type: 'string',
            description: 'Timeframe (e.g., "1m", "5m", "1h", "1D")',
          },
        },
        required: ['ticker', 'action'],
      },
    },
    {
      name: 'start_tunnel',
      description:
        'Start a Cloudflare Tunnel to expose the webhook server to the internet. This gives you a public URL that TradingView can send webhooks to. Requires `cloudflared` to be installed.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'stop_tunnel',
      description: 'Stop the Cloudflare Tunnel and remove the public webhook URL.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
    {
      name: 'get_tunnel_status',
      description: 'Get the current status of the Cloudflare Tunnel, including the public webhook URL if running.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
  const { name, arguments: args } = request.params;
  const params = (args ?? {}) as Record<string, unknown>;

  switch (name) {
    case 'get_tradingview_alerts': {
      let filtered = [...alerts];

      if (params.ticker) {
        const ticker = (params.ticker as string).toUpperCase();
        filtered = filtered.filter((a) => a.ticker.toUpperCase().includes(ticker));
      }

      if (params.action) {
        const action = (params.action as string).toLowerCase();
        filtered = filtered.filter((a) => a.action.toLowerCase().includes(action));
      }

      if (params.since) {
        const sinceDate = new Date(params.since as string).getTime();
        filtered = filtered.filter((a) => new Date(a.timestamp).getTime() > sinceDate);
      }

      const limit = Math.min(Math.max(1, Number(params.limit) || 20), 100);
      filtered = filtered.slice(0, limit);

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            totalStored: alerts.length,
            returned: filtered.length,
            alerts: filtered,
          }, null, 2),
        }],
      };
    }

    case 'get_webhook_status': {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            status: 'running',
            webhookUrl: `http://localhost:${WEBHOOK_PORT}/webhook`,
            port: WEBHOOK_PORT,
            totalAlerts: alerts.length,
            latestAlert: alerts[0] ?? null,
            instructions: {
              tradingView: 'In TradingView, create an alert and set the Webhook URL to the webhookUrl above. Use JSON format for the alert message.',
              jsonTemplate: '{"ticker": "{{ticker}}", "action": "buy", "price": {{close}}, "volume": {{volume}}, "interval": "{{interval}}", "exchange": "{{exchange}}", "strategy": "My Strategy"}',
            },
          }, null, 2),
        }],
      };
    }

    case 'clear_alerts': {
      if (params.ticker) {
        const ticker = (params.ticker as string).toUpperCase();
        const before = alerts.length;
        const remaining = alerts.filter((a) => a.ticker.toUpperCase() !== ticker);
        alerts.length = 0;
        alerts.push(...remaining);
        return {
          content: [{
            type: 'text',
            text: `Cleared ${before - alerts.length} alerts for ${ticker}. ${alerts.length} alerts remaining.`,
          }],
        };
      }

      const count = alerts.length;
      alerts.length = 0;
      return {
        content: [{ type: 'text', text: `Cleared all ${count} alerts.` }],
      };
    }

    case 'simulate_alert': {
      const alert = parseWebhookPayload({
        ticker: params.ticker,
        action: params.action,
        price: params.price,
        strategy: params.strategy,
        interval: params.interval,
        simulated: true,
      });
      addAlert(alert);

      return {
        content: [{
          type: 'text',
          text: JSON.stringify({ status: 'simulated', alert }, null, 2),
        }],
      };
    }

    case 'start_tunnel': {
      try {
        const url = await startCloudfareTunnel(WEBHOOK_PORT);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              status: 'running',
              tunnelUrl: url,
              webhookUrl: `${url}/webhook`,
              instructions: {
                step1: 'Copy the webhookUrl above',
                step2: 'In TradingView, go to your alert settings',
                step3: 'Enable "Webhook URL" and paste the URL',
                step4: 'Set the alert message to JSON format',
                jsonTemplate: '{"ticker": "{{ticker}}", "action": "buy", "price": {{close}}, "volume": {{volume}}, "interval": "{{interval}}", "exchange": "{{exchange}}"}',
              },
            }, null, 2),
          }],
        };
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return {
          content: [{ type: 'text', text: `Failed to start tunnel: ${msg}` }],
          isError: true,
        };
      }
    }

    case 'stop_tunnel': {
      stopCloudfareTunnel();
      return {
        content: [{ type: 'text', text: 'Cloudflare Tunnel stopped. Webhook is now only accessible locally.' }],
      };
    }

    case 'get_tunnel_status': {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            tunnelStatus,
            tunnelUrl,
            webhookUrl: tunnelUrl ? `${tunnelUrl}/webhook` : `http://localhost:${WEBHOOK_PORT}/webhook`,
            localUrl: `http://localhost:${WEBHOOK_PORT}/webhook`,
            error: tunnelError,
            alertCount: alerts.length,
          }, null, 2),
        }],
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
  await server.connect(transport);
  console.error('[tradingview-webhook] MCP server running');
}

main().catch((error) => {
  console.error('[tradingview-webhook] Fatal error:', error);
  process.exit(1);
});
