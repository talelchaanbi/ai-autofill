// ai.js - background service worker (manifest v3)
// Uses Hugging Face Inference API only (no OpenAI calls)
console.log('[ai.js] HuggingFace-only service worker loaded');

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.action === 'generate') {
    (async () => {
      try {
        const data = await generateFromHf(msg.prompt);
        sendResponse({ text: data });
      } catch (err) {
        console.error('[ai.js] generation error', err);
        sendResponse({ error: err.message || String(err) });
      }
    })();
    return true; // indicate async response
  }

  if (msg && msg.action === 'chat') {
    (async () => {
      try {
        // msg.messages should be an array like [{role:'user', content:'...'}, ...]
        const data = await generateFromHf(null, msg.messages);
        sendResponse({ text: data });
      } catch (err) {
        console.error('[ai.js] chat error', err);
        sendResponse({ error: err.message || String(err) });
      }
    })();
    return true;
  }

  if (msg && msg.action === 'test_local') {
    (async () => {
      try {
        const url = msg.url;
        if (!url) return sendResponse({ ok: false, error: 'No URL' });
        const u = url.replace(/\/$/, '');
        // try /v1/models first
        try {
          const r = await fetch(u + '/v1/models', { method: 'GET' });
          if (r && r.ok) return sendResponse({ ok: true });
        } catch (e) {}
        // fallback: try chat completions ping
        try {
          const r2 = await fetch(u + '/v1/chat/completions', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: 'gpt-2', messages: [{ role: 'user', content: 'hello' }] })
          });
          if (r2 && r2.ok) return sendResponse({ ok: true });
          const t = await r2.text().catch(()=>'');
          return sendResponse({ ok: false, error: r2.status + ' ' + t });
        } catch (e) {
          return sendResponse({ ok: false, error: e && e.message });
        }
      } catch (err) { return sendResponse({ ok: false, error: err && err.message }); }
    })();
    return true;
  }

  if (msg && msg.action === 'test_hf_key') {
    (async () => {
      try {
        const res = await testHfKey();
        sendResponse(res);
      } catch (err) {
        sendResponse({ ok: false, error: err.message || String(err) });
      }
    })();
    return true;
  }
});

async function generateFromHf(prompt, messages = null) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(['hfApiKey','hfModel','localEndpoint'], async (res) => {
      const hfKey = res.hfApiKey;
      const hfModel = res.hfModel || 'openai/gpt-oss-20b';
      const localEndpoint = res && res.localEndpoint ? (res.localEndpoint || '').trim() : '';
      if (!hfKey) return reject(new Error('No Hugging Face API key set (use popup to save one).'));

      const maxRetries = 3;
      const baseDelay = 500;

      async function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

      async function attempt(at) {
        try {
          const payloadMessages = Array.isArray(messages) ? messages : [{ role: 'user', content: prompt }];

          // If a local OpenAI-compatible endpoint is configured, try it first to avoid HF billing
          if (localEndpoint && localEndpoint.length) {
            try {
              const localUrl = localEndpoint.replace(/\/$/, '') + '/v1/chat/completions';
              const localResp = await fetch(localUrl, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ model: hfModel, messages: payloadMessages })
              });
              if (localResp && localResp.ok) {
                const lj = await localResp.json().catch(()=>null);
                if (lj) {
                  if (lj && lj.choices && lj.choices[0] && lj.choices[0].message && lj.choices[0].message.content) return resolve(lj.choices[0].message.content);
                  if (Array.isArray(lj) && lj[0] && lj[0].generated_text) return resolve(lj[0].generated_text);
                  if (lj && lj.generated_text) return resolve(lj.generated_text);
                }
              }
            } catch (e) {
              // ignore local errors and fall back to HF router
              console.warn('[ai.js] local endpoint error, falling back to HF', e && e.message);
            }
          }

          const resp = await fetch('https://router.huggingface.co/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Authorization': 'Bearer ' + hfKey,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ model: hfModel, messages: payloadMessages, stream: false })
          });

          if (resp.status === 429) {
            if (at < maxRetries) {
              const jitter = Math.random() * 300;
              const delay = Math.pow(2, at) * baseDelay + jitter;
              console.warn('[ai.js] HF 429 rate limit, retrying in', Math.round(delay), 'ms');
              await sleep(delay);
              return attempt(at+1);
            }
            const txt = await resp.text();
            return reject(new Error('HuggingFace rate limit (429): ' + txt));
          }

          if (!resp.ok) {
            let txt = await resp.text();
            try {
              const bod = JSON.parse(txt);
              if (bod && bod.error && bod.error.message) txt = bod.error.message;
              if (bod && bod.error && bod.error.code === 'model_not_found') {
                return reject(new Error('Model not found: ' + hfModel + '. Update the model id in the popup.'));
              }
            } catch (e) {}
            return reject(new Error('HuggingFace error: ' + resp.status + ' ' + txt));
          }

          const json = await resp.json();
          let text = '';
          if (json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) {
            text = json.choices[0].message.content;
          } else if (Array.isArray(json) && json[0] && json[0].generated_text) {
            text = json[0].generated_text;
          } else if (json && json.generated_text) {
            text = json.generated_text;
          } else if (Array.isArray(json) && typeof json[0] === 'string') {
            text = json.join('\n');
          } else {
            text = JSON.stringify(json);
          }

          return resolve(text);
        } catch (e) {
          if (at < maxRetries) {
            const jitter = Math.random() * 300;
            const delay = Math.pow(2, at) * baseDelay + jitter;
            console.warn('[ai.js] transient error, retrying in', Math.round(delay), e && e.message);
            await sleep(delay);
            return attempt(at+1);
          }
          return reject(e);
        }
      }

      attempt(0);
    });
  });
}

async function testHfKey() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['hfApiKey','hfModel'], async (res) => {
      const hfKey = res.hfApiKey;
      const hfModel = res.hfModel || 'openai/gpt-oss-20b';
      if (!hfKey) return resolve({ ok: false, error: 'No HF key set' });
      try {
        const resp = await fetch('https://router.huggingface.co/v1/chat/completions', {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + hfKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: hfModel, messages: [{ role: 'user', content: 'Hello' }], stream: false })
        });
        if (!resp.ok) {
          const txt = await resp.text();
          return resolve({ ok: false, error: resp.status + ' ' + txt });
        }
        await resp.json();
        return resolve({ ok: true });
      } catch (e) {
        return resolve({ ok: false, error: e.message || String(e) });
      }
    });
  });
}
