#!/usr/bin/env node

const { Client, LocalAuth } = require('whatsapp-web.js');
const qrcode = require('qrcode-terminal');
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require('@modelcontextprotocol/sdk/types.js');

let client;
let isReady = false;
let readyResolvers = [];

function waitForReady(timeoutMs = 40000) {
  if (isReady) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    readyResolvers.push(() => { clearTimeout(timer); resolve(); });
  });
}

function initWhatsApp() {
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: 'D:\\project\\whatsapp-mcp\\wwa_session' }),
    puppeteer: {
      headless: 'new',
      executablePath: 'C:\\Users\\HEFRY ANESTI\\.cache\\puppeteer\\chrome\\win64-150.0.7871.24\\chrome-win64\\chrome.exe',
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--headless=new',
        '--hide-scrollbars',
        '--mute-audio',
        '--window-position=-32000,-32000',
        '--window-size=1,1',
      ],
    },
  });

  client.on('qr', (qr) => {
    process.stderr.write('\n[WhatsApp MCP] Scan QR code below with your phone:\n\n');
    qrcode.generate(qr, { small: true });
    process.stderr.write('\n');
  });

  client.on('authenticated', () => {
    process.stderr.write('[WhatsApp MCP] Authenticated!\n');
  });

  client.on('ready', () => {
    isReady = true;
    process.stderr.write('[WhatsApp MCP] Client ready!\n');
    readyResolvers.forEach(fn => fn());
    readyResolvers = [];
  });

  client.on('auth_failure', (msg) => {
    process.stderr.write(`[WhatsApp MCP] Auth failure: ${msg}\n`);
  });

  client.on('disconnected', (reason) => {
    isReady = false;
    process.stderr.write(`[WhatsApp MCP] Disconnected: ${reason}\n`);
  });

  client.initialize().catch((err) => {
    process.stderr.write(`[WhatsApp MCP] Init error: ${err.message}\n`);
  });
}

const server = new Server(
  { name: 'whatsapp-mcp', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'wa_status',
      description: 'Check WhatsApp connection status',
      inputSchema: { type: 'object', properties: {} },
    },
    {
      name: 'wa_get_chats',
      description: 'Get list of recent WhatsApp chats (personal and group)',
      inputSchema: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'Max number of chats to return (default: 20)',
          },
        },
      },
    },
    {
      name: 'wa_get_messages',
      description: 'Get messages from a specific chat',
      inputSchema: {
        type: 'object',
        properties: {
          chat_id: {
            type: 'string',
            description: 'Chat ID from wa_get_chats (e.g. 628123456789@c.us)',
          },
          limit: {
            type: 'number',
            description: 'Max messages to return (default: 50)',
          },
        },
        required: ['chat_id'],
      },
    },
    {
      name: 'wa_send_message',
      description: 'Send a WhatsApp message to a chat',
      inputSchema: {
        type: 'object',
        properties: {
          chat_id: {
            type: 'string',
            description: 'Chat ID or phone in format 628xxxxxxx@c.us',
          },
          message: { type: 'string', description: 'Text message to send' },
        },
        required: ['chat_id', 'message'],
      },
    },
    {
      name: 'wa_search_messages',
      description: 'Search messages by keyword across all chats',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search keyword' },
          limit: { type: 'number', description: 'Max results (default: 20)' },
        },
        required: ['query'],
      },
    },
    {
      name: 'wa_analyze_media',
      description: 'Download and analyze an image/media from a WhatsApp message using Claude Vision AI. Returns a detailed description of the image content.',
      inputSchema: {
        type: 'object',
        properties: {
          chat_id: {
            type: 'string',
            description: 'Chat ID from wa_get_chats (e.g. 628123456789@c.us)',
          },
          msg_id: {
            type: 'string',
            description: 'Message ID from wa_get_messages (the id field)',
          },
          prompt: {
            type: 'string',
            description: 'Optional custom prompt/question about the image (default: describe the image)',
          },
          fetch_limit: {
            type: 'number',
            description: 'How many recent messages to search for the msg_id (default: 50)',
          },
        },
        required: ['chat_id', 'msg_id'],
      },
    },
    {
      name: 'wa_get_contact',
      description: 'Get contact info by phone number',
      inputSchema: {
        type: 'object',
        properties: {
          phone: {
            type: 'string',
            description: 'Phone number with country code, e.g. 628123456789',
          },
        },
        required: ['phone'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  if (name === 'wa_status') {
    const info = isReady ? await client.info : null;
    return {
      content: [
        {
          type: 'text',
          text: isReady
            ? `Connected as: ${info?.pushname} (${info?.wid?.user})`
            : 'Not connected — check terminal for QR code to scan',
        },
      ],
    };
  }

  if (!isReady) {
    try {
      await waitForReady(40000);
    } catch {
      return {
        content: [{ type: 'text', text: 'WhatsApp not connected (timeout 40s). Scan QR code first.' }],
        isError: true,
      };
    }
  }

  try {
    if (name === 'wa_get_chats') {
      const chats = await client.getChats();
      const limit = args?.limit || 20;
      const result = chats.slice(0, limit).map((c) => ({
        id: c.id._serialized,
        name: c.name,
        isGroup: c.isGroup,
        unreadCount: c.unreadCount,
        lastMessage: c.lastMessage?.body?.substring(0, 120) || '(media/empty)',
        timestamp: c.lastMessage?.timestamp
          ? new Date(c.lastMessage.timestamp * 1000).toISOString()
          : null,
      }));
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }

    if (name === 'wa_get_messages') {
      const chat = await client.getChatById(args.chat_id);
      const messages = await chat.fetchMessages({ limit: args?.limit || 50 });
      const result = messages.map((m) => ({
        id: m.id._serialized,
        fromMe: m.fromMe,
        author: m.fromMe ? 'me' : (m.author || m.from),
        body: m.body,
        timestamp: new Date(m.timestamp * 1000).toISOString(),
        type: m.type,
        hasMedia: m.hasMedia,
      }));
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }

    if (name === 'wa_send_message') {
      const chatId = args.chat_id.includes('@')
        ? args.chat_id
        : `${args.chat_id}@c.us`;
      await client.sendMessage(chatId, args.message);
      return { content: [{ type: 'text', text: 'Message sent successfully.' }] };
    }

    if (name === 'wa_search_messages') {
      const messages = await client.searchMessages(args.query, {
        limit: args?.limit || 20,
      });
      const result = messages.map((m) => ({
        chatId: m.from,
        fromMe: m.fromMe,
        body: m.body,
        timestamp: new Date(m.timestamp * 1000).toISOString(),
      }));
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }

    if (name === 'wa_analyze_media') {
      const chat = await client.getChatById(args.chat_id);
      const messages = await chat.fetchMessages({ limit: args?.fetch_limit || 50 });
      const msg = messages.find((m) => m.id._serialized === args.msg_id);
      if (!msg) {
        return { content: [{ type: 'text', text: `Message not found: ${args.msg_id}` }], isError: true };
      }
      if (!msg.hasMedia) {
        return { content: [{ type: 'text', text: 'This message has no media to analyze.' }], isError: true };
      }
      const media = await msg.downloadMedia();
      if (!media) {
        return { content: [{ type: 'text', text: 'Failed to download media from message.' }], isError: true };
      }

      const supportedImageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
      if (!supportedImageTypes.includes(media.mimetype)) {
        return {
          content: [{
            type: 'text',
            text: `Media type "${media.mimetype}" is not a supported image type for vision analysis. Supported: ${supportedImageTypes.join(', ')}`,
          }],
          isError: true,
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: `Media info — Type: ${media.mimetype}, Filename: ${media.filename || '(unnamed)'}${args?.prompt ? `\nPrompt: ${args.prompt}` : ''}`,
          },
          {
            type: 'image',
            data: media.data,
            mimeType: media.mimetype,
          },
        ],
      };
    }

    if (name === 'wa_get_contact') {
      const contactId = args.phone.includes('@')
        ? args.phone
        : `${args.phone}@c.us`;
      const contact = await client.getContactById(contactId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                id: contact.id._serialized,
                name: contact.name,
                pushname: contact.pushname,
                number: contact.number,
                isMyContact: contact.isMyContact,
                isBlocked: contact.isBlocked,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    return {
      content: [{ type: 'text', text: `Unknown tool: ${name}` }],
      isError: true,
    };
  } catch (err) {
    return {
      content: [{ type: 'text', text: `Error: ${err.message}` }],
      isError: true,
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[WhatsApp MCP] Server started on stdio\n');
  // init WhatsApp setelah MCP handshake selesai
  setImmediate(() => initWhatsApp());
}

main().catch((err) => {
  process.stderr.write(`Fatal: ${err.message}\n`);
  process.exit(1);
});
