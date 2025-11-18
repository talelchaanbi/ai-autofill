# AI AutoAnswer Inline

This simple Chrome extension fills one-to-one answer boxes on supported pages using an AI provider.

Installation

1. Open Chrome -> Extensions -> Load unpacked
2. Select the extension folder (for example `ai-autofill` or this repository folder)

Usage

- Click the extension icon to open the popup.
- Paste your OpenAI key (starts with `sk-`) and click "Save key".
- Write a prompt in the textarea and click "Generate".
-- The extension will call the background worker which calls your configured AI provider. The generated text will be inserted into the first visible answer box on the target page.
 - Click the extension icon to open the popup.
 - Paste your Hugging Face token (starts with `hf_...`) and click "Save".
 - Choose a model from the dropdown (we include a small test model `distilgpt2` for local testing).
 - Write a prompt in the chat area or use the Autofill inline UI and click "Send" or "Generate".
 -- The extension will call the background worker which calls the configured Hugging Face router API (or your local inference server if you run one). The generated text will be inserted into the first visible answer box on the target page or can be inserted via the chat Insert button.

Inline (no popup / full-screen) usage

-- On supported one-to-one pages the content script injects a floating inline UI (bottom-right). Click the round "AI" button to open a small prompt panel and generate text without opening the extension popup or leaving full-screen.
- You can also press Ctrl+Shift+G to toggle the inline UI.
- After generating, click "Fill answer" to insert the generated text into the first visible answer box.

Chat & Popout

- Toggle the popup to Chat mode to use the small chat UI. Messages are persisted locally between popup openings.
- Use the "Popout" button to open a larger chat window.
- Use "Insert" in the chat to paste the assistant response into the active page's answer textarea.

How to get a Hugging Face token

1. Create or sign into a Hugging Face account at https://huggingface.co.
2. Go to your profile -> Settings -> Access Tokens.
3. Create a new token (choose "Read" or "Inference" scope as appropriate) and copy the token that starts with `hf_`.
4. Paste that token into the extension popup (HuggingFace token) and click Save.

Notes on usage and quotas

- The extension uses the Hugging Face router API which may consume your account inference quota. If you prefer to avoid cloud billing, run a local inference server (for example, the `text-generation-webui`) and you can point the extension to a local endpoint (advanced).
- If you hit quota or token errors, use the popup's Test button to get diagnostics.

Run a local inference server (optional)

If you want to avoid cloud billing you can run a local OpenAI-compatible server (we used `text-generation-webui`). Example quick steps we used (Linux):

```bash
# clone (if you don't already have it)
git clone https://github.com/oobabooga/text-generation-webui.git ~/text-generation-webui
cd ~/text-generation-webui

# create a virtualenv and activate it
python3 -m venv venv
source venv/bin/activate

# install portable requirements (may take a few minutes)
pip install --upgrade pip
pip install -r requirements/portable/requirements.txt

# download a small test model (distilgpt2)
python download-model.py distilgpt2

# start the web UI with the OpenAI-compatible API (runs in background)
nohup python server.py --api > server.log 2>&1 &

# the UI will usually be at http://127.0.0.1:7860 and the API at http://127.0.0.1:5000
```

Once the local server is running, open the extension popup and paste `http://127.0.0.1:5000` into "Local inference API (optional)", click Save, then Test — the popup will check the local endpoint first.

Security note

This extension stores your OpenAI key locally using `chrome.storage.local`. Do not share your machine or extension folder with others if you keep secrets stored here.

Files

- `manifest.json` — extension manifest
- `popup.html` — UI to enter API key and prompt
-- `content.js` — content script that fills the page textarea
- `ai.js` — background service worker that calls OpenAI
 - `ai.js` — background service worker that calls Hugging Face router

Troubleshooting

- If nothing happens, open DevTools on the extension (chrome://extensions -> Service worker -> Inspect) to see background logs.
- Ensure the API key is valid and has enough quota.
