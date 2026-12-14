
'use strict';

/* ==========================================================================
   Plancope — frontend app (vanilla JS, hash-based routing)
   ========================================================================== */

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const main = $('#main');
const modalRoot = $('#modal-root');
const toastRoot = $('#toast-root');

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function fmtDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'err' ? ' err' : '');
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}

// ---------------------------------------------------------------------------
// Inline field validation (errors appear directly below each field)
// ---------------------------------------------------------------------------

function fieldErr(id, message) {
  return `<div class="field-error" data-err-for="${id}">${esc(message)}</div>`;
}

function showFieldError(root, id, message) {
  const err = $(`[data-err-for="${id}"]`, root);
  if (err) { err.textContent = message; err.classList.add('show'); }
  const field = $(`#${id}`, root);
  if (field) field.classList.add('invalid');
  const dp = $(`.dp[data-dpid="${id}"]`, root);
  if (dp) dp.classList.add('invalid');
}

function clearFieldErrors(root) {
  $$('[data-err-for]', root).forEach((el) => el.classList.remove('show'));
  $$('.invalid', root).forEach((el) => el.classList.remove('invalid'));
}

function bindErrorClearing(root) {
  const clear = (id) => {
    const err = $(`[data-err-for="${id}"]`, root);
    if (err) err.classList.remove('show');
    const field = $(`#${id}`, root);
    if (field) field.classList.remove('invalid');
    const dp = $(`.dp[data-dpid="${id}"]`, root);
    if (dp) dp.classList.remove('invalid');
  };
  const handler = (e) => {
    const t = e.target;
    if (!t || !t.closest) return;
    const dp = t.closest('.dp');
    if (dp) clear(dp.dataset.dpid);
    else if (t.id) clear(t.id);
  };
  root.addEventListener('input', handler);
  root.addEventListener('change', handler);
}

// ---------------------------------------------------------------------------
// Transport — works in two environments:
//   1. Served from Apps Script (google.script.run bridge)
//   2. Hosted anywhere else, e.g. GitHub Pages (POST envelope to GAS_URL)
// Session token lives in localStorage (Apps Script does not allow custom cookies)
// ---------------------------------------------------------------------------

const GAS_URL = (window.PLANCOPE_CONFIG && window.PLANCOPE_CONFIG.apiUrl) || '';
const IN_GAS = typeof google !== 'undefined' && google.script && google.script.run;

const _memStore = {};
const storage = (() => {
  try {
    localStorage.setItem('__plancope_test', '1');
    localStorage.removeItem('__plancope_test');
    return localStorage;
  } catch {
    return {
      getItem: (k) => (k in _memStore ? _memStore[k] : null),
      setItem: (k, v) => { _memStore[k] = v; },
      removeItem: (k) => { delete _memStore[k]; },
    };
  }
})();

function getToken() { return storage.getItem('plancope_token') || ''; }
function setToken(t) {
  if (t) storage.setItem('plancope_token', t);
  else storage.removeItem('plancope_token');
}

function handleEnvelope(env) {
  if (!env || typeof env !== 'object' || !('ok' in env)) throw new Error('Bad server response');
  if (!env.ok) {
    if (env.status === 401) {
      setToken(null);
      showLogin();
    }
    const err = new Error(env.error || 'Request failed');
    err.field = env.field || null;
    throw err;
  }
  return env.data;
}

// ---------------------------------------------------------------------------
// Busy guards — no double submits (duplicate data), visible progress
// ---------------------------------------------------------------------------

// Every write (POST/PUT/PATCH/DELETE) runs serialized, in order; a failed
// write never blocks the ones behind it.
let __writeChain = Promise.resolve();
function enqueueWrite(op) {
  const result = __writeChain.then(op, op);
  __writeChain = result.then(() => {}, () => {});
  return result;
}

const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'];
const WRITE_FREE_PATHS = ['/login', '/logout'];

// Mark a button busy: disabled + spinner (+"label" text, when given).
function busyBtn(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.disabled = true;
    btn.classList.add('is-busy');
    if (label) {
      btn.dataset.busyLabel = btn.innerHTML;
      btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span>' + esc(label);
    }
  } else {
    btn.disabled = false;
    btn.classList.remove('is-busy');
    if (btn.dataset.busyLabel != null) {
      btn.innerHTML = btn.dataset.busyLabel;
      delete btn.dataset.busyLabel;
    }
  }
}

// The button that submitted a form (works with the `form=""` footer buttons
// and with implicit Enter-key submissions).
function submitBtnOf(e, scope) {
  return (e && e.submitter) || $('button[type="submit"]', scope || document);
}

// Global "Syncing…" pill, shown whenever any API call is in flight.
let __pendingApi = 0;
let __syncEl = null;
function apiTick(delta) {
  __pendingApi = Math.max(0, __pendingApi + delta);
  if (!__syncEl) {
    __syncEl = document.createElement('div');
    __syncEl.id = 'sync-indicator';
    __syncEl.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span>Syncing…';
    document.body.appendChild(__syncEl);
  }
  __syncEl.classList.toggle('visible', __pendingApi > 0);
}

async function api(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const isWrite = WRITE_METHODS.includes(method) && !WRITE_FREE_PATHS.includes(path);
  const call = () => apiSend(path, options);
  apiTick(1);
  try {
    return isWrite ? await enqueueWrite(call) : await call();
  } finally {
    apiTick(-1);
  }
}

async function apiSend(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  let payload = null;
  if (options.body != null) {
    payload = typeof options.body === 'string' ? JSON.parse(options.body) : options.body;
  }
  const token = getToken();

  if (IN_GAS) {
    return new Promise((resolve, reject) => {
      google.script.run
        .withSuccessHandler(resolve)
        .withFailureHandler((e) => reject(new Error((e && e.message) || 'Server error')))
        .apiEntry(token, method, path, payload);
    }).then(handleEnvelope);
  }

  if (!GAS_URL) throw new Error('PLANCOPE_CONFIG.apiUrl is not set — check config.js');
  const res = await fetch(GAS_URL, {
    method: 'POST',
    // text/plain on purpose: other content types trigger a CORS preflight
    // that Apps Script does not answer.
    body: JSON.stringify({ token, method, path, payload }),
  });
  const env = await res.json().catch(() => null);
  return handleEnvelope(env);
}

function downloadBase64(filename, base64) {
  const a = document.createElement('a');
  a.href = 'data:application/octet-stream;base64,' + base64;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ---------------------------------------------------------------------------
// Constants & state
// ---------------------------------------------------------------------------

const STATUSES = ['Backlog', 'In Progress', 'Done', 'Hold', 'Drop'];
const STATUS_CARD_ORDER = ['Total', 'Backlog', 'In Progress', 'Done', 'Hold', 'Drop'];
const TYPES = ['Bug', 'CR', 'Improvement', 'New'];
const NOTE_COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'peach', 'mint'];

const STATUS_HEX = {
  'Backlog': '#64748b',
  'In Progress': '#3b82f6',
  'Done': '#22c55e',
  'Hold': '#f59e0b',
  'Drop': '#ef4444',
};

const ICONS = {
  pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
  template: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>',
  ul: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.5" cy="18" r="1.2" fill="currentColor" stroke="none"/></svg>',
  ol: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 6h11M10 12h11M10 18h11"/><text x="2.5" y="8.4" font-size="7.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">1</text><text x="2.5" y="14.4" font-size="7.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">2</text><text x="2.5" y="20.4" font-size="7.5" fill="currentColor" stroke="none" font-family="system-ui" font-weight="700">3</text></svg>',
  calendar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
};

const state = {
  route: 'dashboard',
  applications: [],
  devs: [],
  meetings: [],
  notes: [],
  users: [],
  currentUser: null,
  filters: { q: '', application: '', type: '', status: '' },
  sort: { key: 'createdAt', dir: -1 },
  pagination: { page: 1, pageSize: 10 },
  appPagination: { page: 1, pageSize: 10 },
  meetingFilters: { from: '', to: '' },
};

async function loadAll() {
  const data = await api('/bootstrap');
  state.applications = data.applications || [];
  state.devs = data.developments || [];
  state.meetings = data.meetings || [];
  state.notes = data.notes || [];
  state.users = data.users || [];
  state.currentUser = data.me || null;
}

function refreshNav() {
  $('#nav-apps').textContent = state.applications.length || '';
  $('#nav-devs').textContent = state.devs.length || '';
  $('#nav-meetings').textContent = state.meetings.length || '';
  $('#nav-notes').textContent = state.notes.length || '';
  $('#nav-users').textContent = state.users.length || '';
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

const routes = {
  dashboard: renderDashboard,
  developments: renderDevelopments,
  applications: renderApplications,
  users: renderUsers,
  meetings: renderMeetings,
  notes: renderNotes,
};

function render() {
  const hash = location.hash.replace(/^#\/?/, '') || 'dashboard';
  state.route = hash;
  const base = hash.split('/')[0];
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.route === base));
  try {
    let m;
    if (hash === 'meetings/new') {
      renderMeetingForm(null);
    } else if ((m = hash.match(/^meetings\/edit\/(\d+)$/))) {
      renderMeetingForm(Number(m[1]));
    } else if ((m = hash.match(/^meetings\/detail\/(\d+)$/))) {
      renderMeetingDetail(Number(m[1]));
    } else if (hash === 'notes/new') {
      renderNoteForm(null);
    } else if ((m = hash.match(/^notes\/edit\/(\d+)$/))) {
      renderNoteForm(Number(m[1]));
    } else if ((m = hash.match(/^notes\/detail\/(\d+)$/))) {
      renderNoteDetail(Number(m[1]));
    } else {
      (routes[base] || renderDashboard)();
    }
  } catch (err) {
    console.error(err);
    main.innerHTML = `<div class="error-card"><h3>Something went wrong</h3><p>${esc(err.message)}</p></div>`;
  }
  window.scrollTo({ top: 0 });
}

// ---------------------------------------------------------------------------
// Shared components
// ---------------------------------------------------------------------------

function pageHead(title, _sub, actionsHTML = '') {
  return `
    <header class="page-head">
      <h1>${esc(title)}</h1>
      <div class="page-actions">${actionsHTML}</div>
    </header>`;
}

function statusBadge(status) {
  const s = STATUSES.includes(status) ? status : 'Backlog';
  return `<span class="badge s-${s.toLowerCase().replace(/\s+/g, '-')}">${esc(s)}</span>`;
}

function statCard(cls, label, count) {
  return `
    <div class="stat-card ${cls}">
      <span class="stat-dot"></span>
      <span class="stat-meta">
        <span class="stat-num">${count}</span>
        <span class="stat-label">${esc(label)}</span>
      </span>
    </div>`;
}

function donutSVG(counts) {
  const total = counts.reduce((s, c) => s + c.value, 0);
  const R = 58;
  const C = 2 * Math.PI * R;
  let offset = 0;
  const segs = total > 0
    ? counts.filter((c) => c.value > 0).map((c) => {
        const len = (c.value / total) * C;
        const seg = `<circle r="${R}" cx="80" cy="80" fill="none" stroke="${c.color}" stroke-width="24"
          stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-offset}" transform="rotate(-90 80 80)"/>`;
        offset += len;
        return seg;
      }).join('')
    : '';
  return `
    <svg viewBox="0 0 160 160" class="donut">
      ${total > 0 ? segs : `<circle r="${R}" cx="80" cy="80" fill="none" stroke="#eef0f6" stroke-width="24"/>`}
      <text x="80" y="78" text-anchor="middle" class="donut-num">${total}</text>
      <text x="80" y="97" text-anchor="middle" class="donut-label">total items</text>
    </svg>`;
}

function legendHTML(counts) {
  const total = counts.reduce((s, c) => s + c.value, 0) || 1;
  return `<div class="legend">
    ${counts.map((c) => `
      <div class="legend-row">
        <span class="legend-swatch" style="background:${c.color}"></span>
        <span class="legend-label">${esc(c.label)}</span>
        <span class="legend-val">${c.value}</span>
        <span class="legend-pct">${Math.round((c.value / total) * 100)}%</span>
      </div>`).join('')}
  </div>`;
}

function barListHTML(rows, color) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return `<div class="bar-list">
    ${rows.map((r) => `
      <div class="bar-row">
        <span class="bar-label" title="${esc(r.label)}">${esc(r.label)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${(r.value / max) * 100}%;background:${color}"></div></div>
        <span class="bar-val">${r.value}</span>
      </div>`).join('')}
  </div>`;
}

function countBy(list, key) {
  const map = {};
  for (const item of list) {
    const k = item[key] || '—';
    map[k] = (map[k] || 0) + 1;
  }
  return map;
}

// ---------------------------------------------------------------------------
// View: Dashboard
// ---------------------------------------------------------------------------

const MAX_LIST = 5;

function renderDashboard() {
  const devs = state.devs;
  const meetings = state.meetings;

  const statusCounts = countBy(devs, 'status');
  const countFor = (label) => (label === 'Total' ? devs.length : statusCounts[label] || 0);
  const cards = STATUS_CARD_ORDER.map((label) => [
    `st-${label.toLowerCase().replace(/\s+/g, '')}`,
    label,
    countFor(label),
  ]);

  const donutCounts = STATUSES.map((s) => ({ label: s, value: statusCounts[s] || 0, color: STATUS_HEX[s] }));

  const byApp = Object.entries(countBy(devs, 'application'))
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);

  const byType = TYPES.map((t) => ({ label: t, value: countBy(devs, 'type')[t] || 0 }));

  const today = todayStr();
  const allUpcoming = devs
    .filter((d) => d.status !== 'Done' && d.status !== 'Drop')
    .sort((a, b) => (a.targetDate || '9999').localeCompare(b.targetDate || '9999'));
  const upcoming = allUpcoming.slice(0, MAX_LIST);

  const deployments = devs
    .filter((d) => d.deployDate)
    .sort((a, b) => b.deployDate.localeCompare(a.deployDate))
    .slice(0, MAX_LIST);

  const sortedMeetings = [...meetings].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const recentMeetings = sortedMeetings.slice(0, MAX_LIST);
  const openActions = [];
  for (const m of sortedMeetings) {
    for (const a of m.actionItems || []) {
      if (!a.done) openActions.push({ meeting: m, item: a });
    }
  }

  main.innerHTML = `
    ${pageHead('Dashboard', 'Overview of your development progress')}

    <section class="stat-grid">
      ${cards.map(([cls, label, count]) => statCard(cls, label, count)).join('')}
    </section>

    <section class="grid-3">
      <div class="card">
        <h3>Status Distribution</h3>
        <div class="donut-wrap">${donutSVG(donutCounts)}${legendHTML(donutCounts)}</div>
      </div>
      <div class="card">
        <h3>By Application</h3>
        ${byApp.length ? barListHTML(byApp, '#4f46e5') : '<div class="mini-empty">No data yet</div>'}
      </div>
      <div class="card">
        <h3>By Type</h3>
        ${byType.length ? barListHTML(byType, '#0ea5e9') : '<div class="mini-empty">No data yet</div>'}
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Upcoming &amp; Overdue</h3><a class="card-link" href="#/developments">View all →</a></div>
        <div class="mini-list">
          ${upcoming.length ? upcoming.map((d) => {
            const overdue = d.targetDate && d.targetDate < today;
            return `
              <div class="mini-item">
                <div class="mini-main">
                  <div class="mini-title" title="${esc(d.feature)}">${esc(d.feature)}</div>
                  <div class="mini-meta">${esc(d.application || '—')} • ${esc(d.type || '—')}</div>
                </div>
                ${overdue ? '<span class="chip overdue">Overdue</span>' : ''}
                ${statusBadge(d.status)}
                <span class="mini-date ${overdue ? 'overdue' : ''}">${d.targetDate ? fmtDate(d.targetDate) : 'No target'}</span>
              </div>`;
          }).join('') : '<div class="mini-empty">Nothing pending 🎉</div>'}
          ${allUpcoming.length > MAX_LIST ? `<div class="mini-empty">+ ${allUpcoming.length - MAX_LIST} more — see Developments</div>` : ''}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>Open Action Items</h3><a class="card-link" href="#/meetings">All meetings →</a></div>
        <div class="mini-list">
          ${openActions.length ? openActions.slice(0, MAX_LIST).map(({ meeting, item }) => `
            <div class="check-item">
              <input type="checkbox" data-toggle-meeting="${meeting.id}" data-aid="${item.id}" />
              <div class="check-body" title="${esc(item.text)}">
                ${esc(item.text)}
                <div class="check-src">${esc(meeting.title || 'Meeting')} • ${fmtDate(meeting.date)}</div>
              </div>
            </div>`).join('') : '<div class="mini-empty">No open action items 🎉</div>'}
          ${openActions.length > MAX_LIST ? `<div class="mini-empty">+ ${openActions.length - MAX_LIST} more — see Meetings</div>` : ''}
        </div>
      </div>
    </section>

    <section class="grid-2">
      <div class="card">
        <div class="card-head"><h3>Recent Deployments</h3><a class="card-link" href="#/developments">View all →</a></div>
        <div class="mini-list">
          ${deployments.length ? deployments.map((d) => `
            <div class="mini-item">
              <div class="mini-main">
                <div class="mini-title" title="${esc(d.feature)}">${esc(d.feature)}</div>
                <div class="mini-meta">${esc(d.application || '—')} • ${esc(d.type || '—')}</div>
              </div>
              <span class="mini-date">${fmtDate(d.deployDate)}</span>
            </div>`).join('') : '<div class="mini-empty">No deployments recorded yet</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3>Recent Meetings</h3><a class="card-link" href="#/meetings">All meetings →</a></div>
        <div class="mini-list">
          ${recentMeetings.length ? recentMeetings.map((m) => {
            const open = (m.actionItems || []).filter((a) => !a.done).length;
            return `
              <div class="mini-item">
                <div class="mini-main">
                  <div class="mini-title" title="${esc(m.title || 'Untitled meeting')}">${esc(m.title || 'Untitled meeting')}</div>
                  <div class="mini-meta">${open ? `${open} open action item${open > 1 ? 's' : ''}` : 'All action items done'}</div>
                </div>
                <span class="mini-date">${fmtDate(m.date)}</span>
              </div>`;
          }).join('') : '<div class="mini-empty">No meetings recorded yet</div>'}
        </div>
      </div>
    </section>`;

  // Wire events
  $$('[data-toggle-meeting]', main).forEach((cb) => {
    cb.addEventListener('change', async () => {
      const meeting = state.meetings.find((m) => String(m.id) === cb.dataset.toggleMeeting);
      if (!meeting) return;
      const item = (meeting.actionItems || []).find((a) => String(a.id) === cb.dataset.aid);
      if (!item) return;
      item.done = cb.checked;
      cb.disabled = true;
      cb.classList.add('is-busy');
      try {
        await api(`/meetings/${meeting.id}`, { method: 'PUT', body: JSON.stringify({ actionItems: meeting.actionItems }) });
        // Re-render so completed items leave the "Open Action Items" list immediately
        renderDashboard();
        toast(cb.checked ? 'Action item completed' : 'Action item reopened');
      } catch (err) {
        toast(err.message, 'err');
        item.done = !cb.checked;
      } finally {
        cb.disabled = false;
        cb.classList.remove('is-busy');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// View: Developments
// ---------------------------------------------------------------------------

function appOptions(currentValue) {
  const names = new Set(state.applications.map((a) => a.name));
  if (currentValue) names.add(currentValue);
  return [...names].sort((a, b) => a.localeCompare(b));
}

function filteredDevs() {
  const { q, application, type, status } = state.filters;
  const query = q.trim().toLowerCase();
  return state.devs.filter((d) => {
    if (query && !`${d.feature} ${d.note} ${d.application}`.toLowerCase().includes(query)) return false;
    if (application && (d.application || '') !== application) return false;
    if (type && (d.type || '') !== type) return false;
    if (status && (d.status || '') !== status) return false;
    return true;
  });
}

function sortedDevs(rows) {
  const { key, dir } = state.sort;
  const base = [...rows].sort((a, b) => (a.id || 0) - (b.id || 0));
  if (!key) return base;
  return base.sort((a, b) => {
    const av = String(a[key] || '');
    const bv = String(b[key] || '');
    if (!av && !bv) return 0;
    if (!av) return 1;  // empty dates always last
    if (!bv) return -1;
    return av.localeCompare(bv) * dir;
  });
}

const SORT_ICON = '<svg class="sort-svg" viewBox="0 0 10 14"><path d="M5 0 8.5 4.5H1.5Z"/><path d="M5 14 1.5 9.5H8.5Z"/></svg>';

function sortableTH(label, key) {
  const active = state.sort.key === key;
  const ind = active
    ? `<span class="sort-ind">${state.sort.dir === 1 ? '▲' : '▼'}</span>`
    : `<span class="sort-hint">${SORT_ICON}</span>`;
  return `<th class="sortable ${active ? 'sorted' : ''}" data-sort="${key}">${label} ${ind}</th>`;
}

function renderDevelopments() {
  const apps = [...new Set([...state.applications.map((a) => a.name), ...state.devs.map((d) => d.application)].filter(Boolean))].sort();
  const { q, application, type, status } = state.filters;

  main.innerHTML = `
    ${pageHead('Developments', 'All tracked features, changes and improvements', `
      <button class="btn" data-action="download-template" type="button" title="Excel template with dropdowns for importing">${ICONS.template} Download Template</button>
      <button class="btn" data-action="import-csv" type="button" title="Import from .csv or .xlsx">${ICONS.upload} Import</button>
      <button class="btn" data-action="export-xlsx" type="button" title="Download all developments as .xlsx">${ICONS.download} Export</button>
      <input type="file" id="file-csv" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden />
      <button class="btn primary" data-action="add-dev" type="button">${ICONS.plus} Add Development</button>
    `)}

    <div class="card table-card">
      <div class="toolbar">
        <div class="search">
          ${ICONS.search}
          <input type="text" id="f-q" placeholder="Search feature or note…" value="${esc(q)}" />
        </div>
        <select id="f-app">
          <option value="">All Applications</option>
          ${apps.map((a) => `<option value="${esc(a)}" ${a === application ? 'selected' : ''}>${esc(a)}</option>`).join('')}
        </select>
        <select id="f-type">
          <option value="">All Types</option>
          ${TYPES.map((t) => `<option value="${t}" ${t === type ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
        <select id="f-status">
          <option value="">All Statuses</option>
          ${STATUSES.map((s) => `<option value="${s}" ${s === status ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <button class="btn small" id="btn-clear-filters" type="button" hidden>${ICONS.x} Clear Filters</button>
        <span class="spacer"></span>
      </div>
      <div class="table-scroll">
        <table class="dev-table">
          <colgroup>
            <col style="width: 300px" />
            <col style="width: 125px" />
            <col style="width: 115px" />
            <col style="width: 125px" />
            <col style="width: 125px" />
            <col style="width: 115px" />
            <col style="width: 115px" />
            <col style="width: 185px" />
            <col style="width: 104px" />
          </colgroup>
          <thead>
            <tr>
              <th>Feature</th><th>Application</th><th>Type</th>
              ${sortableTH('Release Target', 'targetDate')}
              ${sortableTH('Deploy Date', 'deployDate')}
              ${sortableTH('Created', 'createdAt')}
              <th>Status</th><th>Note</th><th>Action</th>
            </tr>
          </thead>
          <tbody id="dev-tbody"></tbody>
        </table>
      </div>
      <div class="table-foot">
        <span class="foot-count" id="page-info"></span>
        <div class="pager">
          <label class="ps-label" for="page-size">Rows</label>
          <select id="page-size">
            ${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === state.pagination.pageSize ? 'selected' : ''}>${n}</option>`).join('')}
          </select>
          <button class="pg-btn" data-page="prev" type="button" title="Previous page">‹</button>
          <span class="pg-nums" id="pg-nums"></span>
          <button class="pg-btn" data-page="next" type="button" title="Next page">›</button>
        </div>
      </div>
    </div>`;

  renderDevRows();

  $('#f-q').addEventListener('input', (e) => { state.filters.q = e.target.value; state.pagination.page = 1; renderDevRows(); });
  $('#f-app').addEventListener('change', (e) => { state.filters.application = e.target.value; state.pagination.page = 1; renderDevRows(); });
  $('#f-type').addEventListener('change', (e) => { state.filters.type = e.target.value; state.pagination.page = 1; renderDevRows(); });
  $('#f-status').addEventListener('change', (e) => { state.filters.status = e.target.value; state.pagination.page = 1; renderDevRows(); });
  $$('th.sortable', main).forEach((th) => {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (state.sort.key === k) state.sort.dir *= -1;
      else state.sort = { key: k, dir: 1 };
      state.pagination.page = 1;
      renderDevelopments();
    });
  });

  // Pagination controls
  $('#page-size').addEventListener('change', (e) => {
    state.pagination.pageSize = Number(e.target.value);
    state.pagination.page = 1;
    renderDevRows();
  });
  $('[data-page="prev"]').addEventListener('click', () => { state.pagination.page -= 1; renderDevRows(); });
  $('[data-page="next"]').addEventListener('click', () => { state.pagination.page += 1; renderDevRows(); });
  $('#pg-nums').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-goto]');
    if (!btn) return;
    state.pagination.page = Number(btn.dataset.goto);
    renderDevRows();
  });

  $('#btn-clear-filters').addEventListener('click', () => {
    state.filters = { q: '', application: '', type: '', status: '' };
    state.pagination.page = 1;
    $('#f-q').value = '';
    $('#f-app').value = '';
    $('#f-type').value = '';
    $('#f-status').value = '';
    renderDevRows();
  });

  $('[data-action="add-dev"]').addEventListener('click', () => openDevModal());
  $('[data-action="export-xlsx"]').addEventListener('click', async () => {
    try {
      const res = await api('/developments/export-xlsx');
      downloadBase64(res.filename || 'developments-export.xlsx', res.base64);
      toast('Export downloaded');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  $('[data-action="download-template"]').addEventListener('click', async () => {
    try {
      const res = await api('/developments/template-xlsx');
      downloadBase64(res.filename || 'development-import-template.xlsx', res.base64);
      toast('Template downloaded');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  $('[data-action="import-csv"]').addEventListener('click', () => $('#file-csv').click());
  $('#file-csv').addEventListener('change', importDevFile);
}

function pagerNumbers(cur, pages) {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const set = [...new Set([1, 2, cur - 1, cur, cur + 1, pages - 1, pages])]
    .filter((p) => p >= 1 && p <= pages)
    .sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const p of set) {
    if (p - prev > 1) out.push('…');
    out.push(p);
    prev = p;
  }
  return out;
}

function renderDevRows() {
  const all = sortedDevs(filteredDevs());
  const total = all.length;
  const pages = Math.max(1, Math.ceil(total / state.pagination.pageSize));
  state.pagination.page = Math.min(Math.max(1, state.pagination.page), pages);

  const start = (state.pagination.page - 1) * state.pagination.pageSize;
  const rows = all.slice(start, start + state.pagination.pageSize);
  const from = total === 0 ? 0 : start + 1;
  const to = start + rows.length;

  $('#page-info').textContent = `Showing ${from}–${to} of ${total} item${total === 1 ? '' : 's'}`;
  const btnClear = $('#btn-clear-filters');
  if (btnClear) btnClear.hidden = !Object.values(state.filters).some(Boolean);
  $('#pg-nums').innerHTML = pages <= 1 ? '' : pagerNumbers(state.pagination.page, pages).map((p) => (
    p === '…'
      ? '<span class="pg-ellipsis">…</span>'
      : `<button class="pg-num ${p === state.pagination.page ? 'active' : ''}" data-goto="${p}" type="button">${p}</button>`
  )).join('');
  $('[data-page="prev"]').disabled = state.pagination.page <= 1;
  $('[data-page="next"]').disabled = state.pagination.page >= pages;

  $('#dev-tbody').innerHTML = rows.length ? rows.map((d) => `
    <tr>
      <td class="cell-feature"><span class="feat-text" data-full="${esc(d.feature)}">${esc(d.feature)}</span></td>
      <td class="cell-app">${esc(d.application || '—')}</td>
      <td class="cell-type">${esc(d.type || '—')}</td>
      <td class="cell-date">${fmtDate(d.targetDate)}</td>
      <td class="cell-date">${fmtDate(d.deployDate)}</td>
      <td class="cell-date">${fmtDate(String(d.createdAt || '').slice(0, 10))}</td>
      <td>${statusBadge(d.status)}</td>
      <td class="cell-note" data-full="${esc(d.note || '')}">${esc(d.note || '')}</td>
      <td class="cell-actions">
        <button class="icon-btn" data-view="${d.id}" title="View detail" type="button">${ICONS.eye}</button>
        <button class="icon-btn danger" data-delete="${d.id}" title="Delete" type="button">${ICONS.trash}</button>
      </td>
    </tr>`).join('') : `
    <tr class="empty-row"><td colspan="9">No items match your filters.</td></tr>`;

  $$('#dev-tbody [data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dev = state.devs.find((d) => String(d.id) === btn.dataset.view);
      if (dev) openDevDetail(dev);
    });
  });
  $$('#dev-tbody [data-delete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete Development',
        message: 'Delete this development item? This cannot be undone.',
      });
      if (!ok) return;
      busyBtn(btn, true);
      try {
        await api(`/developments/${btn.dataset.delete}`, { method: 'DELETE' });
        await loadAll();
        refreshNav();
        renderDevRows();
        toast('Development item deleted');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        busyBtn(btn, false);
      }
    });
  });
}

// ---- Development detail popup ----

function openDevDetail(dev) {
  const rows = [
    ['Feature', esc(dev.feature), 'pre'],
    ['Application', esc(dev.application || '—')],
    ['Type', esc(dev.type || '—')],
    ['Release Target', esc(fmtDate(dev.targetDate))],
    ['Deploy Date', esc(fmtDate(dev.deployDate))],
    ['Created', esc(fmtDate(String(dev.createdAt || '').slice(0, 10)))],
    ['Status', statusBadge(dev.status)],
    ['Note', dev.note ? esc(dev.note) : '<span style="color:var(--faint)">—</span>', 'pre'],
  ];

  openModal(
    'Development Detail',
    `<div class="detail-grid">
      ${rows.map(([k, v, cls]) => `<div class="detail-row"><span class="detail-k">${k}</span><span class="detail-v ${cls || ''}">${v}</span></div>`).join('')}
    </div>`,
    `<button class="btn" data-detail-cancel type="button">Cancel</button>
     <button class="btn primary" data-detail-edit type="button">${ICONS.pencil} Edit</button>`,
    (modal) => {
      $('[data-detail-cancel]', modal).addEventListener('click', closeModal);
      $('[data-detail-edit]', modal).addEventListener('click', () => openDevModal(dev));
    }
  );
}

// ---------------------------------------------------------------------------
// View: Applications (master data)
// ---------------------------------------------------------------------------

function renderApplications() {
  const apps = [...state.applications].sort((a, b) => a.name.localeCompare(b.name));
  const usage = countBy(state.devs, 'application');
  const { page, pageSize } = state.appPagination;

  main.innerHTML = `
    ${pageHead('Master Data — Applications', 'Manage the application list used in Developments', `
      <button class="btn primary" data-action="add-app" type="button">${ICONS.plus} Add Application</button>
    `)}

    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>Name</th><th>Description</th><th>Used By</th><th>Created</th><th></th></tr>
          </thead>
          <tbody id="app-tbody"></tbody>
        </table>
      </div>
      <div class="table-foot">
        <span class="foot-count" id="app-page-info"></span>
        <div class="pager">
          <label class="ps-label" for="app-page-size">Rows</label>
          <select id="app-page-size">
            ${[10, 20, 50, 100].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n}</option>`).join('')}
          </select>
          <button class="pg-btn" data-app-page="prev" type="button" title="Previous page">‹</button>
          <span class="pg-nums" id="app-pg-nums"></span>
          <button class="pg-btn" data-app-page="next" type="button" title="Next page">›</button>
        </div>
      </div>
    </div>`;

  const renderAppRows = () => {
    const total = apps.length;
    const pages = Math.max(1, Math.ceil(total / state.appPagination.pageSize));
    state.appPagination.page = Math.min(Math.max(1, state.appPagination.page), pages);
    const cur = state.appPagination.page;
    const start = (cur - 1) * state.appPagination.pageSize;
    const rows = apps.slice(start, start + state.appPagination.pageSize);
    const from = total === 0 ? 0 : start + 1;
    const to = start + rows.length;

    $('#app-page-info').textContent = `Showing ${from}–${to} of ${total} item${total === 1 ? '' : 's'}`;
    $('#app-pg-nums').innerHTML = pages <= 1 ? '' : pagerNumbers(cur, pages).map((p) => (
      p === '…'
        ? '<span class="pg-ellipsis">…</span>'
        : `<button class="pg-num ${p === cur ? 'active' : ''}" data-goto="${p}" type="button">${p}</button>`
    )).join('');
    $('[data-app-page="prev"]').disabled = cur <= 1;
    $('[data-app-page="next"]').disabled = cur >= pages;

    $('#app-tbody').innerHTML = rows.length ? rows.map((a) => `
      <tr>
        <td class="cell-feature" style="max-width:none">${esc(a.name)}</td>
        <td class="cell-note" style="max-width:none;white-space:normal">${esc(a.description || '—')}</td>
        <td><span class="chip">${usage[a.name] || 0} item(s)</span></td>
        <td class="cell-date">${fmtDate(String(a.createdAt || '').slice(0, 10))}</td>
        <td class="cell-actions">
          <button class="icon-btn" data-edit-app="${a.id}" title="Edit" type="button">${ICONS.pencil}</button>
          <button class="icon-btn danger" data-delete-app="${a.id}" title="Delete" type="button">${ICONS.trash}</button>
        </td>
      </tr>`).join('') : `
      <tr class="empty-row"><td colspan="5">No applications yet.</td></tr>`;

    $$('[data-edit-app]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const app = state.applications.find((x) => String(x.id) === btn.dataset.editApp);
        if (app) openAppModal(app);
      });
    });
    $$('[data-delete-app]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const app = state.applications.find((a) => String(a.id) === btn.dataset.deleteApp);
        const used = app ? (usage[app.name] || 0) : 0;
        if (used > 0) {
          toast(`Cannot delete: used by ${used} development item(s)`, 'err');
          return;
        }
        const ok = await confirmDialog({
          title: 'Delete Application',
          message: `Delete application "${app ? app.name : ''}"? Existing developments will keep the name as text.`,
        });
        if (!ok) return;
        busyBtn(btn, true);
        try {
          await api(`/applications/${btn.dataset.deleteApp}`, { method: 'DELETE' });
          await loadAll();
          refreshNav();
          renderApplications();
          toast('Application deleted');
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          busyBtn(btn, false);
        }
      });
    });
  };

  renderAppRows();

  $('#app-page-size').addEventListener('change', (e) => {
    state.appPagination.pageSize = Number(e.target.value);
    state.appPagination.page = 1;
    renderAppRows();
  });
  $('[data-app-page="prev"]').addEventListener('click', () => { state.appPagination.page -= 1; renderAppRows(); });
  $('[data-app-page="next"]').addEventListener('click', () => { state.appPagination.page += 1; renderAppRows(); });
  $('#app-pg-nums').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-goto]');
    if (!btn) return;
    state.appPagination.page = Number(btn.dataset.goto);
    renderAppRows();
  });

  $('[data-action="add-app"]').addEventListener('click', () => openAppModal());
}

function openAppModal(app) {
  const isEdit = !!app;
  const a = app || { name: '', description: '' };

  openModal(
    isEdit ? 'Edit Application' : 'Add Application',
    `
    <form id="app-form" novalidate>
      <div class="form-row">
        <label for="a-name">Name *</label>
        <input id="a-name" type="text" value="${esc(a.name)}" placeholder="e.g. Salt Website" />
        ${fieldErr('a-name', 'Name is required.')}
      </div>
      <div class="form-row">
        <label for="a-desc">Description</label>
        <textarea id="a-desc" rows="2" placeholder="Optional description…">${esc(a.description)}</textarea>
      </div>
    </form>`,
    `<button class="btn" data-close-modal type="button">Cancel</button>
     <button class="btn primary" type="submit" form="app-form">${isEdit ? 'Save Changes' : 'Add Application'}</button>`,
    (modal) => {
      $('[data-close-modal]', modal).addEventListener('click', closeModal);
      bindErrorClearing(modal);
      $('#app-form', modal).addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = submitBtnOf(e, modal);
        if (submitBtn && submitBtn.disabled) return; // save already in progress
        clearFieldErrors(modal);
        const name = $('#a-name', modal).value.trim();
        if (!name) {
          showFieldError(modal, 'a-name', 'Name is required.');
          return;
        }
        const payload = { name, description: $('#a-desc', modal).value.trim() };
        busyBtn(submitBtn, true, isEdit ? 'Saving…' : 'Adding…');
        try {
          if (isEdit) {
            await api(`/applications/${app.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Application updated');
          } else {
            await api('/applications', { method: 'POST', body: JSON.stringify(payload) });
            toast('Application added');
          }
          closeModal();
          await loadAll();
          refreshNav();
          render();
        } catch (err) {
          if (err.field) showFieldError(modal, err.field, err.message);
          else toast(err.message, 'err');
        } finally {
          busyBtn(submitBtn, false);
        }
      });
    }
  );
}

// ---------------------------------------------------------------------------
// View: Users (login accounts)
// ---------------------------------------------------------------------------

function renderUsers() {
  const users = [...state.users].sort((a, b) => String(a.username).localeCompare(String(b.username)));

  main.innerHTML = `
    ${pageHead('Users', 'Manage who can sign in to Plancope', `
      <button class="btn primary" data-action="add-user" type="button">${ICONS.plus} Add User</button>
    `)}

    <div class="card table-card">
      <div class="table-scroll">
        <table>
          <thead>
            <tr><th>Name</th><th>Username</th><th>Created</th><th></th></tr>
          </thead>
          <tbody>
            ${users.length ? users.map((u) => `
              <tr>
                <td class="cell-feature" style="max-width:none">${esc(u.name || u.username)}
                  ${u.username === state.currentUser ? '<span class="chip" style="margin-left:8px">you</span>' : ''}
                </td>
                <td>${esc(u.username)}</td>
                <td class="cell-date">${fmtDate(String(u.createdAt || '').slice(0, 10))}</td>
                <td class="cell-actions">
                  <button class="icon-btn" data-edit-user="${u.id}" title="Edit" type="button">${ICONS.pencil}</button>
                  <button class="icon-btn danger" data-delete-user="${u.id}" title="Delete" type="button">${ICONS.trash}</button>
                </td>
              </tr>`).join('') : `
              <tr class="empty-row"><td colspan="4">No users yet.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>`;

  $('[data-action="add-user"]').addEventListener('click', () => openUserModal());
  $$('[data-edit-user]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const u = state.users.find((x) => String(x.id) === btn.dataset.editUser);
      if (u) openUserModal(u);
    });
  });
  $$('[data-delete-user]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const u = state.users.find((x) => String(x.id) === btn.dataset.deleteUser);
      if (!u) return;
      if (u.username === state.currentUser) {
        toast('You cannot delete your own account', 'err');
        return;
      }
      const ok = await confirmDialog({
        title: 'Delete User',
        message: `Delete user "${u.username}"? They will no longer be able to sign in.`,
      });
      if (!ok) return;
      busyBtn(btn, true);
      try {
        await api(`/users/${u.id}`, { method: 'DELETE' });
        await loadAll();
        refreshNav();
        renderUsers();
        toast('User deleted');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        busyBtn(btn, false);
      }
    });
  });
}

function openUserModal(user) {
  const isEdit = !!user;
  const u = user || { name: '', username: '', password: '' };

  openModal(
    isEdit ? 'Edit User' : 'Add User',
    `
    <form id="user-form" novalidate>
      <div class="form-row">
        <label for="u-name">Name *</label>
        <input id="u-name" type="text" value="${esc(u.name)}" placeholder="e.g. Ayu Pramadita" />
        ${fieldErr('u-name', 'Name is required.')}
      </div>
      <div class="form-row">
        <label for="u-username">Username *</label>
        <input id="u-username" type="text" value="${esc(u.username)}" placeholder="e.g. ayu" autocomplete="off" />
        ${fieldErr('u-username', 'Username is required.')}
      </div>
      <div class="form-row">
        <label for="u-password">${isEdit ? 'New Password' : 'Password'} *</label>
        <div class="pw-wrap">
          <input id="u-password" type="password" placeholder="${isEdit ? 'Leave blank to keep the current password' : 'Min. 4 characters'}" autocomplete="new-password" />
          <button type="button" class="pw-eye" data-pw-eye="u-password" aria-label="Show password"></button>
        </div>
        ${fieldErr('u-password', isEdit ? 'Password must be at least 4 characters.' : 'Password is required (min. 4 characters).')}
      </div>
    </form>`,
    `<button class="btn" data-close-modal type="button">Cancel</button>
     <button class="btn primary" type="submit" form="user-form">${isEdit ? 'Save Changes' : 'Add User'}</button>`,
    (modal) => {
      $('[data-close-modal]', modal).addEventListener('click', closeModal);
      bindErrorClearing(modal);
      bindPwEye(modal);
      $('#user-form', modal).addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = submitBtnOf(e, modal);
        if (submitBtn && submitBtn.disabled) return; // save already in progress
        clearFieldErrors(modal);
        const name = $('#u-name', modal).value.trim();
        const username = $('#u-username', modal).value.trim();
        const password = $('#u-password', modal).value;

        let bad = false;
        if (!name) { showFieldError(modal, 'u-name', 'Name is required.'); bad = true; }
        if (!username) { showFieldError(modal, 'u-username', 'Username is required.'); bad = true; }
        else if (/\s/.test(username)) { showFieldError(modal, 'u-username', 'Username cannot contain spaces.'); bad = true; }
        if (password && password.length < 4) { showFieldError(modal, 'u-password', 'Password must be at least 4 characters.'); bad = true; }
        else if (!isEdit && !password) { showFieldError(modal, 'u-password', 'Password is required (min. 4 characters).'); bad = true; }
        if (bad) return;

        const payload = { name, username, ...(password ? { password } : {}) };
        busyBtn(submitBtn, true, isEdit ? 'Saving…' : 'Adding…');
        try {
          if (isEdit) {
            await api(`/users/${user.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('User updated');
          } else {
            await api('/users', { method: 'POST', body: JSON.stringify(payload) });
            toast('User added');
          }
          closeModal();
          await loadAll();
          refreshNav();
          render();
        } catch (err) {
          if (err.field) showFieldError(modal, err.field, err.message);
          else toast(err.message, 'err');
        } finally {
          busyBtn(submitBtn, false);
        }
      });
    }
  );
}

// ---------------------------------------------------------------------------
// View: Meetings (list)
// ---------------------------------------------------------------------------

function renderMeetings() {
  const { from, to } = state.meetingFilters;
  const sorted = [...state.meetings]
    .filter((mt) => {
      if (from && (!mt.date || mt.date < from)) return false;
      if (to && (!mt.date || mt.date > to)) return false;
      return true;
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  main.innerHTML = `
    ${pageHead('Meetings', 'Meeting notes, decisions and action items', `
      ${dateRangeFieldHTML('mf-range', from, to)}
      <button class="btn" id="btn-clear-meeting-filters" type="button" ${(from || to) ? '' : 'hidden'} title="Clear date range">${ICONS.x} Clear</button>
      <button class="btn primary" data-action="add-meeting" type="button">${ICONS.plus} Add Meeting</button>
    `)}

    <div class="meeting-list">
      ${sorted.length ? sorted.map((m) => {
        const d = m.date ? new Date(m.date + 'T00:00:00') : null;
        const month = d ? d.toLocaleDateString('en-GB', { month: 'short' }) : '—';
        const day = d ? d.getDate() : '–';
        const year = d ? d.getFullYear() : '';
        const actions = m.actionItems || [];
        const doneCount = actions.filter((a) => a.done).length;
        return `
          <article class="card meeting-card">
            <div class="meeting-head">
              <div class="date-chip">
                <span class="dc-month">${esc(month)}</span>
                <span class="dc-day">${day}</span>
                <span class="dc-year">${year}</span>
              </div>
              <div>
                <h4 class="m-title">${esc(m.title || 'Untitled meeting')}</h4>
                <div class="m-attendees">${m.attendees ? '👥 ' + esc(m.attendees) : ''}</div>
              </div>
              <div class="m-actions">
                <button class="icon-btn" data-view-meeting="${m.id}" title="View detail" type="button">${ICONS.eye}</button>
                <button class="icon-btn danger" data-delete-meeting="${m.id}" title="Delete" type="button">${ICONS.trash}</button>
              </div>
            </div>
            <div class="meeting-body">
              ${m.notes ? `<div class="meeting-notes">${noteHTML(m.notes)}</div>` : '<div class="meeting-notes empty">No notes recorded.</div>'}
              ${actions.length ? `
                <div class="action-title">Action Items (${doneCount}/${actions.length} done)</div>
                ${actions.map((a) => `
                  <div class="check-item">
                    <input type="checkbox" data-toggle-meeting="${m.id}" data-aid="${a.id}" ${a.done ? 'checked' : ''} />
                    <div class="check-body" style="${a.done ? 'text-decoration:line-through;color:var(--faint)' : ''}">${esc(a.text)}</div>
                  </div>`).join('')}
              ` : ''}
            </div>
          </article>`;
      }).join('') : `
        <div class="card" style="text-align:center;padding:50px 20px;color:var(--faint)">
          ${state.meetings.length ? 'No meetings match this date range.' : 'No meetings yet. Click <b>Add Meeting</b> to record your first one.'}
        </div>`}
    </div>`;

  initDatePickers(main);
  const syncMeetingFilters = () => {
    const range = dpRangeVal('mf-range');
    state.meetingFilters.from = range.from;
    state.meetingFilters.to = range.to;
    renderMeetings();
  };
  $('.dp[data-dpid="mf-range"] .dp-display').addEventListener('input', syncMeetingFilters);
  $('#btn-clear-meeting-filters').addEventListener('click', () => {
    state.meetingFilters = { from: '', to: '' };
    renderMeetings();
  });

  $('[data-action="add-meeting"]').addEventListener('click', () => { location.hash = '#/meetings/new'; });
  $$('[data-view-meeting]').forEach((btn) => {
    btn.addEventListener('click', () => { location.hash = `#/meetings/detail/${btn.dataset.viewMeeting}`; });
  });
  $$('[data-delete-meeting]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete Meeting',
        message: 'Delete this meeting and its action items? This cannot be undone.',
      });
      if (!ok) return;
      busyBtn(btn, true);
      try {
        await api(`/meetings/${btn.dataset.deleteMeeting}`, { method: 'DELETE' });
        await loadAll();
        refreshNav();
        renderMeetings();
        toast('Meeting deleted');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        busyBtn(btn, false);
      }
    });
  });
  $$('[data-toggle-meeting]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const meeting = state.meetings.find((m) => String(m.id) === cb.dataset.toggleMeeting);
      if (!meeting) return;
      const item = (meeting.actionItems || []).find((a) => String(a.id) === cb.dataset.aid);
      if (!item) return;
      item.done = cb.checked;
      cb.disabled = true;
      cb.classList.add('is-busy');
      try {
        await api(`/meetings/${meeting.id}`, { method: 'PUT', body: JSON.stringify({ actionItems: meeting.actionItems }) });
        renderMeetings();
        toast(cb.checked ? 'Action item completed' : 'Action item reopened');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        cb.disabled = false;
        cb.classList.remove('is-busy');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Meeting detail — full page
// ---------------------------------------------------------------------------

function renderMeetingDetail(id) {
  const meeting = state.meetings.find((x) => String(x.id) === String(id));
  if (!meeting) {
    main.innerHTML = `
      ${pageHead('Meeting Detail', '', `<button class="btn" data-back type="button">← Back to Meetings</button>`)}
      <div class="card form-page"><div class="mini-empty">Meeting not found. It may have been deleted.</div></div>`;
    $('[data-back]').addEventListener('click', () => { location.hash = '#/meetings'; });
    return;
  }

  const actions = meeting.actionItems || [];
  const doneCount = actions.filter((a) => a.done).length;
  const d = meeting.date ? new Date(meeting.date + 'T00:00:00') : null;
  const month = d ? d.toLocaleDateString('en-GB', { month: 'short' }) : '—';
  const day = d ? d.getDate() : '–';
  const year = d ? d.getFullYear() : '';

  main.innerHTML = `
    ${pageHead('Meeting Detail', '', `
      <button class="btn" data-back type="button">← Back to Meetings</button>
      <button class="btn primary" data-edit-meeting type="button">${ICONS.pencil} Edit</button>
    `)}

    <div class="card form-page meeting-detail-page">
      <div class="meeting-head">
        <div class="date-chip">
          <span class="dc-month">${esc(month)}</span>
          <span class="dc-day">${day}</span>
          <span class="dc-year">${year}</span>
        </div>
        <div>
          <h4 class="m-title">${esc(meeting.title || 'Untitled meeting')}</h4>
          <div class="m-attendees">${meeting.attendees ? '👥 ' + esc(meeting.attendees) : ''}</div>
        </div>
      </div>
      <div class="meeting-body">
        <div class="action-title">Notes</div>
        ${meeting.notes ? `<div class="meeting-notes full">${noteHTML(meeting.notes)}</div>` : '<div class="meeting-notes empty">No notes recorded.</div>'}
        <div class="action-title" style="margin-top:14px">Action Items (${doneCount}/${actions.length} done)</div>
        ${actions.length ? actions.map((a) => `
          <div class="check-item">
            <input type="checkbox" data-toggle-meeting="${meeting.id}" data-aid="${a.id}" ${a.done ? 'checked' : ''} />
            <div class="check-body" style="${a.done ? 'text-decoration:line-through;color:var(--faint)' : ''}">${esc(a.text)}</div>
          </div>`).join('') : '<p class="meeting-notes empty">No action items.</p>'}
      </div>
    </div>`;

  $('[data-back]').addEventListener('click', () => { location.hash = '#/meetings'; });
  $('[data-edit-meeting]').addEventListener('click', () => { location.hash = `#/meetings/edit/${meeting.id}`; });
  $$('[data-toggle-meeting]').forEach((cb) => {
    cb.addEventListener('change', async () => {
      const item = actions.find((a) => String(a.id) === cb.dataset.aid);
      if (!item) return;
      item.done = cb.checked;
      cb.disabled = true;
      cb.classList.add('is-busy');
      try {
        await api(`/meetings/${meeting.id}`, { method: 'PUT', body: JSON.stringify({ actionItems: actions }) });
        renderMeetingDetail(meeting.id);
        toast(cb.checked ? 'Action item completed' : 'Action item reopened');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        cb.disabled = false;
        cb.classList.remove('is-busy');
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Meeting create/edit — full page form
// ---------------------------------------------------------------------------

function meetingFormFieldsHTML(m) {
  const actions = (m && m.actionItems) || [];
  return `
    <form id="meeting-form" novalidate>
      <div class="form-grid">
        <div class="form-row">
          <label>Date *</label>
          ${dateFieldHTML('m-date', m ? m.date : todayStr())}
          ${fieldErr('m-date', 'Date is required.')}
        </div>
        <div class="form-row">
          <label for="m-title">Title *</label>
          <input id="m-title" type="text" value="${esc(m ? m.title : '')}" placeholder="e.g. Weekly Sync" />
          ${fieldErr('m-title', 'Title is required.')}
        </div>
        <div class="form-row full">
          <label for="m-attendees">Attendees</label>
          <input id="m-attendees" type="text" value="${esc(m ? m.attendees : '')}" placeholder="e.g. Product, Engineering, QA" />
        </div>
        <div class="form-row full">
          <label>Notes</label>
          ${noteToolbarHTML('m-notes-toolbar')}
          <div id="m-notes" class="note-editor meeting-editor" contenteditable="true"></div>
        </div>
        <div class="form-row full">
          <label>Action Items</label>
          <div id="ai-rows">
            ${actions.map((a) => `
              <div class="ai-row">
                <input type="text" value="${esc(a.text)}" data-aid="${a.id}" placeholder="Action item…" />
                <button class="icon-btn danger" type="button" data-remove-row title="Remove">${ICONS.x}</button>
              </div>`).join('')}
          </div>
          <button class="btn small" type="button" id="add-ai">${ICONS.plus} Add action item</button>
        </div>
      </div>
    </form>`;
}

function bindMeetingForm(onDone) {
  const form = $('#meeting-form');

  const bindRemove = () => {
    $$('#ai-rows [data-remove-row]').forEach((btn) => {
      btn.onclick = () => btn.closest('.ai-row').remove();
    });
  };
  bindRemove();
  bindErrorClearing(form);

  // Rich text editor for notes (same as Notes page)
  const notesEditor = $('#m-notes');
  notesEditor.innerHTML = noteHTML(currentEditingMeeting ? currentEditingMeeting.notes : '');
  try { document.execCommand('defaultParagraphSeparator', false, 'br'); } catch { /* ignore */ }
  bindNoteToolbar('#m-notes-toolbar', '#m-notes');
  bindEditorPaste(notesEditor);

  $('#add-ai').addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'ai-row';
    row.innerHTML = `
      <input type="text" placeholder="Action item…" />
      <button class="icon-btn danger" type="button" data-remove-row title="Remove">${ICONS.x}</button>`;
    $('#ai-rows').appendChild(row);
    row.querySelector('input').focus();
    bindRemove();
  });

  // Enter inside an action item input adds a new row instead of submitting the form
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.ai-row input')) {
      e.preventDefault();
      $('#add-ai').click();
    }
  });

  $('#meeting-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = submitBtnOf(e, form);
    if (submitBtn && submitBtn.disabled) return; // save already in progress
    clearFieldErrors(form);
    const title = $('#m-title').value.trim();
    const date = dpVal('m-date');
    if (!date) {
      showFieldError(form, 'm-date', 'Date is required.');
      return;
    }
    if (!title) {
      showFieldError(form, 'm-title', 'Title is required.');
      return;
    }

    // Collect action items; preserve "done" state for existing ones
    const inputs = $$('#ai-rows input');
    const existing = currentEditingMeeting ? (currentEditingMeeting.actionItems || []) : [];
    const actionItems = inputs
      .map((inp) => inp.value.trim())
      .filter(Boolean)
      .map((text, i) => {
        const aid = Number(inputs[i].dataset.aid);
        const prev = existing.find((a) => a.id === aid);
        return { id: i + 1, text, done: prev ? prev.done : false };
      });

    const payload = {
      date,
      title,
      attendees: $('#m-attendees').value.trim(),
      notes: sanitizeHTML(notesEditor.innerHTML.trim()),
      actionItems,
    };

    busyBtn(submitBtn, true, currentEditingMeeting ? 'Saving…' : 'Adding…');
    try {
      if (currentEditingMeeting) {
        await api(`/meetings/${currentEditingMeeting.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Meeting updated');
      } else {
        await api('/meetings', { method: 'POST', body: JSON.stringify(payload) });
        toast('Meeting added');
      }
      await loadAll();
      refreshNav();
      location.hash = '#/meetings';
      onDone && onDone();
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      busyBtn(submitBtn, false);
    }
  });
}

let currentEditingMeeting = null;

function renderMeetingForm(meetingId) {
  currentEditingMeeting = meetingId ? state.meetings.find((m) => m.id === meetingId) : null;
  if (meetingId && !currentEditingMeeting) {
    main.innerHTML = `
      ${pageHead('Edit Meeting', '', `<button class="btn" onclick="location.hash='#/meetings'" type="button">← Back to Meetings</button>`)}
      <div class="card form-page"><div class="mini-empty">Meeting not found. It may have been deleted.</div></div>`;
    return;
  }
  const isEdit = !!currentEditingMeeting;

  main.innerHTML = `
    ${pageHead(isEdit ? 'Edit Meeting' : 'Add Meeting', isEdit ? 'Update the meeting details and action items' : 'Record a new meeting with notes and action items', `
      <button class="btn" data-back type="button">← Back to Meetings</button>
    `)}

    <div class="card form-page">
      ${meetingFormFieldsHTML(currentEditingMeeting)}
      <div class="form-foot">
        <button class="btn" data-cancel type="button">Cancel</button>
        <button class="btn primary" type="submit" form="meeting-form">${isEdit ? 'Save Changes' : 'Add Meeting'}</button>
      </div>
    </div>`;

  initDatePickers(main);
  $('[data-back]').addEventListener('click', () => { location.hash = '#/meetings'; });
  $('[data-cancel]').addEventListener('click', () => { location.hash = '#/meetings'; });
  bindMeetingForm();
}

// ---------------------------------------------------------------------------
// View: Notes
// ---------------------------------------------------------------------------

function renderNotes() {
  const sorted = [...state.notes].sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));

  main.innerHTML = `
    ${pageHead('Notes', 'Quick sticky notes — anything you want to remember', `
      <button class="btn primary" data-action="add-note" type="button">${ICONS.plus} Add Note</button>
    `)}

    <div class="notes-grid">
      ${sorted.length ? sorted.map((n) => `
        <div class="note ${esc(n.color || 'yellow')}">
          <div class="note-text" data-note-id="${n.id}" title="Click to view detail">${sanitizeHTML(n.text)}</div>
          <div class="note-foot">
            <span class="note-date">${fmtDateTime(n.updatedAt || n.createdAt)}</span>
            <span>
              <button class="icon-btn danger" data-delete-note="${n.id}" title="Delete" type="button">${ICONS.trash}</button>
            </span>
          </div>
        </div>`).join('') : `
        <div class="card" style="text-align:center;padding:50px 20px;color:var(--faint)">
          No notes yet. Click <b>Add Note</b> to pin your first one.
        </div>`}
    </div>`;

  $('[data-action="add-note"]').addEventListener('click', () => { location.hash = '#/notes/new'; });
  $$('.note-text').forEach((el) => {
    el.addEventListener('click', () => {
      // ignore clicks that are part of a text selection
      if (String(window.getSelection())) return;
      location.hash = `#/notes/detail/${el.dataset.noteId}`;
    });
  });
  $$('[data-delete-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'Delete Note',
        message: 'Delete this note? This cannot be undone.',
      });
      if (!ok) return;
      busyBtn(btn, true);
      try {
        await api(`/notes/${btn.dataset.deleteNote}`, { method: 'DELETE' });
        await loadAll();
        refreshNav();
        renderNotes();
        toast('Note deleted');
      } catch (err) {
        toast(err.message, 'err');
      } finally {
        busyBtn(btn, false);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Note detail — full page
// ---------------------------------------------------------------------------

function renderNoteDetail(id) {
  const note = state.notes.find((x) => String(x.id) === String(id));
  if (!note) {
    main.innerHTML = `
      ${pageHead('Note Detail', '', `<button class="btn" data-back type="button">← Back to Notes</button>`)}
      <div class="card form-page"><div class="mini-empty">Note not found. It may have been deleted.</div></div>`;
    $('[data-back]').addEventListener('click', () => { location.hash = '#/notes'; });
    return;
  }

  main.innerHTML = `
    ${pageHead('Note Detail', '', `
      <button class="btn" data-back type="button">← Back to Notes</button>
      <button class="btn primary" data-edit-note type="button">${ICONS.pencil} Edit</button>
    `)}

    <div class="card form-page">
      <div class="note-detail-meta">${esc(fmtDateTime(note.updatedAt || note.createdAt))}</div>
      <div class="note in-page ${esc(note.color || 'yellow')}">${sanitizeHTML(note.text)}</div>
    </div>`;

  $('[data-back]').addEventListener('click', () => { location.hash = '#/notes'; });
  $('[data-edit-note]').addEventListener('click', () => { location.hash = `#/notes/edit/${note.id}`; });
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

let onModalClosed = null; // used by confirmDialog to resolve on any close

function closeModal() {
  closeDP();
  modalRoot.innerHTML = '';
  document.removeEventListener('keydown', escListener);
  if (onModalClosed) {
    const cb = onModalClosed;
    onModalClosed = null;
    cb();
  }
}

function escListener(e) {
  if (e.key === 'Escape') {
    if (activeDP) closeDP();
    else closeModal();
  }
}

function openModal(title, bodyHTML, footHTML, onMount, modalClass = '') {
  closeDP();
  modalRoot.innerHTML = `
    <div class="overlay">
      <div class="modal ${modalClass}">
        <div class="modal-head">
          <h3>${esc(title)}</h3>
          <button class="icon-btn" data-close type="button">${ICONS.x}</button>
        </div>
        <div class="modal-body">${bodyHTML}</div>
        <div class="modal-foot">${footHTML}</div>
      </div>
    </div>`;

  const overlay = $('.overlay', modalRoot);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeModal(); });
  $('[data-close]', modalRoot).addEventListener('click', closeModal);
  document.addEventListener('keydown', escListener);
  if (onMount) onMount($('.modal', modalRoot));
}

/**
 * Confirmation modal (replaces native confirm()).
 * Resolves true when confirmed, false when cancelled/dismissed.
 */
function confirmDialog({ title = 'Please confirm', message = '', confirmText = 'Delete', danger = true } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      onModalClosed = null;
      resolve(val);
    };
    onModalClosed = () => done(false);

    openModal(
      title,
      `<p class="confirm-msg">${esc(message)}</p>`,
      `<button class="btn" data-cf-cancel type="button">Cancel</button>
       <button class="btn ${danger ? 'danger-solid' : 'primary'}" data-cf-ok type="button">${esc(confirmText)}</button>`,
      (modal) => {
        $('[data-cf-cancel]', modal).addEventListener('click', () => closeModal());
        $('[data-cf-ok]', modal).addEventListener('click', () => { done(true); closeModal(); });
      },
      'modal-narrow'
    );
  });
}

// ---- Show / hide password ----

function bindPwEye(root) {
  $$('[data-pw-eye]', root).forEach((btn) => {
    const input = $(`#${btn.dataset.pwEye}`, root);
    if (!input) return;
    btn.innerHTML = ICONS.eye;
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? ICONS.eyeOff : ICONS.eye;
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus();
    });
  });
}

// ---- Development modal ----

function openDevModal(dev) {
  const isEdit = !!dev;
  const d = dev || { feature: '', application: '', type: 'New', status: 'Backlog', targetDate: '', deployDate: '', note: '' };
  const apps = appOptions(d.application);

  openModal(
    isEdit ? 'Edit Development' : 'Add Development',
    `
    <form id="dev-form" novalidate>
      <div class="form-grid">
        <div class="form-row full">
          <label for="d-feature">Feature *</label>
          <textarea id="d-feature" rows="2" placeholder="e.g. Add new Vibe Section">${esc(d.feature)}</textarea>
          ${fieldErr('d-feature', 'Feature is required.')}
        </div>
        <div class="form-row">
          <label for="d-app">Application *</label>
          <select id="d-app">
            <option value="">— Select —</option>
            ${apps.map((a) => `<option value="${esc(a)}" ${a === d.application ? 'selected' : ''}>${esc(a)}</option>`).join('')}
          </select>
          ${fieldErr('d-app', 'Application is required — manage the list in Master Data.')}
        </div>
        <div class="form-row">
          <label for="d-type">Type</label>
          <select id="d-type">${TYPES.map((t) => `<option value="${t}" ${t === d.type ? 'selected' : ''}>${t}</option>`).join('')}</select>
        </div>
        <div class="form-row">
          <label>Release Date Target</label>
          ${dateFieldHTML('d-target', d.targetDate)}
        </div>
        <div class="form-row">
          <label>Deploy Date</label>
          ${dateFieldHTML('d-deploy', d.deployDate)}
        </div>
        <div class="form-row full">
          <label for="d-status">Status</label>
          <select id="d-status">${STATUSES.map((s) => `<option value="${s}" ${s === d.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
        <div class="form-row full">
          <label for="d-note">Note</label>
          <textarea id="d-note" rows="2" placeholder="Optional notes…">${esc(d.note)}</textarea>
        </div>
      </div>
    </form>`,
    `<button class="btn" data-close-modal type="button">Cancel</button>
     <button class="btn primary" type="submit" form="dev-form">${isEdit ? 'Save Changes' : 'Add Development'}</button>`,
    (modal) => {
      $('[data-close-modal]', modal).addEventListener('click', closeModal);
      bindErrorClearing(modal);
      initDatePickers(modal);
      $('#dev-form', modal).addEventListener('submit', async (e) => {
        e.preventDefault();
        const submitBtn = submitBtnOf(e, modal);
        if (submitBtn && submitBtn.disabled) return; // save already in progress
        clearFieldErrors(modal);
        const feature = $('#d-feature', modal).value.trim();
        const application = $('#d-app', modal).value;
        if (!feature) {
          showFieldError(modal, 'd-feature', 'Feature is required.');
          return;
        }
        if (!application) {
          showFieldError(modal, 'd-app', 'Application is required — manage the list in Master Data.');
          return;
        }
        const payload = {
          feature,
          application,
          type: $('#d-type', modal).value,
          status: $('#d-status', modal).value,
          targetDate: dpVal('d-target'),
          deployDate: dpVal('d-deploy'),
          note: $('#d-note', modal).value.trim(),
        };
        busyBtn(submitBtn, true, isEdit ? 'Saving…' : 'Adding…');
        try {
          if (isEdit) {
            await api(`/developments/${dev.id}`, { method: 'PUT', body: JSON.stringify(payload) });
            toast('Development updated');
          } else {
            await api('/developments', { method: 'POST', body: JSON.stringify(payload) });
            toast('Development added');
          }
          closeModal();
          await loadAll();
          refreshNav();
          render();
        } catch (err) {
          toast(err.message, 'err');
        } finally {
          busyBtn(submitBtn, false);
        }
      });
    }
  );
}

// ---- Note modal (rich text) ----

const ALLOWED_TAGS = ['B', 'STRONG', 'I', 'EM', 'U', 'OL', 'UL', 'LI', 'BR', 'P', 'DIV', 'SPAN', 'A'];

function sanitizeHTML(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = String(html == null ? '' : html);
  const walk = (node) => {
    Array.from(node.children).forEach((child) => {
      if (!ALLOWED_TAGS.includes(child.tagName)) {
        child.replaceWith(...child.childNodes);
      } else {
        Array.from(child.attributes).forEach((attr) => child.removeAttribute(attr.name));
        walk(child);
      }
    });
  };
  walk(tpl.content);
  // Non-breaking spaces (often produced by pasting from rich sources) prevent
  // soft wrapping; normalize them to regular spaces (pre-wrap keeps spacing).
  const tw = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = tw.nextNode())) {
    if (t.nodeValue.indexOf('\u00A0') !== -1) t.nodeValue = t.nodeValue.replace(/\u00A0/g, ' ');
  }
  return tpl.innerHTML;
}

// Render stored note content as safe HTML. Legacy plain-text notes (typed in
// the old textarea) are escaped and keep their line breaks.
function noteHTML(text) {
  const raw = String(text == null ? '' : text);
  if (!/<(b|strong|i|em|u|ol|ul|li|br|p|div|span|a)\b/i.test(raw)) {
    return esc(raw).replace(/\u00A0/g, ' ').replace(/\n/g, '<br>');
  }
  return sanitizeHTML(raw);
}

function noteToolbarHTML(id) {
  return `
    <div class="editor-toolbar"${id ? ` id="${id}"` : ''}>
      <button type="button" data-cmd="bold" title="Bold (Ctrl+B)"><b>B</b></button>
      <button type="button" data-cmd="italic" title="Italic (Ctrl+I)"><i>I</i></button>
      <span class="tb-sep"></span>
      <button type="button" data-cmd="insertUnorderedList" title="Bullets">${ICONS.ul}</button>
      <button type="button" data-cmd="insertOrderedList" title="Numbering">${ICONS.ol}</button>
    </div>`;
}

function bindNoteToolbar(toolbarSel, editorSel) {
  $$(toolbarSel + ' button').forEach((btn) => {
    btn.addEventListener('mousedown', (e) => e.preventDefault()); // keep selection
    btn.addEventListener('click', () => {
      $(editorSel).focus();
      document.execCommand(btn.dataset.cmd, false, null);
    });
  });
}

// Clean paste: keep allowed formatting (bold/italic/lists), strip styles and
// non-breaking spaces so long lines wrap instead of scrolling sideways.
function bindEditorPaste(editor) {
  editor.addEventListener('paste', (e) => {
    e.preventDefault();
    const cd = e.clipboardData || window.clipboardData;
    const html = cd ? cd.getData('text/html') : '';
    const text = cd ? cd.getData('text/plain') : '';
    const clean = html ? sanitizeHTML(html) : esc(text).replace(/\n/g, '<br>');
    document.execCommand('insertHTML', false, clean || esc(text));
  });
}

function renderNoteForm(noteId) {
  const note = noteId ? state.notes.find((x) => String(x.id) === String(noteId)) : null;
  if (noteId && !note) {
    main.innerHTML = `
      ${pageHead('Edit Note', '', `<button class="btn" data-back type="button">← Back to Notes</button>`)}
      <div class="card form-page"><div class="mini-empty">Note not found. It may have been deleted.</div></div>`;
    $('[data-back]').addEventListener('click', () => { location.hash = '#/notes'; });
    return;
  }
  const isEdit = !!note;
  const n = note || { text: '', color: 'yellow' };

  main.innerHTML = `
    ${pageHead(isEdit ? 'Edit Note' : 'Add Note', '', `
      <button class="btn" data-back type="button">← Back to Notes</button>
    `)}

    <div class="card form-page">
      <form id="note-form" novalidate>
        <div class="form-row">
          <label>Note *</label>
          ${noteToolbarHTML('note-toolbar')}
          <div id="n-text" class="note-editor" contenteditable="true"></div>
          ${fieldErr('n-text', 'Note text is required.')}
        </div>
        <div class="form-row">
          <label>Color</label>
          <div class="color-row">
            ${NOTE_COLORS.map((c) => `
              <label class="color-swatch ${c} ${c === n.color ? 'selected' : ''}" data-color="${c}" title="${c}">
                <input type="radio" name="note-color" value="${c}" ${c === n.color ? 'checked' : ''} hidden />
              </label>`).join('')}
          </div>
        </div>
      </form>
      <div class="form-foot">
        <button class="btn" data-cancel type="button">Cancel</button>
        <button class="btn primary" type="submit" form="note-form">${isEdit ? 'Save Changes' : 'Add Note'}</button>
      </div>
    </div>`;

  $('[data-back]').addEventListener('click', () => { location.hash = '#/notes'; });
  $('[data-cancel]').addEventListener('click', () => { location.hash = '#/notes'; });

  const form = $('#note-form');
  bindErrorClearing(form);

  const editor = $('#n-text');
  editor.innerHTML = noteHTML(n.text);
  try { document.execCommand('defaultParagraphSeparator', false, 'br'); } catch { /* ignore */ }

  bindNoteToolbar('#note-toolbar', '#n-text');
  bindEditorPaste(editor);

  $$('.color-swatch', form).forEach((sw) => {
    sw.addEventListener('click', () => {
      $$('.color-swatch', form).forEach((s) => s.classList.remove('selected'));
      sw.classList.add('selected');
      sw.querySelector('input').checked = true;
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = submitBtnOf(e, form);
    if (submitBtn && submitBtn.disabled) return; // save already in progress
    clearFieldErrors(form);
    if (!editor.innerText.trim()) {
      showFieldError(form, 'n-text', 'Note text is required.');
      return;
    }
    const text = editor.innerHTML.trim();
    const color = ($('input[name="note-color"]:checked', form) || {}).value || 'yellow';
    const now = new Date().toISOString();
    const payload = { text: sanitizeHTML(text), color, updatedAt: now, ...(isEdit ? {} : { createdAt: now }) };

    busyBtn(submitBtn, true, isEdit ? 'Saving…' : 'Adding…');
    try {
      if (isEdit) {
        await api(`/notes/${note.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        toast('Note updated');
      } else {
        await api('/notes', { method: 'POST', body: JSON.stringify(payload) });
        toast('Note added');
      }
      await loadAll();
      refreshNav();
      location.hash = '#/notes';
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      busyBtn(submitBtn, false);
    }
  });
}

// ---------------------------------------------------------------------------
// Custom date picker
// ---------------------------------------------------------------------------

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

let activeDP = null;

function dateFieldHTML(id, value) {
  return `
    <div class="dp" data-dp data-dpid="${id}">
      <input type="text" readonly class="dp-display" placeholder="Select date" value="${value ? fmtDate(value) : ''}" />
      <input type="hidden" class="dp-value" value="${value || ''}" />
      <svg class="dp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
    </div>`;
}

function dpVal(id) {
  const el = $(`.dp[data-dpid="${id}"] .dp-value`);
  return el ? el.value : '';
}

// --- Date range picker (single field, pick start then end in the calendar) ---

function dateRangeFieldHTML(id, from, to) {
  return `
    <div class="dp dp-range" data-dp data-dpid="${id}" data-from="${from || ''}" data-to="${to || ''}">
      <input type="text" readonly class="dp-display" placeholder="Select date range" value="${fmtRange(from, to)}" />
      <svg class="dp-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
    </div>`;
}

function dpRangeVal(id) {
  const el = $(`.dp[data-dpid="${id}"]`);
  return { from: (el && el.dataset.from) || '', to: (el && el.dataset.to) || '' };
}

function fmtRange(from, to) {
  if (!from && !to) return '';
  if (from && !to) return `${fmtDate(from)} – …`;
  if (!from && to) return `… – ${fmtDate(to)}`;
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  if (y1 === y2) {
    return `${d1} ${MONTH_NAMES[m1 - 1].slice(0, 3)} – ${d2} ${MONTH_NAMES[m2 - 1].slice(0, 3)} ${y2}`;
  }
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

function rangePopHTML(view, from, to) {
  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7; // Monday-first grid
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const today = todayStr();

  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<span class="dp-day blank"></span>');
  for (let d = 1; d <= days; d++) {
    const ds = `${view.y}-${String(view.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    let cls = 'dp-day';
    if (from && to) {
      if (ds === from) cls += ' selected edge-start';
      else if (ds === to) cls += ' selected edge-end';
      else if (ds > from && ds < to) cls += ' in-range';
    } else if (from && ds === from) {
      cls += ' selected edge-start';
    }
    if (ds === today) cls += ' today';
    cells.push(`<button type="button" class="${cls}" data-date="${ds}">${d}</button>`);
  }

  return `
    <div class="dp-head">
      <button type="button" class="dp-nav" data-nav="prev">‹</button>
      <span class="dp-title">${MONTH_NAMES[view.m]} ${view.y}</span>
      <button type="button" class="dp-nav" data-nav="next">›</button>
    </div>
    <div class="dp-hint"></div>
    <div class="dp-grid">
      ${WEEKDAYS.map((w) => `<span class="dp-wd">${w}</span>`).join('')}
      ${cells.join('')}
    </div>
    <div class="dp-foot">
      <button type="button" class="dp-today">Today</button>
      <button type="button" class="dp-clear">Clear</button>
    </div>`;
}

function initDatePickers(root) {
  $$('.dp', root).forEach((dp) => {
    $('.dp-display', dp).addEventListener('click', () => openDP(dp));
    $('.dp-display', dp).addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDP(dp); }
    });
  });
}

function openRangeDP(dpEl) {
  closeDP();
  const display = $('.dp-display', dpEl);
  let from = dpEl.dataset.from || '';
  let to = dpEl.dataset.to || '';
  let hoverEnd = '';
  const now = new Date();
  const anchor = from || to;
  const parts = anchor ? anchor.split('-').map(Number) : null;
  const view = { y: parts ? parts[0] : now.getFullYear(), m: parts ? parts[1] - 1 : now.getMonth() };

  const pop = document.createElement('div');
  pop.className = 'dp-pop dp-pop-range';
  document.body.appendChild(pop);

  const applyRange = (close) => {
    dpEl.dataset.from = from;
    dpEl.dataset.to = to;
    display.value = fmtRange(from, to);
    display.dispatchEvent(new Event('input', { bubbles: true }));
    if (close) closeDP();
  };

  // Highlight the hovered day as a live preview of the range end
  const paintPreview = () => {
    $$('.dp-day[data-date]', pop).forEach((c) => {
      c.classList.remove('in-range', 'edge-end', 'preview-sel');
      if (!from || to || !hoverEnd) return;
      const ds = c.dataset.date;
      const lo = from <= hoverEnd ? from : hoverEnd;
      const hi = from <= hoverEnd ? hoverEnd : from;
      if (ds === lo) c.classList.add('preview-sel');
      else if (ds === hi && hi !== lo) c.classList.add('preview-sel', 'edge-end');
      else if (ds > lo && ds < hi) c.classList.add('in-range');
    });
  };

  const draw = () => {
    pop.innerHTML = rangePopHTML(view, from, to);
    $('.dp-hint', pop).textContent = !from ? 'Select start date' : !to ? 'Select end date' : 'Select a new start date';
    $('[data-nav="prev"]', pop).addEventListener('click', () => { view.m--; if (view.m < 0) { view.m = 11; view.y--; } draw(); });
    $('[data-nav="next"]', pop).addEventListener('click', () => { view.m++; if (view.m > 11) { view.m = 0; view.y++; } draw(); });
    $('.dp-today', pop).addEventListener('click', () => { from = todayStr(); to = todayStr(); applyRange(true); });
    $('.dp-clear', pop).addEventListener('click', () => { from = ''; to = ''; applyRange(true); });
    $$('.dp-day[data-date]', pop).forEach((cell) => {
      cell.addEventListener('click', () => {
        const ds = cell.dataset.date;
        if (!from || (from && to)) { from = ds; to = ''; }        // pick start
        else if (ds < from) { from = ds; to = ''; }               // earlier date becomes the new start
        else { to = ds; applyRange(true); return; }               // pick end (same day = single-day range)
        hoverEnd = '';
        draw();
      });
      cell.addEventListener('mouseenter', () => {
        if (!from || to) return;
        if (hoverEnd !== cell.dataset.date) { hoverEnd = cell.dataset.date; paintPreview(); }
      });
    });
    paintPreview();
  };
  draw();

  // Position below the field (or above if not enough space), clamped to viewport
  const r = display.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  let top = r.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
  let left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const onDoc = (e) => {
    if (!pop.contains(e.target) && !dpEl.contains(e.target)) closeDP();
  };
  const onEsc = (e) => { if (e.key === 'Escape') closeDP(); };
  document.addEventListener('mousedown', onDoc);
  document.addEventListener('keydown', onEsc);

  activeDP = {
    pop,
    cleanup: () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    },
  };
}

function dpPopHTML(view, value) {
  const first = new Date(view.y, view.m, 1);
  const offset = (first.getDay() + 6) % 7; // Monday-first grid
  const days = new Date(view.y, view.m + 1, 0).getDate();
  const today = todayStr();

  const cells = [];
  for (let i = 0; i < offset; i++) cells.push('<span class="dp-day blank"></span>');
  for (let d = 1; d <= days; d++) {
    const ds = `${view.y}-${String(view.m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const cls = 'dp-day' + (ds === value ? ' selected' : '') + (ds === today ? ' today' : '');
    cells.push(`<button type="button" class="${cls}" data-date="${ds}">${d}</button>`);
  }

  return `
    <div class="dp-head">
      <button type="button" class="dp-nav" data-nav="prev">‹</button>
      <span class="dp-title">${MONTH_NAMES[view.m]} ${view.y}</span>
      <button type="button" class="dp-nav" data-nav="next">›</button>
    </div>
    <div class="dp-grid">
      ${WEEKDAYS.map((w) => `<span class="dp-wd">${w}</span>`).join('')}
      ${cells.join('')}
    </div>
    <div class="dp-foot">
      <button type="button" class="dp-today">Today</button>
      <button type="button" class="dp-clear">Clear</button>
    </div>`;
}

function closeDP() {
  if (!activeDP) return;
  if (activeDP.cleanup) activeDP.cleanup();
  activeDP.pop.remove();
  activeDP = null;
}

function openDP(dpEl) {
  if (dpEl.classList.contains('dp-range')) { openRangeDP(dpEl); return; }
  closeDP();
  const hidden = $('.dp-value', dpEl);
  const display = $('.dp-display', dpEl);
  const value = hidden.value;
  const now = new Date();
  const parts = value ? value.split('-').map(Number) : null;
  const view = { y: parts ? parts[0] : now.getFullYear(), m: parts ? parts[1] - 1 : now.getMonth() };

  const pop = document.createElement('div');
  pop.className = 'dp-pop';
  document.body.appendChild(pop);

  const setValue = (v) => {
    hidden.value = v;
    display.value = v ? fmtDate(v) : '';
    display.dispatchEvent(new Event('input', { bubbles: true }));
    closeDP();
  };

  const draw = () => {
    pop.innerHTML = dpPopHTML(view, hidden.value);
    $('[data-nav="prev"]', pop).addEventListener('click', () => { view.m--; if (view.m < 0) { view.m = 11; view.y--; } draw(); });
    $('[data-nav="next"]', pop).addEventListener('click', () => { view.m++; if (view.m > 11) { view.m = 0; view.y++; } draw(); });
    $('.dp-today', pop).addEventListener('click', () => setValue(todayStr()));
    $('.dp-clear', pop).addEventListener('click', () => setValue(''));
    $$('.dp-day[data-date]', pop).forEach((cell) => {
      cell.addEventListener('click', () => setValue(cell.dataset.date));
    });
  };
  draw();

  // Position below the field (or above if not enough space), clamped to viewport
  const r = display.getBoundingClientRect();
  const width = pop.offsetWidth;
  const height = pop.offsetHeight;
  let top = r.bottom + 6;
  if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
  let left = Math.min(Math.max(8, r.left), window.innerWidth - width - 8);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;

  const onDoc = (e) => {
    if (!pop.contains(e.target) && !dpEl.contains(e.target)) closeDP();
  };
  const onEsc = (e) => { if (e.key === 'Escape') closeDP(); };
  document.addEventListener('mousedown', onDoc);
  document.addEventListener('keydown', onEsc);

  activeDP = {
    pop,
    cleanup: () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    },
  };
}

// ---------------------------------------------------------------------------
// Import / Export
// ---------------------------------------------------------------------------

// Minimal CSV parser supporting quoted fields and CRLF
function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

function normalizeStatus(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!s) return 'Backlog';
  if (s === 'inprogress' || s === 'progress') return 'In Progress';
  if (s === 'backlog' || s === 'backup') return 'Backlog';
  const exact = STATUSES.find((st) => st.toLowerCase().replace(/\s+/g, '') === s);
  return exact || 'Backlog';
}

function normalizeType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  const exact = TYPES.find((t) => t.toLowerCase() === s);
  return exact || 'New';
}

// File picker accepts both .csv (parsed in the browser) and .xlsx (parsed on the server)
async function importDevFile(event) {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  if (/\.(xlsx|xlsm)$/i.test(file.name)) return importXLSX(file);
  return importCSV(file);
}

async function importXLSX(file) {
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('Could not read the file'));
      fr.readAsDataURL(file);
    });
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    const data = await api('/developments/import-xlsx', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, data: base64 }),
    });
    await loadAll();
    refreshNav();
    state.pagination.page = 1;
    render();
    let msg = `${data.imported} item(s) imported`;
    if (data.createdApplications && data.createdApplications.length) {
      msg += ` — new application(s) added to Master Data: ${data.createdApplications.join(', ')}`;
    }
    toast(msg);
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function importCSV(file) {
  if (!file) return;

  try {
    const text = await file.text();
    const rows = parseCSV(text);
    if (rows.length < 2) {
      toast('CSV appears to be empty', 'err');
      return;
    }
    const headers = rows[0].map((h) => h.trim().toLowerCase());
    const findCol = (...names) => headers.findIndex((h) => names.includes(h));

    const iFeature = findCol('feature');
    if (iFeature === -1) {
      toast('CSV must have a "Feature" column', 'err');
      return;
    }
    const iApp = findCol('application');
    const iType = findCol('type');
    const iTarget = findCol('release date target', 'target', 'release target');
    const iDeploy = findCol('deploy date', 'deployed');
    const iCreated = findCol('created date', 'created');
    const iStatus = findCol('status');
    const iNote = findCol('note');

    const items = rows.slice(1).map((r) => {
      const item = {
        feature: (r[iFeature] || '').trim(),
        application: iApp > -1 ? (r[iApp] || '').trim() : '',
        type: normalizeType(iType > -1 ? r[iType] : ''),
        targetDate: iTarget > -1 ? (r[iTarget] || '').trim() : '',
        deployDate: iDeploy > -1 ? (r[iDeploy] || '').trim() : '',
        status: normalizeStatus(iStatus > -1 ? r[iStatus] : ''),
        note: iNote > -1 ? (r[iNote] || '').trim() : '',
      };
      if (iCreated > -1 && /^\d{4}-\d{2}-\d{2}/.test((r[iCreated] || '').trim())) {
        item.createdAt = new Date(r[iCreated].trim() + 'T00:00:00').toISOString();
      }
      return item;
    }).filter((it) => it.feature);

    if (!items.length) {
      toast('No valid rows found in CSV', 'err');
      return;
    }

    const ok = await confirmDialog({
      title: 'Import CSV',
      message: `Import ${items.length} item(s) from CSV? They will be added to existing items.`,
      confirmText: 'Import',
      danger: false,
    });
    if (!ok) return;
    const result = await api('/developments/import', { method: 'POST', body: JSON.stringify({ items }) });
    await loadAll();
    refreshNav();
    state.pagination.page = 1;
    render();
    let msg = `${result.imported} item(s) imported`;
    if (result.createdApplications && result.createdApplications.length) {
      msg += ` — ${result.createdApplications.length} new application(s) added to Master Data`;
    }
    toast(msg);
  } catch (err) {
    toast(err.message, 'err');
  }
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

// Feature / Note column tooltip (shows the full text on hover when clamped)
const featTip = document.createElement('div');
featTip.className = 'feat-tip';
featTip.setAttribute('hidden', '');
document.body.appendChild(featTip);

const isClamped = (t) => (t.classList.contains('cell-note')
  ? t.scrollWidth > t.clientWidth + 1   // single-line ellipsis
  : t.scrollHeight > t.clientHeight + 1 // multi-line clamp
);

main.addEventListener('mouseover', (e) => {
  const t = e.target.closest('.feat-text, .cell-note');
  if (!t || isClamped(t) === false) return;
  featTip.textContent = t.dataset.full || t.textContent;
  featTip.removeAttribute('hidden');
  const r = t.getBoundingClientRect();
  const width = Math.min(380, window.innerWidth - 24);
  featTip.style.maxWidth = `${width}px`;
  featTip.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - width - 8))}px`;
  featTip.style.top = `${Math.min(r.bottom + 6, window.innerHeight - 40)}px`;
  featTip.classList.add('show');
});
main.addEventListener('mouseout', (e) => {
  if (e.target.closest && e.target.closest('.feat-text, .cell-note')) featTip.classList.remove('show');
});
main.addEventListener('scroll', () => featTip.classList.remove('show'), true);

$('#btn-logout').addEventListener('click', async () => {
  try { await api('/logout', { method: 'POST' }); } catch { /* ignore */ }
  setToken(null);
  showLogin();
});

// ---------------------------------------------------------------------------
// Sign-in view (merged from the old login.html page)
// ---------------------------------------------------------------------------

function showLogin() {
  $('#app-root').style.display = 'none';
  $('#login-root').style.display = '';
  const u = $('#username');
  if (u) u.focus();
}

function showApp() {
  $('#login-root').style.display = 'none';
  $('#app-root').style.display = '';
}

function bindLogin() {
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';
  const pwEye = $('#pw-eye');
  pwEye.innerHTML = EYE;
  pwEye.addEventListener('click', () => {
    const input = $('#password');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    pwEye.innerHTML = show ? EYE_OFF : EYE;
    pwEye.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    input.focus();
  });

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#login-form .btn.primary');
    const err = $('#login-error');
    err.classList.remove('show');
    busyBtn(btn, true, 'Signing in…');
    try {
      const res = await api('/login', {
        method: 'POST',
        body: JSON.stringify({ username: $('#username').value.trim(), password: $('#password').value }),
      });
      setToken(res.token);
      await loadAll();
      refreshNav();
      showApp();
      render();
    } catch (err2) {
      err.textContent = err2.message || 'Login failed';
      err.classList.add('show');
    } finally {
      busyBtn(btn, false);
    }
  });
}

window.addEventListener('hashchange', render);

(async function init() {
  bindLogin();
  if (!getToken()) {
    showLogin();
    return;
  }
  showApp();
  try {
    await loadAll();
    refreshNav();
    render();
  } catch (err) {
    if (err.message === 'Unauthorized') return; // login view is already shown
    main.innerHTML = `
      <div class="error-card">
        <h3>Could not load data</h3>
        <p>${esc(err.message)}</p>
        <button class="btn primary" onclick="location.reload()" type="button">Retry</button>
      </div>`;
  }
})();
