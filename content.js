(() => {
  'use strict';
  if (window.__bcxArchivedLoaded) return;
  window.__bcxArchivedLoaded = true;

  const DAY = 86400000;
  const LIST_TTL = 30 * 60 * 1000; // re-read the archived list at most every 30 min
  const CONCURRENCY = 6;
  const MAX_PAGES = 60;

  // ---------- storage (chrome.storage in the extension, localStorage fallback) ----------
  const hasChromeStore = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const store = {
    async get(key) {
      if (hasChromeStore) return (await chrome.storage.local.get(key))[key];
      try { return JSON.parse(localStorage.getItem('bcx:' + key)); } catch { return undefined; }
    },
    async set(key, val) {
      if (hasChromeStore) return chrome.storage.local.set({ [key]: val });
      localStorage.setItem('bcx:' + key, JSON.stringify(val));
    },
    async remove(key) {
      if (hasChromeStore) return chrome.storage.local.remove(key);
      localStorage.removeItem('bcx:' + key);
    }
  };

  const state = {
    enabled: false,
    account: null,
    projects: [],      // [{id, name, href, archived, archivedAt}]
    dates: {},         // id -> [startISO, endISO] | 0 (no dates)
    loading: false,
    done: 0,
    total: 0,
    version: 0,
    error: null
  };

  const isLineup = () => /^\/\d+\/lineup/.test(location.pathname);
  const accountId = () => (location.pathname.match(/^\/(\d+)\//) || [])[1];
  const parseISO = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fmt = (ms, withYear) => new Date(ms).toLocaleDateString(undefined,
    Object.assign({ month: 'short', day: 'numeric', timeZone: 'UTC' }, withYear ? { year: 'numeric' } : {}));

  // ---------- data ----------
  async function fetchDoc(url) {
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' } });
    if (!res.ok) throw new Error(res.status + ' ' + url);
    return new DOMParser().parseFromString(await res.text(), 'text/html');
  }

  async function loadProjectList(force) {
    const key = 'list:' + state.account;
    const cached = await store.get(key);
    if (!force && cached && Date.now() - cached.at < LIST_TTL) return cached.items;

    const items = [];
    const seen = new Set();
    for (let page = 1; page <= MAX_PAGES; page++) {
      const doc = await fetchDoc(`/${state.account}/projects/directory?view=inactive&page=${page}`);
      let fresh = 0;
      for (const a of doc.querySelectorAll('a.project-list__project')) {
        const href = a.getAttribute('href') || '';
        const m = href.match(/^\/(\d+)\/projects\/(\d+)$/);
        if (!m || seen.has(m[2])) continue;
        seen.add(m[2]);
        fresh++;
        const badge = a.querySelector('.project-purpose-badge');
        let archived = '', archivedAt = '';
        if (badge) {
          archivedAt = (badge.querySelector('time') || {}).getAttribute?.('datetime') || '';
          const clone = badge.cloneNode(true);
          clone.querySelectorAll('time').forEach((t) => t.remove());
          archived = clone.textContent.replace(/\s+/g, ' ').trim();
        }
        items.push({
          id: m[2],
          href,
          name: a.getAttribute('title') || (a.querySelector('.project-list__name') || a).textContent.trim(),
          archived,
          archivedAt
        });
      }
      if (!fresh) break; // empty or repeated page: we're past the end
    }
    await store.set(key, { at: Date.now(), items });
    return items;
  }

  async function loadProjectDates(project) {
    const doc = await fetchDoc(project.href);
    const pill = doc.querySelector('[data-project-schedule-start-date-value]');
    if (!pill) return 0;
    const s = pill.getAttribute('data-project-schedule-start-date-value');
    const e = pill.getAttribute('data-project-schedule-end-date-value') || s;
    return s ? [s, e] : 0;
  }

  async function ensureData(force) {
    if (state.loading) return;
    state.loading = true;
    state.error = null;
    updateButton();
    const datesKey = 'dates:' + state.account;
    try {
      if (force) await store.remove(datesKey);
      state.dates = (await store.get(datesKey)) || {};
      state.projects = await loadProjectList(force);
      state.version++;
      scheduleRender();

      const todo = state.projects.filter((p) => !(p.id in state.dates));
      state.total = todo.length;
      state.done = 0;
      updateButton();

      let sinceSave = 0;
      let next = 0;
      const worker = async () => {
        while (state.enabled && next < todo.length) {
          const p = todo[next++];
          try {
            state.dates[p.id] = await loadProjectDates(p);
            if (++sinceSave >= 10) { sinceSave = 0; store.set(datesKey, state.dates); }
          } catch (err) {
            // leave uncached so it is retried next time
          }
          state.done++;
          state.version++;
          updateButton();
          scheduleRender();
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      await store.set(datesKey, state.dates);
    } catch (err) {
      state.error = String(err && err.message || err);
    } finally {
      state.loading = false;
      state.version++;
      updateButton();
      scheduleRender();
    }
  }

  // ---------- toggle button ----------
  function updateButton() {
    const btn = document.getElementById('bcx-toggle');
    if (!btn) return;
    btn.setAttribute('aria-pressed', String(state.enabled));
    if (!state.enabled) btn.textContent = 'Show archived';
    else if (state.loading && state.total) btn.textContent = `Archived: loading ${state.done}/${state.total}…`;
    else if (state.loading) btn.textContent = 'Archived: loading…';
    else btn.textContent = 'Hide archived';
    btn.title = 'Shift-click to refresh archived data';
  }

  function ensureButton() {
    if (document.getElementById('bcx-toggle')) return;
    const actions = document.querySelector('.perma-toolbar__actions');
    if (!actions) return;
    const btn = document.createElement('button');
    btn.id = 'bcx-toggle';
    btn.type = 'button';
    btn.className = 'perma-toolbar__btn btn btn--sm btn--ghost';
    btn.addEventListener('click', async (ev) => {
      if (ev.shiftKey && state.enabled) { ensureData(true); return; }
      state.enabled = !state.enabled;
      await store.set('enabled', state.enabled);
      updateButton();
      if (state.enabled) ensureData(false);
      scheduleRender();
    });
    actions.insertBefore(btn, actions.firstChild);
    updateButton();
  }

  // ---------- rendering ----------
  let lastSig = '';

  function geometry(host) {
    const week = document.querySelector('.lineup__week time[datetime]');
    if (!week) return null;
    const li = week.closest('.lineup__week');
    const r = li.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    if (!r.width || !h.width) return null;
    return { w0: parseISO(week.getAttribute('datetime')), x0: r.left - h.left, ppd: r.width / 7, width: h.width };
  }

  function render() {
    let host = document.getElementById('bcx-archived');
    if (!state.enabled || !isLineup()) { if (host) host.remove(); lastSig = ''; return; }
    const canvas = document.querySelector('.lineup__canvas');
    if (!canvas) return;
    // The active cards live in an absolutely positioned, scrolling list inside the
    // canvas, so the archived section goes directly below the canvas instead.
    if (!host) {
      host = document.createElement('div');
      host.id = 'bcx-archived';
      canvas.insertAdjacentElement('afterend', host);
      lastSig = '';
    } else if (host.previousElementSibling !== canvas) {
      canvas.insertAdjacentElement('afterend', host);
    }
    host.style.width = canvas.getBoundingClientRect().width + 'px';
    const g = geometry(host);
    if (!g) return;

    const sig = [g.w0, Math.round(g.x0), Math.round(g.width), state.version, state.loading].join('|');
    if (sig === lastSig) return;
    lastSig = sig;
    host.style.backgroundSize = (g.ppd * 7) + 'px 100%';
    host.style.backgroundPosition = g.x0 + 'px 0';

    const rows = [];
    for (const p of state.projects) {
      const d = state.dates[p.id];
      if (!d) continue;
      const s = parseISO(d[0]);
      const e = parseISO(d[1]);
      const left = g.x0 + ((s - g.w0) / DAY) * g.ppd;
      const right = g.x0 + (((e - g.w0) / DAY) + 1) * g.ppd;
      if (right <= 0 || left >= g.width) continue;
      rows.push({ p, s, e, left, right });
    }
    rows.sort((a, b) => a.s - b.s || a.p.name.localeCompare(b.p.name));

    host.textContent = '';
    const head = document.createElement('h2');
    head.className = 'bcx-head';
    head.textContent = 'Archived projects';
    const small = document.createElement('small');
    small.textContent = state.error ? `Error: ${state.error}` :
      state.loading ? `loading… ${state.done}/${state.total || '?'}` : `${rows.length} in this timeframe`;
    head.appendChild(small);
    host.appendChild(head);

    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'bcx-empty';
      empty.textContent = state.loading ? 'Looking up archived projects…' : 'No archived projects in this timeframe.';
      host.appendChild(empty);
      return;
    }

    for (const { p, s, e, left, right } of rows) {
      const row = document.createElement('div');
      row.className = 'bcx-row';
      const l = Math.max(left, 0);
      const r = Math.min(right, g.width);
      const w = Math.max(r - l, 8);
      const sameYear = new Date(s).getUTCFullYear() === new Date(e).getUTCFullYear();
      const datesText = `${fmt(s, !sameYear)} – ${fmt(e, true)}`;
      const tip = [p.name, datesText, p.archived].filter(Boolean).join('\n');

      const bar = document.createElement('a');
      bar.className = 'bcx-bar';
      bar.href = p.href;
      bar.title = tip;
      bar.style.left = l + 'px';
      bar.style.width = w + 'px';
      if (left < 0) bar.classList.add('bcx-clip-left');
      if (right > g.width) bar.classList.add('bcx-clip-right');

      if (w < 150) {
        bar.classList.add('bcx-narrow');
        const label = document.createElement('a');
        label.className = 'bcx-outside';
        label.href = p.href;
        label.title = tip;
        label.textContent = p.name;
        if (l + w > g.width - 220) { label.style.right = (g.width - l + 6) + 'px'; }
        else { label.style.left = (l + w + 6) + 'px'; }
        row.append(bar, label);
      } else {
        const title = document.createElement('span');
        title.className = 'bcx-title';
        title.textContent = p.name;
        bar.appendChild(title);
        if (w > 300) {
          const dt = document.createElement('span');
          dt.className = 'bcx-dates';
          dt.textContent = datesText;
          bar.appendChild(dt);
        }
        row.appendChild(bar);
      }
      host.appendChild(row);
    }
  }

  let raf = 0;
  function scheduleRender() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(render);
  }

  // ---------- lifecycle (Basecamp navigates with Turbo, so the page is not reloaded) ----------
  let busy = null;
  function ensure() {
    if (!isLineup()) return;
    const acct = accountId();
    if (acct !== state.account) {
      state.account = acct;
      state.projects = []; state.dates = {}; state.version++; lastSig = '';
      if (state.enabled) ensureData(false);
    }
    ensureButton();
    updateButton();
    if (state.enabled) scheduleRender();
  }
  function scheduleEnsure() {
    clearTimeout(busy);
    busy = setTimeout(ensure, 120);
  }

  async function init() {
    state.enabled = !!(await store.get('enabled'));
    state.account = isLineup() ? accountId() : null;
    new MutationObserver(scheduleEnsure).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', scheduleEnsure);
    document.addEventListener('turbo:load', scheduleEnsure);
    ensure();
    if (state.enabled && isLineup()) ensureData(false);
  }
  init();
})();
