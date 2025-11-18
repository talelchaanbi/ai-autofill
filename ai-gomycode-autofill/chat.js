// chat.js - popout chat window
const chatMessages = document.getElementById('chatMessages');
const chatInput = document.getElementById('chatInput');
const sendBtn = document.getElementById('sendBtn');
const clearBtn = document.getElementById('clearBtn');
const insertBtn = document.getElementById('insertBtn');

let chatHistory = [];
let lastAssistantText = '';

function append(msg) {
  const el = document.createElement('div');
  el.className = 'msg ' + (msg.role === 'user' ? 'user' : 'assistant');
  el.textContent = msg.content;
  chatMessages.appendChild(el);
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function render() {
  chatMessages.innerHTML = '';
  for (const m of chatHistory) append(m);
}

function save() { chrome.storage.local.set({ chatHistory }); }

// restore
chrome.storage.local.get(['chatHistory'], (res) => {
  if (res && Array.isArray(res.chatHistory)) { chatHistory = res.chatHistory.slice(-500); render(); if (chatHistory.length) lastAssistantText = chatHistory.slice().reverse().find(m=>m.role==='assistant')?.content || ''; }
});

sendBtn.addEventListener('click', () => {
  const txt = (chatInput.value || '').trim();
  if (!txt) return;
  chatHistory.push({ role: 'user', content: txt });
  render();
  chatInput.value = '';
  sendBtn.disabled = true;
  chrome.runtime.sendMessage({ action: 'chat', messages: [{ role: 'user', content: txt }] }, (resp) => {
    sendBtn.disabled = false;
    if (!resp) return alert('No response');
    if (resp.error) return alert('Error: ' + resp.error);
    const a = resp.text || String(resp);
    chatHistory.push({ role: 'assistant', content: a });
    lastAssistantText = a;
    save();
    render();
  });
});

clearBtn.addEventListener('click', () => { chatHistory = []; lastAssistantText = ''; save(); render(); });

insertBtn.addEventListener('click', () => {
  const text = lastAssistantText || (chatHistory.slice().reverse().find(m=>m.role==='assistant')?.content || '');
  if (!text) return alert('No assistant response to insert');
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (!tabs || !tabs[0]) return alert('No active tab');
    chrome.tabs.sendMessage(tabs[0].id, { action: 'insert_text', text }, (resp) => {
      if (!resp) return alert('No response from page');
      if (resp.ok) alert('Inserted into page'); else alert('Insert failed: ' + (resp.error || 'unknown'));
    });
  });
});

// allow Enter+Ctrl to send
chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendBtn.click(); }
});
