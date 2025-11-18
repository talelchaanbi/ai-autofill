// content.js
// Listens for fill messages from the popup, requests the background to generate AI text,
// then finds the page's answer textarea and fills it.

// Diagnostic log to confirm injection
console.log('[AI Autofill] content.js injected on', location.href, 'frame?', window.top === window.self ? 'top' : 'iframe');

// Content script main: either respond to popup messages or provide an inline UI
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.action === 'fill') {
    generateAndFill(msg.prompt);
  }
  // Insert pre-generated text into the visible textarea/contenteditable
  if (msg && msg.action === 'insert_text') {
    try {
      const ok = fillVisibleAnswer(msg.text || '');
      sendResponse({ ok: !!ok });
    } catch (e) {
      sendResponse({ ok: false, error: e && e.message });
    }
    return true;
  }
});

// Keyboard shortcut: Ctrl+Shift+G to toggle the inline UI
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'g') {
    toggleInlineUI();
  }
});

// ----- Inline UI injection -----
let inlineRoot = null;
function toggleInlineUI() {
  if (inlineRoot) {
    inlineRoot.remove();
    inlineRoot = null;
    return;
  }
  inlineRoot = createInlineUI();
  attachInlineRoot();
}

// Attach inlineRoot into the correct container so it remains visible in fullscreen
function attachInlineRoot() {
  if (!inlineRoot) return;
  try {
    const fs = document.fullscreenElement;
    if (fs && fs instanceof Element) {
      // append into the fullscreen element so it stays visible when page is in fullscreen
      fs.appendChild(inlineRoot);
    } else {
      // default to body
      document.body.appendChild(inlineRoot);
    }
  } catch (e) {
    // fallback
    try { document.body.appendChild(inlineRoot); } catch (e2) {}
  }
}

// When the page enters/exits fullscreen, move the UI so it's visible inside the fullscreen element
document.addEventListener('fullscreenchange', () => {
  if (!inlineRoot) return;
  // remove from current parent and re-attach
  try { inlineRoot.remove(); } catch (e) {}
  attachInlineRoot();
});

function createInlineUI() {
  const root = document.createElement('div');
  root.id = 'ai-inline-root';
  root.style.position = 'fixed';
  root.style.right = '16px';
  root.style.bottom = '16px';
  root.style.zIndex = '999999';
  root.style.fontFamily = 'Arial, sans-serif';

  root.innerHTML = `
    <style>
      #ai-inline-panel { width: 360px; max-width: calc(100vw - 40px); background: rgba(0,0,0,0.85); color: #fff; border-radius:8px; padding:10px; box-shadow:0 6px 18px rgba(0,0,0,0.4); }
      #ai-inline-panel textarea { width:100%; height:90px; resize:vertical; }
      #ai-inline-panel button { margin-right:8px; }
      #ai-inline-toggle { width:56px; height:56px; border-radius:50%; background:#0066ff; color:#fff; border:none; box-shadow:0 6px 18px rgba(0,0,0,0.3); cursor:pointer; }
      #ai-inline-status { font-size:12px; color:#ddd; margin-top:6px; }
    </style>
    <div id="ai-inline-toggle" title="AI Fill">AI</div>
    <div id="ai-inline-panel" style="display:none; margin-top:8px;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong>AI AutoFill</strong>
        <button id="ai-inline-close" style="background:transparent;color:#fff;border:none;cursor:pointer">✕</button>
      </div>
      <textarea id="ai-inline-prompt" placeholder="Écris ton prompt ici..."></textarea>
      <div style="margin-top:8px;display:flex;justify-content:flex-end;align-items:center;">
        <button id="ai-inline-generate">Generate</button>
        <button id="ai-inline-fill">Fill answer</button>
      </div>
      <div id="ai-inline-status"></div>
    </div>
  `;

  // Toggle panel open/close
  const toggle = root.querySelector('#ai-inline-toggle');
  const panel = root.querySelector('#ai-inline-panel');
  const closeBtn = root.querySelector('#ai-inline-close');
  const generateBtn = root.querySelector('#ai-inline-generate');
  const fillBtn = root.querySelector('#ai-inline-fill');
  const promptEl = root.querySelector('#ai-inline-prompt');
  const statusEl = root.querySelector('#ai-inline-status');

  toggle.addEventListener('click', () => {
    panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
  });
  closeBtn.addEventListener('click', () => { root.remove(); inlineRoot = null; });

  generateBtn.addEventListener('click', async () => {
    const p = promptEl.value.trim();
    if (!p) { statusEl.textContent = 'Please enter a prompt.'; return; }
    statusEl.textContent = 'Generating...';
    generateBtn.disabled = true;
    try {
      const text = await generateText(p);
      promptEl.value = p; // keep prompt
      statusEl.textContent = 'Done. Click "Fill answer" to insert.';
      // store generated text on element for filling
      promptEl.dataset.generated = text;
    } catch (err) {
      statusEl.textContent = 'Error: ' + (err.message || err);
    } finally {
      generateBtn.disabled = false;
    }
  });

  fillBtn.addEventListener('click', () => {
    const generated = promptEl.dataset.generated;
    if (!generated) { statusEl.textContent = 'No generated text yet. Click Generate first.'; return; }
    const success = fillVisibleAnswer(generated);
    statusEl.textContent = success ? 'Filled the answer.' : 'Textarea not found.';
  });

  return root;
}

// ----- Generate helpers -----
function generateAndFill(prompt) {
  return generateText(prompt).then(text => {
    const ok = fillVisibleAnswer(text);
    if (!ok) alert('Textarea non trouvé !');
  }).catch(err => {
    alert('AI error: ' + (err.message || err));
  });
}

// Auto-open and auto-generate on one-to-one pages
(function autoInitIfOneToOne() {
  try {
    const url = location.href;
    if (url.includes('/one-to-one') || url.includes('/one_to_one') || url.includes('one-to-one')) {
      // inject and open UI
      if (!inlineRoot) {
        inlineRoot = createInlineUI();
        document.body.appendChild(inlineRoot);
      }
      // ensure panel is visible
      const panel = inlineRoot.querySelector('#ai-inline-panel');
      if (panel) panel.style.display = 'block';

      // Try to find a nearby question text to auto-generate.
      // Detection can be unreliable if the page renders content after load; we attempt
      // immediate detection and, if not found, watch the DOM for changes for a short time.
      (async function detectAndGenerate() {
        function buildAndGenerate(q) {
          console.log('[AI Autofill] Auto-generating for detected question:', q.slice(0,120));
          const instr = q + "\n\nRéponds en une seule phrase simple. Ensuite ajoute une brève remarque précédée de 'Remarque:'.";
          generateAndFill(instr);
        }

        // try immediate detection
        let q = null;
        // prefer explicit class pattern (hash may vary) and generic question selectors
        const explicit = document.querySelector('[class*="PassingOTOComponent_question"], [class*="PassingOTOComponent-question"], .PassingOTOComponent_question__P-0GI, .question, [data-question]');
        if (explicit && explicit.innerText && explicit.innerText.trim().length > 8) {
          q = explicit.innerText.trim();
        } else {
          q = findQuestionForTextarea();
        }

        if (q && q.length > 8) { buildAndGenerate(q); return; }

        // If not found, observe mutations for a short period (e.g., 5s) and try to detect dynamically
        const timeoutMs = 5000;
        let resolved = false;

        const observer = new MutationObserver((mutations) => {
          if (resolved) return;
          // attempt detection again
          const explicit2 = document.querySelector('[class*="PassingOTOComponent_question"], [class*="PassingOTOComponent-question"], .PassingOTOComponent_question__P-0GI, .question, [data-question]');
          let q2 = null;
          if (explicit2 && explicit2.innerText && explicit2.innerText.trim().length > 8) q2 = explicit2.innerText.trim();
          else q2 = findQuestionForTextarea();
          if (q2 && q2.length > 8) {
            resolved = true;
            try { observer.disconnect(); } catch(e) {}
            buildAndGenerate(q2);
          }
        });

        observer.observe(document.body, { childList: true, subtree: true });

        // stop observing after timeout
        setTimeout(() => {
          if (!resolved) {
            try { observer.disconnect(); } catch(e) {}
            console.log('[AI Autofill] question detection timeout - no question found');
          }
        }, timeoutMs);
      })();
    }
  } catch (e) { console.warn('[AI Autofill] autoInit error', e); }
})();

function findQuestionForTextarea() {
  // find the textarea we would fill, then look for text nearby above it
  const prefer = [
    'textarea.PassingOTOComponent_textArea__VGr6Y',
    'textarea.ant-input',
    '#answer',
    'textarea',
    '[contenteditable="true"]'
  ];
  let el = null;
  for (const s of prefer) {
    const cand = document.querySelector(s);
    if (cand && isElementVisible(cand)) { el = cand; break; }
  }
  if (!el) return null;

  // search ancestors and previous siblings for text nodes
  function extractTextFrom(node) {
    if (!node) return '';
    try {
      const txt = node.innerText || node.textContent || '';
      return txt.replace(/\s+/g, ' ').trim();
    } catch (e) { return ''; }
  }

  // walk previous siblings of the element's parent, and the parent's children before the element
  let current = el;
  // check immediate previous siblings
  for (let i=0;i<6;i++) {
    const prev = current.previousElementSibling;
    if (!prev) break;
    const t = extractTextFrom(prev);
    if (t && t.length > 10) return t;
    current = prev;
  }

  // check parent nodes and their headings
  let p = el.parentElement;
  for (let depth=0; depth<6 && p; depth++, p = p.parentElement) {
    // look for headings inside parent
    const heading = p.querySelector('h1,h2,h3,h4,.question,.task');
    if (heading) {
      const t = extractTextFrom(heading);
      if (t && t.length > 10) return t;
    }
    const t = extractTextFrom(p);
    if (t && t.length > 40) return t;
  }

  return null;
}

// New: detect paired question+textarea inside PassingOTOComponent wrappers and generate directly into that textarea
function detectPairsAndGenerate() {
  try {
    const wrappers = Array.from(document.querySelectorAll('.PassingOTOComponent_contentWrapper__ejoGp'));
    for (const w of wrappers) {
      const qEl = w.querySelector('.PassingOTOComponent_question__P-0GI') || w.querySelector('.PassingOTOComponent_question');
      const ta = w.querySelector('textarea.PassingOTOComponent_textArea__VGr6Y');
      if (qEl && ta && isElementVisible(ta)) {
        const qText = (qEl.innerText || qEl.textContent || '').replace(/\s+/g, ' ').trim();
        const existing = (ta.value || ta.textContent || '').trim();
        // Only generate if textarea looks empty or is short
        if (qText && qText.length > 8 && (!existing || existing.length < 10)) {
          console.log('[AI Autofill] Pair-detected question:', qText.slice(0,120));
          const instr = qText + "\n\nRéponds en une seule phrase simple. Ensuite ajoute une brève remarque précédée de 'Remarque:'.";
          // generate and fill into the specific textarea element
          generateText(instr).then(text => {
            setElementValue(ta, text);
            console.log('[AI Autofill] Filled paired textarea for question:', qText.slice(0,80));
          }).catch(e => console.warn('[AI Autofill] pair generate error', e));
          return true; // handled one
        }
      }
    }
  } catch (e) { console.warn('[AI Autofill] detectPairsAndGenerate error', e); }
  return false;
}

function generateText(prompt) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ action: 'generate', prompt }, (resp) => {
      if (!resp) return reject(new Error('No response from background'));
      if (resp.error) return reject(new Error(resp.error));
      resolve(resp.text || '');
    });
  });
}

function fillVisibleAnswer(result) {
  // Try known selectors for common one-to-one answer boxes
  const prefer = [
    // specific class observed in user's page (high priority)
    'textarea.PassingOTOComponent_textArea__VGr6Y',
    'textarea.ant-input',
    '#answer',
    'textarea',
    '[contenteditable="true"]'
  ];

  for (const sel of prefer) {
    const el = document.querySelector(sel);
    if (el && isElementVisible(el)) {
      setElementValue(el, result);
      return true;
    }
  }

  // Fallback: any visible textarea
  const tlist = Array.from(document.querySelectorAll('textarea, [contenteditable="true"]'));
  const found = tlist.find(t => isElementVisible(t));
  if (found) {
    setElementValue(found, result);
    return true;
  }

  return false;
}

function setElementValue(el, value) {
  const tag = el.tagName.toLowerCase();
  try {
    if (tag === 'textarea' || tag === 'input') {
      el.focus();
      // set value
      el.value = value;
      // more robust events for React/Vue/other frameworks
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      // also dispatch an InputEvent where supported
      try { el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value })); } catch (e) {}
    } else {
      // contenteditable or other
      el.focus();
      if (el.isContentEditable) {
        // set textContent to avoid HTML injection and dispatch input
        el.textContent = value;
        try { el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value })); } catch (e) {}
      } else {
        try { el.innerText = value; } catch (e) { el.textContent = value; }
      }
    }
    console.log('[AI Autofill] setElementValue on', el, 'value length', (value || '').length);
  } catch (err) {
    console.error('[AI Autofill] error setting value', err);
  }
}

function isElementVisible(el) {
  return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
}

