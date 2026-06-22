# WhatsApp HTTP Server

A lightweight local HTTP server that exposes your personal WhatsApp account as a REST API — built on [whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js).

Designed for use with AI assistants (e.g. Claude Code) to read/send WhatsApp messages as context.

## Features

- List chats
- Read messages
- Download media (images, documents)
- Send messages
- Search messages
- Get contact info

## Requirements

- Node.js 18+
- Google Chrome or Chromium installed, **or** install via Puppeteer (see below)

## Setup

### 1. Install dependencies

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm install
```

> `PUPPETEER_SKIP_DOWNLOAD` skips the automatic Chrome download during install. You can provide your own Chrome path via env var (see Configuration).

### 2. (Optional) Install Chrome via Puppeteer

If you don't have Chrome installed:

```bash
npx puppeteer browsers install chrome-headless-shell
```

### 3. Run the server

```bash
node wa-server.js
```

A QR code will appear in the terminal. Scan it with WhatsApp on your phone (**Linked Devices → Link a Device**).

Once connected, you'll see:
```
[WA] Ready! WhatsApp connected.
```

The session is saved locally — you only need to scan QR once. It will reconnect automatically on restart.

## Configuration

All configuration is via environment variables:

| Variable | Default | Description |
|----------|---------|-------------|
| `WA_PORT` | `3099` | HTTP port to listen on |
| `WA_SESSION_PATH` | `./wwa_session` | Directory to store WhatsApp session |
| `WA_CHROME_PATH` | auto-detect | Path to Chrome/Chromium executable |

Example:

```bash
WA_PORT=8080 WA_CHROME_PATH=/usr/bin/chromium node wa-server.js
```

## API Endpoints

### `GET /status`
Check connection status.
```json
{ "connected": true, "name": "Your Name", "number": "628xxx" }
```

### `GET /chats?limit=30`
List recent chats.

### `GET /messages?chat_id=X&limit=50`
Get messages from a chat. Get `chat_id` from `/chats`.

### `GET /media?chat_id=X&msg_id=Y`
Download media from a message. Returns the raw file (image/video/document).

### `GET /search?q=keyword&limit=20`
Search messages by keyword across all chats.

### `POST /send`
Send a message.
```json
{ "chat_id": "628123456789@c.us", "message": "Hello!" }
```

### `GET /contact?phone=628xxx`
Get contact info by phone number.

## Usage with Claude Code

Once the server is running, Claude Code can query your WhatsApp via PowerShell/Bash:

```powershell
# Check status
Invoke-RestMethod http://localhost:3099/status

# List chats
Invoke-RestMethod "http://localhost:3099/chats?limit=20"

# Read messages
Invoke-RestMethod "http://localhost:3099/messages?chat_id=CHAT_ID&limit=30"
```

## Security Note

This server has **no authentication**. It binds to `localhost` only, so it's not accessible from other machines on your network. Do not expose it to the internet.

## License

MIT
