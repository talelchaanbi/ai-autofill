// popup.js - simplified popup: only HF key + model select
const hfKeyInput = document.getElementById('hfKey');
const hfModelSelect = document.getElementById('hfModelSelect');
const localApiInput = document.getElementById('localApi');
const hfStatus = document.getElementById('hfStatus');
const modeAutofill = document.getElementById('modeAutofill');
const modeChat = document.getElementById('modeChat');
const chatArea = document.getElementById('chatArea');
const chatMessages = document.getElementById('chatMessages');
const chatInput = document.getElementById('chatInput');
const chatSend = document.getElementById('chatSend');
const chatClear = document.getElementById('chatClear');
const chatInsert = document.getElementById('chatInsert');
const chatPopout = document.getElementById('chatPopout');

let chatHistory = []; // array of {role:'user'|'assistant', content:String}
let lastAssistantText = '';

function saveHistory() {
  try { chrome.storage.local.set({ chatHistory }); } catch (e) { console.warn('saveHistory', e); }
}

function renderHistory() {
  if (!chatMessages) return;
  chatMessages.innerHTML = '';
  for (const m of chatHistory) appendMessage(m.role, m.content);
}

// Load saved key & model
chrome.storage.local.get(['hfApiKey','hfModel','localEndpoint','mode','chatHistory'], (res) => {
  if (res && res.hfApiKey) hfKeyInput.value = res.hfApiKey;
  if (res && res.hfModel) hfModelSelect.value = res.hfModel;
  // restore mode if saved
  if (res && res.mode === 'chat') {
    if (modeChat) modeChat.checked = true;
    if (modeAutofill) modeAutofill.checked = false;
    if (chatArea) chatArea.style.display = 'block';
  }
  if (res && Array.isArray(res.chatHistory)) {
    chatHistory = res.chatHistory.slice(-200); // cap restore
    renderHistory();
    if (chatHistory.length) {
      const last = chatHistory[chatHistory.length-1];
      if (last.role === 'assistant') lastAssistantText = last.content;
    }
  }
  if (res && res.localEndpoint) localApiInput.value = res.localEndpoint;
});

// Save button
const saveBtn = document.getElementById('saveHf');
if (saveBtn) {
  saveBtn.addEventListener('click', () => {
    const k = (hfKeyInput.value || '').trim();
    const m = (hfModelSelect.value || '').trim();
    const local = (localApiInput && (localApiInput.value || '').trim()) ? (localApiInput.value || '').trim() : '';
    if (!k && !local) { hfStatus.textContent = 'Please enter your Hugging Face API token or a local API URL.'; return; }
      const mode = (modeChat && modeChat.checked) ? 'chat' : 'autofill';
      chrome.storage.local.set({ hfApiKey: k, hfModel: m, localEndpoint: local, mode }, () => {
      hfStatus.textContent = 'Saved.';
    });
  });
}

// Test button: ask service worker to validate the key/model
const testBtn = document.getElementById('testKey');
if (testBtn) {
  testBtn.addEventListener('click', () => {
    hfStatus.textContent = 'Testing...';
    // prefer testing local endpoint if provided
    const local = (localApiInput && (localApiInput.value || '').trim()) ? (localApiInput.value || '').trim() : '';
    if (local) {
      chrome.runtime.sendMessage({ action: 'test_local', url: local }, (r) => {
        if (!r) { hfStatus.textContent = 'No response from background.'; return; }
        if (r.ok) hfStatus.textContent = 'Local endpoint OK';
        else hfStatus.textContent = 'Local error: ' + (r.error || 'unknown');
      });
      return;
    }
    chrome.runtime.sendMessage({ action: 'test_hf_key' }, (resp) => {
      if (!resp) { hfStatus.textContent = 'No response from background.'; return; }
      if (resp.ok) hfStatus.textContent = (resp.local ? 'Local endpoint OK' : 'HF key OK');
      else hfStatus.textContent = 'Error: ' + (resp.error || 'unknown');
    });
  });
}

  // --- Chat UI handling ---
  function appendMessage(role, text) {
    if (!chatMessages) return;
    const el = document.createElement('div');
    el.style.marginBottom = '8px';
    el.style.padding = '6px';
    el.style.borderRadius = '6px';
    if (role === 'user') {
      el.style.background = '#e6f0ff';
      el.style.alignSelf = 'flex-end';
    } else {
      el.style.background = '#f1f1f1';
    }
    const p = document.createElement('div');
    p.textContent = text;
    el.appendChild(p);
    chatMessages.appendChild(el);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  if (modeAutofill && modeChat && chatArea) {
    function updateModeUI() {
      if (modeChat.checked) chatArea.style.display = 'block';
      else chatArea.style.display = 'none';
    }
    modeAutofill.addEventListener('change', updateModeUI);
    modeChat.addEventListener('change', updateModeUI);
    updateModeUI();
  }

  if (chatSend) {
    chatSend.addEventListener('click', () => {
      const txt = (chatInput && chatInput.value) ? chatInput.value.trim() : '';
      if (!txt) return;
      appendMessage('user', txt);
      if (chatInput) chatInput.value = '';
      chatSend.disabled = true;
      hfStatus.textContent = 'Thinking...';

      // ensure we have key/model
      chrome.storage.local.get(['hfApiKey','hfModel'], (res) => {
        if (!res || !res.hfApiKey) {
          hfStatus.textContent = 'No HF key saved. Set it and try again.';
          chatSend.disabled = false;
          return;
        }

        chrome.runtime.sendMessage({ action: 'chat', messages: [{ role: 'user', content: txt }] }, (resp) => {
          chatSend.disabled = false;
          if (!resp) { hfStatus.textContent = 'No response from background.'; return; }
          if (resp.error) { hfStatus.textContent = 'Error: ' + resp.error; return; }
            const aText = resp.text || String(resp);
            appendMessage('assistant', aText);
            lastAssistantText = aText;
            // persist history
            chatHistory.push({ role: 'user', content: txt });
            chatHistory.push({ role: 'assistant', content: aText });
            // keep recent history only
            if (chatHistory.length > 400) chatHistory = chatHistory.slice(-400);
            saveHistory();
          hfStatus.textContent = '';
        });
      });
    });
  }

  if (chatClear) {
    chatClear.addEventListener('click', () => {
      if (chatMessages) chatMessages.innerHTML = '';
      chatHistory = [];
      lastAssistantText = '';
      saveHistory();
    });
  }

  if (chatInsert) {
    chatInsert.addEventListener('click', () => {
      const text = lastAssistantText || (chatHistory.length ? chatHistory.slice().reverse().find(m=>m.role==='assistant')?.content : '');
      if (!text) { hfStatus.textContent = 'No assistant response to insert.'; return; }
      // send to content script of active tab
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        if (!tabs || !tabs[0]) { hfStatus.textContent = 'No active tab.'; return; }
        chrome.tabs.sendMessage(tabs[0].id, { action: 'insert_text', text }, (resp) => {
          if (!resp) { hfStatus.textContent = 'No response from page.'; return; }
          if (resp.ok) hfStatus.textContent = 'Inserted into page.';
          else hfStatus.textContent = 'Insert failed: ' + (resp.error || 'unknown');
        });
      });
    });
  }

  if (chatPopout) {
    chatPopout.addEventListener('click', () => {
      const url = chrome.runtime.getURL('chat.html');
      try {
        chrome.windows.create({ url, type: 'popup', width: 640, height: 720 }, () => {});
      } catch (e) {
        // fallback: open in new tab
        window.open(url, '_blank');
      }
    });
  }
