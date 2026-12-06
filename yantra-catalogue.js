/* yantra-catalogue.js — Step 1b: read-only "Catalogue" tab on aitklabs.in, fed by the Yantra gateway
 *
 * INSTALL (after yantra-link.js):
 *   <script src="yantra-link.js"></script>
 *   <script src="yantra-catalogue.js"></script>      <- add this line, still before </body>
 *
 * Adds a new "Catalogue" tab (desktop nav + mobile bottom bar). The existing Market tab,
 * swap and wallet code are untouched. No buying here yet: each card has "Try in Playground".
 *
 * PRICES: shown ONLY if the gateway reports an explicit currency (USD or INR) and an
 * explicit unit. Otherwise a card shows "—". Never guesses units (that caused your 1000x bug).
 * To finish pricing, edit priceOf() below, or define window.YANTRA_PRICE_ADAPTER.
 */
(function () {
  'use strict';

  const BASE = window.YANTRA_BASE || 'https://api.aitklabs.in';
  const PER_PAGE = 30;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let models = [];
  let query = '';
  let provFilter = new Set();
  let shown = PER_PAGE;
  let loadedOnce = false;
  let rawSample = null;

  // ── Price adapter ────────────────────────────────────────────────
  // Return { in, out, currency } as price per 1M tokens, or null if unknown.
  function priceOf(m) {
    if (typeof window.YANTRA_PRICE_ADAPTER === 'function') {
      try { return window.YANTRA_PRICE_ADAPTER(m) || null; } catch (e) { return null; }
    }
    const p = (m && typeof m.pricing === 'object' && m.pricing) || null;
    if (!p) return null;
    const cur = String(p.currency || m.currency || '').toUpperCase();
    if (cur !== 'USD' && cur !== 'INR') return null;          // never guess currency
    const num = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };

    if (p.input_per_1m !== undefined && p.output_per_1m !== undefined) {
      const i = num(p.input_per_1m), o = num(p.output_per_1m);
      return (i === null || o === null) ? null : { in: i, out: o, currency: cur };
    }
    const unit = String(p.unit || '').toLowerCase();
    const inRaw = p.prompt !== undefined ? p.prompt : p.input;
    const outRaw = p.completion !== undefined ? p.completion : p.output;
    const i = num(inRaw), o = num(outRaw);
    if (i === null || o === null) return null;
    if (unit === 'per_token')  return { in: i * 1e6, out: o * 1e6, currency: cur };
    if (unit === 'per_1m' || unit === 'per_million') return { in: i, out: o, currency: cur };
    return null;                                               // unit unknown -> hide
  }

  function fmtPrice(pr) {
    if (!pr) return '—';
    const sym = pr.currency === 'INR' ? '₹' : '$';
    const f = (n) => (n >= 1 ? n.toFixed(2) : n.toFixed(3));
    return sym + f(pr.in) + ' in · ' + sym + f(pr.out) + ' out <span style="color:var(--muted);font-size:9px;">/1M tokens</span>';
  }

  // ── Page injection ───────────────────────────────────────────────
  function inject() {
    if ($('page-catalogue')) return;
    const page = document.createElement('div');
    page.className = 'page z1';
    page.id = 'page-catalogue';
    page.innerHTML = `
      <div class="wrap" style="max-width:1100px;">
        <div class="s-label">📚 Live from the Yantra gateway</div>
        <h2 class="s-title" style="margin-bottom:6px;">Model Catalogue</h2>
        <p style="font-size:12px;color:var(--muted);margin-bottom:14px;">Every model the gateway can route. Pick one and try it in the Playground.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <input id="cat-search" type="text" placeholder="Search models or providers…"
            style="flex:1;min-width:200px;padding:10px 12px;background:var(--card);border:1.5px solid rgba(0,212,255,0.2);border-radius:10px;color:var(--text);font-size:13px;outline:none;font-family:inherit;">
          <button id="cat-raw-btn" style="padding:10px 12px;background:var(--card);border:1px solid var(--border2);color:var(--muted);border-radius:10px;font-size:11px;cursor:pointer;">Raw sample</button>
        </div>
        <pre id="cat-raw" style="display:none;background:#060c1a;border:1px solid var(--border2);border-radius:10px;padding:12px;font-size:11px;color:var(--green);white-space:pre-wrap;word-break:break-word;margin-bottom:10px;"></pre>
        <div id="cat-chips" style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px;"></div>
        <div id="cat-status" style="font-size:11px;color:var(--muted);margin-bottom:10px;"></div>
        <div id="cat-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:10px;"></div>
        <div id="cat-more" style="text-align:center;padding:16px;display:none;">
          <button id="cat-more-btn" style="padding:10px 26px;background:var(--card);border:1px solid var(--border2);color:var(--cyan);border-radius:10px;font-weight:700;font-size:13px;cursor:pointer;">Load more ↓</button>
        </div>
      </div>`;
    const footer = document.querySelector('footer.footer');
    (footer ? footer.parentNode : document.body).insertBefore(page, footer || null);

    const tabs = document.querySelector('.nav-tabs');
    if (tabs) {
      const b = document.createElement('button');
      b.className = 'ntab';
      b.innerHTML = '<span class="ti">📚</span> Catalogue';
      b.onclick = () => showPage('catalogue', b);
      tabs.appendChild(b);
    }
    const mob = document.querySelector('.mob-tabs');
    if (mob) {
      const b = document.createElement('button');
      b.className = 'mob-tab';
      b.innerHTML = '<span class="mi">📚</span>Catalog';
      b.onclick = () => showPage('catalogue', b, 'mob');
      mob.appendChild(b);
    }

    $('cat-search').addEventListener('input', (e) => { query = e.target.value.toLowerCase().trim(); shown = PER_PAGE; render(); });
    $('cat-more-btn').addEventListener('click', () => { shown += PER_PAGE; render(); });
    $('cat-raw-btn').addEventListener('click', () => {
      const pre = $('cat-raw');
      pre.style.display = pre.style.display === 'none' ? 'block' : 'none';
      pre.textContent = rawSample ? JSON.stringify(rawSample, null, 2).slice(0, 1800) : 'No model loaded yet.';
    });
    $('cat-grid').addEventListener('click', (e) => {
      const t = e.target.closest('[data-try]');
      if (t) return tryModel(t.getAttribute('data-try'));
      const c = e.target.closest('[data-copy]');
      if (c) {
        const id = c.getAttribute('data-copy');
        if (navigator.clipboard) navigator.clipboard.writeText(id).then(() => toast('Copied', id, 'ok')).catch(() => {});
      }
    });
    $('cat-chips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-prov]');
      if (!b) return;
      const p = b.getAttribute('data-prov');
      provFilter.has(p) ? provFilter.delete(p) : provFilter.add(p);
      shown = PER_PAGE;
      render();
    });
  }

  // ── Data ─────────────────────────────────────────────────────────
  async function load() {
    const status = $('cat-status');
    status.textContent = 'Loading models from the gateway…';
    let key = '';
    try { key = localStorage.getItem('yantra_api_key') || ''; } catch (e) {}
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      const res = await fetch(BASE + '/v1/models', { headers: key ? { Authorization: 'Bearer ' + key } : {}, signal: ctl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      const raw = Array.isArray(j) ? j : (j.data || j.models || []);
      models = raw.map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m && m.id);
      if (!models.length) throw new Error('empty model list');
      rawSample = models[0];
      loadedOnce = true;
    } catch (e) {
      const why = (e instanceof TypeError || e.name === 'AbortError') ? 'blocked (CORS) or offline' : e.message;
      status.textContent = '⚠️ Could not load models: ' + why;
      return;
    }
    render();
  }

  function providerOf(m) {
    const id = String(m.id);
    return id.includes('/') ? id.split('/')[0] : 'other';
  }
  function ctxOf(m) {
    const c = m.context_length || m.context_window || m.context || m.max_context || 0;
    return c >= 1e6 ? (c / 1e6).toFixed(1) + 'M' : c >= 1e3 ? Math.round(c / 1e3) + 'K' : '';
  }

  function render() {
    if (!loadedOnce) return;
    const provs = [...new Set(models.map(providerOf))].sort();
    $('cat-chips').innerHTML = provs.map((p) => {
      const on = provFilter.has(p);
      return `<button data-prov="${esc(p)}" style="padding:4px 11px;border-radius:20px;font-size:10px;cursor:pointer;
        border:1px solid ${on ? 'var(--cyan)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,0.1)' : 'transparent'};
        color:${on ? 'var(--cyan)' : 'var(--muted)'};">${esc(p)}</button>`;
    }).join('');

    let list = models.filter((m) =>
      (!provFilter.size || provFilter.has(providerOf(m))) &&
      (!query || String(m.id).toLowerCase().includes(query) || String(m.name || '').toLowerCase().includes(query)));

    const priced = models.filter((m) => priceOf(m)).length;
    $('cat-status').textContent = list.length + ' of ' + models.length + ' models · ' +
      (priced ? priced + ' with prices' : 'prices hidden (gateway has not reported an explicit currency + unit)');

    $('cat-grid').innerHTML = list.slice(0, shown).map((m) => {
      const ctx = ctxOf(m);
      return `<div style="background:var(--card);border:1px solid var(--border);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px;">
        <div>
          <div style="font-weight:800;font-size:14px;color:var(--text);word-break:break-word;">${esc(m.name || m.id)}</div>
          <div style="font-size:10px;color:var(--cyan);margin-top:2px;">${esc(providerOf(m))}${ctx ? ' · ' + esc(ctx) + ' ctx' : ''}</div>
        </div>
        <div data-copy="${esc(m.id)}" title="Tap to copy"
          style="font-family:var(--font-mono);font-size:10px;color:var(--green);background:rgba(0,0,0,0.22);border:1px solid var(--border);border-radius:7px;padding:6px 8px;cursor:pointer;word-break:break-all;">${esc(m.id)} 📋</div>
        <div style="font-size:11px;color:var(--text);">${fmtPrice(priceOf(m))}</div>
        <button data-try="${esc(m.id)}" style="margin-top:auto;padding:8px;background:linear-gradient(135deg,var(--cyan),#0055cc);border:none;color:#fff;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;">Try in Playground →</button>
      </div>`;
    }).join('');

    $('cat-more').style.display = list.length > shown ? 'block' : 'none';
  }

  function tryModel(id) {
    showPage('playground');
    setTimeout(() => {
      const sel = $('pg-model');
      if (!sel) return;
      if (![...sel.options].some((o) => o.value === id)) {
        const o = document.createElement('option');
        o.value = id; o.textContent = id;
        sel.appendChild(o);
      }
      sel.value = id;
      if (typeof pgModelChange === 'function') pgModelChange();
    }, 500);
  }

  // ── Wire into navigation ─────────────────────────────────────────
  inject();
  const origShowPage = window.showPage;
  window.showPage = function (name) {
    origShowPage.apply(this, arguments);
    if (name === 'catalogue' && !loadedOnce) load();
  };
})();
