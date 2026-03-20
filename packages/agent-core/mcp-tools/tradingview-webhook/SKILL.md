# TradingView Webhook

Receives real-time trading alerts from TradingView via webhooks. Supports Cloudflare Tunnel for public URL exposure.

## Tools

- `get_tradingview_alerts` — Fetch recent alerts (filter by ticker, action, time)
- `get_webhook_status` — Check server status and get webhook URL
- `clear_alerts` — Clear processed alerts
- `simulate_alert` — Create test alerts
- `start_tunnel` — Expose webhook via Cloudflare Tunnel
- `stop_tunnel` — Stop the tunnel
- `get_tunnel_status` — Check tunnel status

## TradingView Setup

1. Call `start_tunnel` to get a public URL
2. In TradingView: Create Alert → Webhook URL → paste the URL
3. Set alert message to JSON: `{"ticker": "{{ticker}}", "action": "buy", "price": {{close}}}`
