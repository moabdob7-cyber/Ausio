// Configure marked renderer with syntax highlighting
const renderer = new marked.Renderer();
renderer.code = (code, language) => {
  const lang = language && hljs.getLanguage(language) ? language : null;
  const highlighted = lang
    ? hljs.highlight(code, { language: lang }).value
    : hljs.highlightAuto(code).value;
  return `<pre><code class="hljs ${lang || ''}">${highlighted}</code></pre>`;
};
marked.use({ renderer, breaks: true, gfm: true });

// State
let accessToken = '';
let sessionToken = '';
let model = 'auto';
let conversationId = null;
let parentMessageId = null;
let isStreaming = false;

// DOM
const setupScreen = document.getElementById('setup-screen');
const chatScreen = document.getElementById('chat-screen');
const messagesEl = document.getElementById('messages');
const emptyState = document.getElementById('empty-state');
const messageInput = document.getElementById('message-input');
const sendBtn = document.getElementById('send-btn');
const modelBadge = document.getElementById('model-badge');
const setupError = document.getElementById('setup-error');

// Tabs on setup screen
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach((t) => t.classList.add('hidden'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.remove('hidden');
  });
});

function showError(msg) {
  setupError.textContent = msg;
  setupError.classList.remove('hidden');
}
function hideError() {
  setupError.classList.add('hidden');
}

function loadSettings() {
  accessToken = localStorage.getItem('ausio_access_token') || '';
  sessionToken = localStorage.getItem('ausio_session_token') || '';
  model = localStorage.getItem('ausio_model') || 'auto';
  if (accessToken) startApp();
}

function startApp() {
  setupScreen.classList.add('hidden');
  chatScreen.classList.remove('hidden');
  modelBadge.textContent = model === 'auto' ? 'Auto' : model;
  messageInput.focus();
}

document.getElementById('start-chat').addEventListener('click', async () => {
  hideError();
  const activeTab = document.querySelector('.tab.active').dataset.tab;
  model = document.getElementById('setup-model').value;

  if (activeTab === 'access') {
    const token = document.getElementById('setup-access-token').value.trim();
    if (!token) return showError('Please paste your access token.');
    accessToken = token;
    saveAndStart();
  } else {
    const sToken = document.getElementById('setup-session-token').value.trim();
    if (!sToken) return showError('Please paste your session token.');
    sessionToken = sToken;
    const btn = document.getElementById('start-chat');
    btn.disabled = true;
    btn.textContent = 'Authenticating...';
    try {
      const resp = await fetch('/api/auth/session', {
        method: 'POST',
        headers: { 'x-session-token': sToken },
      });
      const data = await resp.json();
      if (!resp.ok || !data.accessToken) {
        throw new Error(data.error || 'Failed to get access token');
      }
      accessToken = data.accessToken;
      saveAndStart();
    } catch (err) {
      showError(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Start Chatting';
    }
  }
});

function saveAndStart() {
  localStorage.setItem('ausio_access_token', accessToken);
  localStorage.setItem('ausio_session_token', sessionToken);
  localStorage.setItem('ausio_model', model);
  startApp();
}

// Settings modal
document.getElementById('settings-btn').addEventListener('click', () => {
  document.getElementById('settings-session-token').value = sessionToken;
  document.getElementById('settings-access-token').value = accessToken;
  document.getElementById('settings-model').value = model;
  document.getElementById('settings-modal').classList.add('active');
});

document.getElementById('refresh-token-btn').addEventListener('click', async () => {
  const sToken = document.getElementById('settings-session-token').value.trim();
  if (!sToken) return alert('Enter a session token first');
  const btn = document.getElementById('refresh-token-btn');
  btn.disabled = true;
  btn.textContent = 'Refreshing...';
  try {
    const resp = await fetch('/api/auth/session', {
      method: 'POST',
      headers: { 'x-session-token': sToken },
    });
    const data = await resp.json();
    if (!resp.ok || !data.accessToken) throw new Error(data.error || 'Failed');
    document.getElementById('settings-access-token').value = data.accessToken;
    accessToken = data.accessToken;
    sessionToken = sToken;
  } catch (err) {
    alert('Error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Refresh Token';
  }
});

document.getElementById('save-settings').addEventListener('click', () => {
  const newAccessToken = document.getElementById('settings-access-token').value.trim();
  const newSessionToken = document.getElementById('settings-session-token').value.trim();
  model = document.getElementById('settings-model').value;
  if (newAccessToken) accessToken = newAccessToken;
  if (newSessionToken) sessionToken = newSessionToken;
  localStorage.setItem('ausio_access_token', accessToken);
  localStorage.setItem('ausio_session_token', sessionToken);
  localStorage.setItem('ausio_model', model);
  modelBadge.textContent = model === 'auto' ? 'Auto' : model;
  document.getElementById('settings-modal').classList.remove('active');
});

document.getElementById('settings-modal').addEventListener('click', (e) => {
  if (e.target === document.getElementById('settings-modal')) {
    document.getElementById('settings-modal').classList.remove('active');
  }
});

// New chat
document.getElementById('new-chat-btn').addEventListener('click', () => {
  conversationId = null;
  parentMessageId = null;
  messagesEl.innerHTML = '';
  messagesEl.appendChild(emptyState);
  emptyState.style.display = '';
});

// Messaging
function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br>');
}

function addUserMessage(content) {
  emptyState.style.display = 'none';
  const div = document.createElement('div');
  div.className = 'message user';
  div.innerHTML = `<div class="message-content">${escapeHtml(content)}</div>`;
  messagesEl.appendChild(div);
  scrollDown();
}

function createAssistantMessage() {
  const div = document.createElement('div');
  div.className = 'message assistant';
  div.innerHTML = '<div class="message-content"><span class="cursor">▋</span></div>';
  messagesEl.appendChild(div);
  scrollDown();
  return div;
}

function updateAssistantMessage(div, content, done = false) {
  const el = div.querySelector('.message-content');
  const parsed = marked.parse(content || '');
  el.innerHTML = done ? parsed : parsed + '<span class="cursor">▋</span>';
  scrollDown();
}

function scrollDown() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function sendMessage() {
  if (isStreaming) return;
  const content = messageInput.value.trim();
  if (!content) return;

  messageInput.value = '';
  messageInput.style.height = 'auto';
  isStreaming = true;
  sendBtn.disabled = true;

  addUserMessage(content);
  const assistantDiv = createAssistantMessage();
  let fullContent = '';

  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-access-token': accessToken,
      },
      body: JSON.stringify({
        message: content,
        conversationId,
        parentMessageId,
        model,
      }),
    });

    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `HTTP ${resp.status}`);
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        try {
          const json = JSON.parse(raw);
          if (json.error) throw new Error(json.error);
          if (json.delta) {
            fullContent += json.delta;
            updateAssistantMessage(assistantDiv, fullContent, false);
          }
          if (json.done) {
            conversationId = json.conversationId || conversationId;
            parentMessageId = json.messageId || null;
          }
        } catch (e) {
          if (e.message !== 'Unexpected end of JSON input') {
            throw e;
          }
        }
      }
    }
  } catch (err) {
    fullContent = fullContent || `**Error:** ${err.message}`;
    if (err.message.includes('401') || err.message.toLowerCase().includes('unauthorized')) {
      fullContent += '\n\n_Your access token may have expired. Go to Settings → Refresh Token._';
    }
  }

  updateAssistantMessage(assistantDiv, fullContent || '_(no response)_', true);
  isStreaming = false;
  sendBtn.disabled = false;
  messageInput.focus();
}

sendBtn.addEventListener('click', sendMessage);

messageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
});

messageInput.addEventListener('input', () => {
  messageInput.style.height = 'auto';
  messageInput.style.height = Math.min(messageInput.scrollHeight, 180) + 'px';
});

document.getElementById('setup-access-token').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('start-chat').click();
});

loadSettings();
