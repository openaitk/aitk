/* yantra-link.js — Step 1: aitklabs.in Playground -> Yantra gateway (read-only, no payments)
 *
 * INSTALL
 *   1. Upload this file next to your index.html (same folder in the repo).
 *   2. Add ONE line just before </body>, AFTER the existing big <script> block:
 *        <script src="yantra-link.js"></script>
 *
 * WHAT IT DOES
 *   - Playground chats go to the Yantra gateway with your apikeys.in key (not OpenRouter).
 *   - Model dropdown is filled from the gateway's /v1/models, so IDs always match.
 *   - Only { role, content } is sent per message (extra fields can break strict providers).
 *   - Clear errors: bad key, out of balance, rate limit, and CORS/network failures.
 *   - Marketplace, swap and wallet code are NOT touched.
 */
(function () {
  'use strict';

  // Gateway base URL: no trailing slash, no /v1.
  // The gateway must allow CORS from https://aitklabs.in (and your github.io URL while testing).
  const YANTRA_BASE = 'https://api.aitklabs.in';
  const KEY_STORE   = 'yantra_api_key';
  window.YANTRA_BASE = YANTRA_BASE;   // lets yantra-catalogue.js reuse the same gateway URL

  let yKey = '';
  try { yKey = localStorage.getItem(KEY_STORE) || ''; } catch (e) {}
  let modelsLoaded = false;

  const byId = (id) => document.getElementById(id);

  function setMainKey(v) {
    // keep the main script's own "is a key set?" checks working
    try { pgApiKey = v; } catch (e) {}
  }

  // ── Relabel the settings panel (it still says OpenRouter) ─────────
  function relabelSettings() {
    const panel = byId('pg-settings-panel');
    if (!panel || panel.dataset.yantra) return;
    panel.dataset.yantra = '1';
    panel.querySelectorAll('div').forEach((d) => {
      const first = d.firstChild;
      if (first && first.nodeType === 3 && /OpenRouter API Key/.test(first.nodeValue)) {
        first.nodeValue = ' apikeys.in API Key ';
      }
      const a = d.children.length === 1 ? d.firstElementChild : null;
      if (a && a.tagName === 'A' && /openrouter\.ai\/keys/.test(a.href)) {
        d.innerHTML = 'Get a key at <a href="https://apikeys.in" target="_blank" style="color:var(--cyan);">apikeys.in</a>' +
          ' · Stored in this browser · sent only to the Yantra gateway';
      }
    });
    const inp = byId('pg-apikey');
    if (inp) inp.placeholder = 'Your apikeys.in API key';
  }

  // ── Load the live model list from the gateway ─────────────────────
  async function loadYantraModels(force) {
    if (modelsLoaded && !force) return;
    const sel = byId('pg-model');
    const strip = byId('pg-model-strip');
    if (!sel) return;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(YANTRA_BASE + '/v1/models', {
        headers: yKey ? { Authorization: 'Bearer ' + yKey } : {},
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const raw = Array.isArray(j) ? j : (j.data || j.models || []);
      const list = raw.map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m && m.id);
      if (!list.length) throw new Error('empty model list');

      const groups = new Map();
      list.forEach((m) => {
        const p = String(m.id).includes('/') ? String(m.id).split('/')[0] : 'other';
        if (!groups.has(p)) groups.set(p, []);
        groups.get(p).push(m);
      });

      const prev = sel.value;
      sel.innerHTML = '';
      [...groups.keys()].sort().forEach((p) => {
        const og = document.createElement('optgroup');
        const pv = (typeof MKT_PV !== 'undefined' && MKT_PV[p]) ? MKT_PV[p] : null;
        og.label = (pv ? pv.icon + ' ' + pv.name : p);
        groups.get(p).forEach((m) => {
          const o = document.createElement('option');
          o.value = m.id;
          o.textContent = m.name || m.id;
          og.appendChild(o);
          if (typeof PG_MODELS !== 'undefined' && !PG_MODELS[m.id]) {
            PG_MODELS[m.id] = { name: m.name || m.id, icon: pv ? pv.icon : '⚪', rate: { i: 0, o: 0 }, desc: 'Live from Yantra gateway' };
          }
        });
        sel.appendChild(og);
      });
      if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
      sel.dataset.source = 'yantra';
      const stale = byId('pg-new-group');
      if (stale) stale.remove();
      modelsLoaded = true;
    } catch (e) {
      modelsLoaded = false;
      const why = (e instanceof TypeError || e.name === 'AbortError')
        ? 'blocked (CORS) or offline'
        : e.message;
      if (strip) strip.textContent = '⚠️ Could not load live models (' + why + ') — showing built-in list, IDs may not match the gateway';
      console.warn('Yantra models:', e);
    }
  }

  // The main script re-adds an OpenRouter "Just Launched" group every 10 min; drop it.
  const selWatch = byId('pg-model');
  if (selWatch) {
    new MutationObserver(() => {
      if (selWatch.dataset.source === 'yantra') {
        const g = byId('pg-new-group');
        if (g) g.remove();
      }
    }).observe(selWatch, { childList: true });
  }

  // ── Playground init / key save ────────────────────────────────────
  window.pgInit = function () {
    if (!byId('pg-messages')) return;
    relabelSettings();
    const inp = byId('pg-apikey');
    if (yKey && inp) inp.value = yKey;
    setMainKey(yKey);
    pgBuildChips();
    pgRenderMessages();
    pgRefreshBalance();
    loadYantraModels().then(pgModelChange);
    if (!yKey) pgOpenSettings();
  };

  window.pgSaveKey = function () {
    const v = (byId('pg-apikey')?.value || '').trim();
    if (!v) { toast('Enter key', 'Paste your apikeys.in API key', 'err'); return; }
    yKey = v;
    setMainKey(v);
    try { localStorage.setItem(KEY_STORE, v); } catch (e) {}
    toast('✅ Key saved', 'Stored in this browser · sent only to the gateway', 'ok');
    pgCloseSettings();
    loadYantraModels(true).then(pgModelChange);
  };

  // ── Send a message through the gateway ────────────────────────────
  window.pgSend = async function () {
    if (pgSending) return;
    const inp = byId('pg-input');
    const msg = (inp?.value || '').trim();
    if (!msg) return;
    if (!yKey) {
      pgOpenSettings();
      toast('API key needed', 'Add your apikeys.in key in Settings to chat', 'err');
      return;
    }
    const model = byId('pg-model')?.value;
    if (!model) { toast('No model', 'Model list not loaded yet', 'err'); return; }

    const system = byId('pg-system')?.value || 'You are a helpful AI assistant. Be concise and accurate.';
    const temp   = parseFloat(byId('pg-temp')?.value || '0.7');
    const maxTok = parseInt(byId('pg-maxt')?.value || '1024', 10);
    const info   = PG_MODELS[model] || { name: model };

    pgMessages.push({ role: 'user', content: msg });
    pgRenderMessages();
    inp.value = '';
    inp.style.height = 'auto';

    pgSending = true;
    const sendBtn = byId('pg-send-btn');
    if (sendBtn) { sendBtn.style.opacity = '0.4'; sendBtn.disabled = true; }
    const typing = byId('pg-typing');
    const typingTxt = byId('pg-typing-text');
    if (typing) typing.style.display = 'block';
    if (typingTxt) typingTxt.textContent = info.name + ' is thinking…';
    pgScrollBottom();

    try {
      const history = pgMessages
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .slice(-20)
        .map((m) => ({ role: m.role, content: m.content }));

      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 120000);
      const res = await fetch(YANTRA_BASE + '/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + yKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: system }, ...history],
          temperature: temp,
          max_tokens: maxTok,
        }),
        signal: ctl.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        let detail = '';
        try { const j = await res.json(); detail = (j && j.error && j.error.message) || (j && j.message) || ''; } catch (e) {}
        if (res.status === 401) throw new Error('Invalid API key. Check it in Settings.');
        if (res.status === 402) throw new Error(detail || 'Insufficient balance. Top up at apikeys.in');
        if (res.status === 429) throw new Error('Rate limited. ' + detail);
        throw new Error(detail || ('Gateway error (HTTP ' + res.status + ')'));
      }

      const data = await res.json();
      const reply = data.choices?.[0]?.message?.content || '(empty response)';
      const u = data.usage || {};
      const tokens = (u.prompt_tokens || 0) + (u.completion_tokens || 0);

      pgMessages.push({ role: 'assistant', content: reply, model: info.name, tokens, cost: 0 });
      pgSessionTok += tokens;
      pgUpdateStats();
    } catch (err) {
      let m = err && err.message ? err.message : 'Request failed';
      if (err instanceof TypeError || (err && err.name === 'AbortError')) {
        m = 'Could not reach the gateway. If you are online, the gateway most likely does not allow this site in its CORS settings (allow ' +
            location.origin + ').';
      }
      pgMessages.push({ role: 'error', content: '⚠️ ' + m });
      toast('Error', m.slice(0, 80), 'err');
    }

    if (typing) typing.style.display = 'none';
    pgSending = false;
    if (sendBtn) { sendBtn.style.opacity = '1'; sendBtn.disabled = false; }
    pgRenderMessages();
    pgScrollBottom();
  };

  // ── Cost display: the gateway bills in ₹, not AITK ────────────────
  const origRender = window.pgRenderMessages;
  window.pgRenderMessages = function () {
    origRender.apply(this, arguments);
    document.querySelectorAll('#pg-messages span').forEach((s) => {
      if (/^\u2212[\d.]+ AITK$/.test(s.textContent.trim())) s.textContent = 'billed to apikeys.in';
    });
  };

  window.pgUpdateStats = function () {
    const t = byId('pg-session-tokens');
    const a = byId('pg-session-aitk');
    if (t) t.textContent = pgSessionTok.toLocaleString();
    if (a) {
      a.textContent = 'apikeys.in';
      if (a.previousElementSibling) a.previousElementSibling.textContent = 'BILLING';
    }
  };
})();
