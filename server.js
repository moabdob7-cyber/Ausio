const express = require('express');
const https = require('https');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Exchange session token for access token
app.post('/api/auth/session', (req, res) => {
  const sessionToken = req.headers['x-session-token'];
  if (!sessionToken) {
    return res.status(400).json({ error: 'Session token required' });
  }

  const options = {
    hostname: 'chatgpt.com',
    path: '/api/auth/session',
    method: 'GET',
    headers: {
      Cookie: `__Secure-next-auth.session-token=${sessionToken}`,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: '*/*',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://chatgpt.com/',
    },
  };

  const apiReq = https.request(options, (apiRes) => {
    let data = '';
    apiRes.on('data', (chunk) => (data += chunk));
    apiRes.on('end', () => {
      try {
        const json = JSON.parse(data);
        if (json.accessToken) {
          res.json({ accessToken: json.accessToken, user: json.user });
        } else {
          res.status(401).json({ error: 'Invalid or expired session token', raw: data.slice(0, 200) });
        }
      } catch {
        res.status(502).json({ error: 'Failed to parse ChatGPT response' });
      }
    });
  });

  apiReq.on('error', (err) => res.status(502).json({ error: err.message }));
  apiReq.end();
});

// Chat with ChatGPT using access token
app.post('/api/chat', (req, res) => {
  const { message, conversationId, parentMessageId, model = 'auto' } = req.body;
  const accessToken = req.headers['x-access-token'];

  if (!accessToken) return res.status(401).json({ error: 'Access token required' });
  if (!message) return res.status(400).json({ error: 'message required' });

  const messageId = crypto.randomUUID();
  const parentId = parentMessageId || crypto.randomUUID();

  const payload = JSON.stringify({
    action: 'next',
    messages: [
      {
        id: messageId,
        author: { role: 'user' },
        content: { content_type: 'text', parts: [message] },
        metadata: {},
      },
    ],
    conversation_id: conversationId || undefined,
    parent_message_id: parentId,
    model,
    timezone_offset_min: 0,
    suggestions: [],
    history_and_training_disabled: false,
    conversation_mode: { kind: 'primary_assistant' },
    websocket_request_id: crypto.randomUUID(),
  });

  const options = {
    hostname: 'chatgpt.com',
    path: '/backend-api/conversation',
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'text/event-stream',
      'Accept-Language': 'en-US,en;q=0.9',
      Origin: 'https://chatgpt.com',
      Referer: 'https://chatgpt.com/',
      'oai-language': 'en-US',
    },
  };

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const apiReq = https.request(options, (apiRes) => {
    let buffer = '';
    let previousContent = '';
    let convId = conversationId || null;
    let lastMsgId = null;

    apiRes.on('data', (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        if (raw === '[DONE]') {
          res.write(`data: ${JSON.stringify({ done: true, conversationId: convId, messageId: lastMsgId })}\n\n`);
          continue;
        }
        try {
          const json = JSON.parse(raw);
          const fullContent = json.message?.content?.parts?.[0];
          convId = json.conversation_id || convId;
          lastMsgId = json.message?.id || lastMsgId;

          if (typeof fullContent === 'string') {
            const delta = fullContent.slice(previousContent.length);
            previousContent = fullContent;
            if (delta) {
              res.write(`data: ${JSON.stringify({ delta, conversationId: convId, messageId: lastMsgId })}\n\n`);
            }
          }
        } catch {}
      }
    });

    apiRes.on('end', () => res.end());
    apiRes.on('error', (err) => {
      res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
      res.end();
    });
  });

  apiReq.on('error', (err) => {
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
    res.end();
  });

  req.on('close', () => apiReq.destroy());
  apiReq.write(payload);
  apiReq.end();
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Ausio running at http://localhost:${PORT}`));
