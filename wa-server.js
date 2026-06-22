#!/usr/bin/env node
// WhatsApp HTTP server — run once, query anytime
// Usage: node wa-server.js
// Then: curl http://localhost:3099/status

const http = require('http');
const path = require('path');
const fs = require('fs');
const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');

const PORT = process.env.WA_PORT || 3099;
const SESSION_PATH = process.env.WA_SESSION_PATH || path.join(__dirname, 'wwa_session');
const CHROME_PATH = process.env.WA_CHROME_PATH || detectChrome();

function detectChrome() {
  const candidates = [
    // Windows — puppeteer cache
    path.join(process.env.USERPROFILE || '', '.cache', 'puppeteer', 'chrome-headless-shell', 'win64-146.0.7680.31', 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    path.join(process.env.HOME || '', '.cache', 'puppeteer', 'chrome-headless-shell', 'linux-146.0.7680.31', 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    // macOS
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    // Linux
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  // fallback: let puppeteer find it automatically
  return undefined;
}

let client;
let isReady = false;
let lastQr = null;
let readyWaiters = [];

function waitForReady(ms = 120000) {
  if (isReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    readyWaiters.push(() => { clearTimeout(t); resolve(); });
  });
}

function startWhatsApp() {
  const puppeteerConfig = {
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  };
  if (CHROME_PATH) puppeteerConfig.executablePath = CHROME_PATH;

  client = new Client({
    authStrategy: new LocalAuth({ dataPath: SESSION_PATH }),
    puppeteer: puppeteerConfig,
  });

  client.on('qr', (qr) => {
    lastQr = qr;
    console.log('\n=== SCAN QR CODE BELOW WITH WHATSAPP ===\n');
    qrcode.generate(qr, { small: true });
    console.log('\nOr open: http://localhost:' + PORT + '/qr\n');
  });

  client.on('authenticated', () => console.log('[WA] Authenticated!'));
  client.on('ready', () => {
    isReady = true;
    lastQr = null;
    console.log('[WA] Ready! WhatsApp connected.');
    readyWaiters.forEach(fn => fn());
    readyWaiters = [];
  });
  client.on('auth_failure', msg => console.error('[WA] Auth failure:', msg));
  client.on('disconnected', reason => {
    isReady = false;
    console.warn('[WA] Disconnected:', reason);
    console.log('[WA] Restarting in 5s...');
    setTimeout(startWhatsApp, 5000);
  });

  client.initialize().catch(err => {
    console.error('[WA] Init error:', err.message);
    setTimeout(startWhatsApp, 10000);
  });
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(data, null, 2));
}

async function handle(req, res) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  const params = Object.fromEntries(url.searchParams);

  if (p === '/qr') {
    if (!lastQr) return json(res, { status: isReady ? 'already_connected' : 'no_qr_yet' });
    qrcode.generate(lastQr, { small: true }, (qrStr) => {
      if (qrStr) {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end(qrStr);
      } else {
        res.end('QR available — check server terminal output');
      }
    });
    return;
  }

  if (p === '/status') {
    if (!isReady) return json(res, { connected: false, qr_pending: !!lastQr });
    const info = await client.info;
    return json(res, { connected: true, name: info?.pushname, number: info?.wid?.user });
  }

  if (!isReady) {
    try {
      await waitForReady(120000);
    } catch {
      return json(res, { error: 'WhatsApp not ready. Scan QR code in server terminal.' }, 503);
    }
  }

  try {
    if (p === '/chats') {
      const chats = await client.getChats();
      const limit = parseInt(params.limit) || 30;
      const result = chats.slice(0, limit).map(c => ({
        id: c.id._serialized,
        name: c.name,
        isGroup: c.isGroup,
        unreadCount: c.unreadCount,
        lastMessage: c.lastMessage?.body?.substring(0, 120) || '(media/empty)',
        timestamp: c.lastMessage?.timestamp ? new Date(c.lastMessage.timestamp * 1000).toISOString() : null,
      }));
      return json(res, result);
    }

    if (p === '/messages') {
      if (!params.chat_id) return json(res, { error: 'chat_id required' }, 400);
      const chat = await client.getChatById(params.chat_id);
      const messages = await chat.fetchMessages({ limit: parseInt(params.limit) || 50 });
      const result = messages.map(m => ({
        id: m.id._serialized,
        fromMe: m.fromMe,
        author: m.fromMe ? 'me' : (m.author || m.from),
        body: m.body,
        timestamp: new Date(m.timestamp * 1000).toISOString(),
        type: m.type,
        hasMedia: m.hasMedia,
      }));
      return json(res, result);
    }

    if (p === '/media') {
      if (!params.chat_id || !params.msg_id) return json(res, { error: 'chat_id and msg_id required' }, 400);
      const chat = await client.getChatById(params.chat_id);
      const messages = await chat.fetchMessages({ limit: 100 });
      const msg = messages.find(m => m.id._serialized === params.msg_id);
      if (!msg) return json(res, { error: 'Message not found' }, 404);
      if (!msg.hasMedia) return json(res, { error: 'Message has no media' }, 400);
      const media = await msg.downloadMedia();
      if (!media) return json(res, { error: 'Failed to download media' }, 500);
      const buf = Buffer.from(media.data, 'base64');
      res.writeHead(200, { 'Content-Type': media.mimetype, 'Content-Length': buf.length });
      res.end(buf);
      return;
    }

    if (p === '/search') {
      if (!params.q) return json(res, { error: 'q (query) required' }, 400);
      const messages = await client.searchMessages(params.q, { limit: parseInt(params.limit) || 20 });
      const result = messages.map(m => ({
        chatId: m.from,
        fromMe: m.fromMe,
        body: m.body,
        timestamp: new Date(m.timestamp * 1000).toISOString(),
      }));
      return json(res, result);
    }

    if (p === '/send' && req.method === 'POST') {
      let body = '';
      req.on('data', d => body += d);
      req.on('end', async () => {
        try {
          const { chat_id, message } = JSON.parse(body);
          const chatId = chat_id.includes('@') ? chat_id : `${chat_id}@c.us`;
          await client.sendMessage(chatId, message);
          json(res, { ok: true });
        } catch (err) {
          json(res, { error: err.message }, 500);
        }
      });
      return;
    }

    if (p === '/contact') {
      if (!params.phone) return json(res, { error: 'phone required' }, 400);
      const contactId = params.phone.includes('@') ? params.phone : `${params.phone}@c.us`;
      const contact = await client.getContactById(contactId);
      return json(res, {
        id: contact.id._serialized,
        name: contact.name,
        pushname: contact.pushname,
        number: contact.number,
        isMyContact: contact.isMyContact,
      });
    }

    json(res, {
      endpoints: [
        'GET  /status',
        'GET  /chats?limit=30',
        'GET  /messages?chat_id=X&limit=50',
        'GET  /media?chat_id=X&msg_id=Y',
        'GET  /search?q=keyword&limit=20',
        'POST /send  body: {"chat_id":"...","message":"..."}',
        'GET  /contact?phone=628xxx',
      ],
    });
  } catch (err) {
    json(res, { error: err.message }, 500);
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => json(res, { error: err.message }, 500));
});

server.listen(PORT, () => {
  console.log(`[WA Server] Listening on http://localhost:${PORT}`);
  console.log(`[WA Server] Session path: ${SESSION_PATH}`);
  console.log(`[WA Server] Chrome: ${CHROME_PATH || 'auto-detect'}`);
  startWhatsApp();
});
