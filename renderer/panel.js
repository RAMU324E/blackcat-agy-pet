import { CatgirlPet } from './pet-engine/pet-controller.js';

const params = new URLSearchParams(location.search);
const sidecarToken = params.get('token') || window.__SIDECAR_TOKEN__ || '';

function apiHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (sidecarToken) h['x-sidecar-token'] = sidecarToken;
  return h;
}

async function postApi(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify(body || {}),
  });
  return res.json().catch(() => ({}));
}

const pet = new CatgirlPet({
  root: document.getElementById('pet-stage'),
  glCanvas: document.getElementById('pet-gl'),
  fxCanvas: document.getElementById('pet-fx'),
  bubbleEl: document.getElementById('pet-bubble'),
  bubbleTextEl: document.getElementById('pet-bubble-text'),
  statusBadgeEl: document.getElementById('pet-badge'),
  videoEl: document.getElementById('pet-video'),
  assetBase: '/assets/pet-custom/',
  skinBases: {
    custom: '/assets/pet-custom/',
    classic: '/assets/pet/',
  },
  skin: 'custom',
  webmBase: '/assets/webm/',
  mode: 'embedded',
});

const pill = document.getElementById('desktop-pill');
const errEl = document.getElementById('desktop-err');
const scaleRange = document.getElementById('scale-range');
const scaleVal = document.getElementById('scale-val');
const chkSpeech = document.getElementById('chk-speech');
const chkAmbient = document.getElementById('chk-ambient');
const chkMotion = document.getElementById('chk-motion');
const modeAttach = document.getElementById('mode-attach');
const modeDesktop = document.getElementById('mode-desktop');
const logBox = document.getElementById('event-log');
const sayInput = document.getElementById('say-input');
const quotaListEl = document.getElementById('panel-quota-list');
const quotaSessionEl = document.getElementById('panel-quota-session');
const quotaUpdatedEl = document.getElementById('panel-quota-updated');
const quotaRefreshBtn = document.getElementById('btn-quota-refresh');
const qModeBtns = Array.from(document.querySelectorAll('[data-qmode]'));
const qFocusBtns = Array.from(document.querySelectorAll('[data-qfocus]'));
const skinBtns = Array.from(document.querySelectorAll('[data-skin]'));
const poseBtns = Array.from(document.querySelectorAll('[data-pose]'));
const headerAvatar = document.getElementById('header-avatar');

let currentCfg = {};

function levelClass(pct) {
  if (pct <= 20) return 'low';
  if (pct <= 50) return 'warn';
  return '';
}

function formatResetCountdown(iso) {
  if (!iso) return '';
  const diffMs = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return '即将刷新';
  const totalMin = Math.round(diffMs / 60000);
  if (totalMin < 60) return `${totalMin}m`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours < 24) return mins > 0 ? `${hours}h${mins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}d${remH}h` : `${days}d`;
}

function renderQuotaPanel(q) {
  if (!q) return;
  if (q.ok && Array.isArray(q.groups) && q.groups.length > 0) {
    quotaListEl.innerHTML = q.groups
      .map((g) => {
        const rows = [];
        if (g.h5) {
          const cls = levelClass(g.h5.pct);
          rows.push(`
            <div class="qc-row">
              <span class="qc-win">5h</span>
              <div class="qc-bar"><div class="qc-bar-fill ${cls}" style="width:${g.h5.pct}%"></div></div>
              <span class="qc-pct ${cls}">${g.h5.pct}%</span>
              <span class="qc-reset">${escapeHtml(formatResetCountdown(g.h5.resetTime))}</span>
            </div>`);
        }
        if (g.weekly) {
          const cls = levelClass(g.weekly.pct);
          rows.push(`
            <div class="qc-row">
              <span class="qc-win">周</span>
              <div class="qc-bar"><div class="qc-bar-fill ${cls}" style="width:${g.weekly.pct}%"></div></div>
              <span class="qc-pct ${cls}">${g.weekly.pct}%</span>
              <span class="qc-reset">${escapeHtml(formatResetCountdown(g.weekly.resetTime))}</span>
            </div>`);
        }
        return `<div class="quota-panel-group"><div class="qc-group-name">${escapeHtml(g.shortLabel)}</div>${rows.join('')}</div>`;
      })
      .join('');
  } else if (q.error) {
    quotaListEl.innerHTML = `<div class="qc-empty">读取失败: ${escapeHtml(q.error)}</div>`;
  } else {
    quotaListEl.innerHTML = `<div class="qc-empty">正在读取额度数据...</div>`;
  }

  const sess = q.session || { turns: 0, tools: 0, errors: 0 };
  const errNote = sess.errors > 0 ? `  报错 ${sess.errors}` : '';
  quotaSessionEl.textContent = `对话 ${sess.turns}  工具 ${sess.tools}${errNote}`;
  if (q.loading) {
    quotaUpdatedEl.textContent = '刷新中...';
  } else if (q.updatedAt) {
    quotaUpdatedEl.textContent = `更新于 ${new Date(q.updatedAt).toTimeString().slice(0, 8)}`;
  } else {
    quotaUpdatedEl.textContent = '等待同步';
  }
}

function renderStatus(state) {
  if (!state) return;
  const st = state.desktopStatus || 'stopped';
  if (st === 'running') {
    pill.textContent = '悬浮窗运行中';
    pill.classList.remove('off');
  } else if (st === 'missing-electron') {
    pill.textContent = '缺少 Electron';
    pill.classList.add('off');
  } else {
    pill.textContent = '悬浮窗未启动';
    pill.classList.add('off');
  }

  if (state.desktopLastError) {
    errEl.textContent = state.desktopLastError;
    errEl.style.display = 'block';
  } else {
    errEl.style.display = 'none';
  }

  if (state.config) syncConfigUi(state.config);
  if (state.quota) renderQuotaPanel(state.quota);
  if (Array.isArray(state.events)) renderLog(state.events);
}

function syncConfigUi(cfg) {
  currentCfg = cfg;
  pet.applyConfig(cfg);
  const s = Number(cfg.scale) || 1.0;
  scaleRange.value = String(s);
  scaleVal.textContent = `${Math.round(s * 100)}%`;
  chkSpeech.checked = cfg.speechEnabled !== false;
  chkAmbient.checked = cfg.ambientEnabled !== false;
  chkMotion.checked = cfg.motionEnabled !== false;
  modeAttach.classList.toggle('active', cfg.anchorMode !== 'desktop');
  modeDesktop.classList.toggle('active', cfg.anchorMode === 'desktop');
  const qMode = cfg.quotaDisplay || 'pill';
  const qFocus = cfg.quotaFocus || 'auto';
  const skin = cfg.skin === 'classic' ? 'classic' : 'custom';
  const activePose = !cfg.tuckEdge ? 'stand' : cfg.sidePose || 'auto';
  for (const btn of qModeBtns) btn.classList.toggle('active', btn.dataset.qmode === qMode);
  for (const btn of qFocusBtns) btn.classList.toggle('active', btn.dataset.qfocus === qFocus);
  for (const btn of skinBtns) btn.classList.toggle('active', btn.dataset.skin === skin);
  for (const btn of poseBtns) btn.classList.toggle('active', btn.dataset.pose === activePose);
  if (headerAvatar) {
    headerAvatar.src = skin === 'classic' ? '/assets/pet/cat_avatar.png' : '/assets/pet-custom/cat_avatar.png';
  }
}

function renderLog(events) {
  if (!events.length) return;
  logBox.innerHTML = events
    .slice(0, 15)
    .map((ev) => {
      const d = new Date(ev.ts || Date.now());
      const t = d.toTimeString().slice(0, 8);
      const label = [ev.type, ev.toolName, ev.error ? `ERR:${ev.error}` : '', ev.text].filter(Boolean).join(' | ');
      return `<div class="log-item"><span>${escapeHtml(label)}</span><span class="t">${t}</span></div>`;
    })
    .join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function refreshState() {
  try {
    const res = await fetch('/api/state');
    if (res.ok) renderStatus(await res.json());
  } catch {}
}

quotaRefreshBtn.onclick = async () => {
  quotaRefreshBtn.textContent = '刷新中...';
  try {
    const data = await postApi('/api/quota/refresh', {});
    renderQuotaPanel(data);
  } finally {
    quotaRefreshBtn.textContent = '刷新额度';
  }
};
for (const btn of qModeBtns) {
  btn.onclick = () => postApi('/api/config', { quotaDisplay: btn.dataset.qmode });
}
for (const btn of qFocusBtns) {
  btn.onclick = () => postApi('/api/config', { quotaFocus: btn.dataset.qfocus });
}
for (const btn of skinBtns) {
  btn.onclick = () => postApi('/api/config', { skin: btn.dataset.skin });
}

// Bind UI actions
document.getElementById('btn-start').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'start' });
  await refreshState();
};
document.getElementById('btn-restart').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'restart' });
  await refreshState();
};
document.getElementById('btn-stop').onclick = async () => {
  await postApi('/api/desktop/toggle', { action: 'stop' });
  await refreshState();
};
modeAttach.onclick = () => postApi('/api/config', { anchorMode: 'attach-agy', offsetX: 0, offsetY: 0 });
modeDesktop.onclick = () => postApi('/api/config', { anchorMode: 'desktop' });
document.getElementById('btn-reset-pos').onclick = () =>
  postApi('/api/config', { offsetX: 0, offsetY: 0, desktopX: null, desktopY: null, tuckEdge: false });
for (const btn of poseBtns) {
  btn.onclick = () => {
    const p = btn.dataset.pose;
    if (p === 'stand') {
      void postApi('/api/config', { tuckEdge: false, offsetX: 0 });
      void postApi('/api/event', { type: 'side-pose', tuckEdge: false, sidePose: currentCfg.sidePose || 'auto' });
    } else {
      void postApi('/api/config', { tuckEdge: true, sidePose: p, offsetX: 0 });
      void postApi('/api/event', { type: 'side-pose', tuckEdge: true, sidePose: p });
    }
  };
}

scaleRange.oninput = () => {
  const val = Number(scaleRange.value);
  scaleVal.textContent = `${Math.round(val * 100)}%`;
  pet.applyConfig({ scale: val });
};
scaleRange.onchange = () => postApi('/api/config', { scale: Number(scaleRange.value) });
chkSpeech.onchange = () => postApi('/api/config', { speechEnabled: chkSpeech.checked });
chkAmbient.onchange = () => postApi('/api/config', { ambientEnabled: chkAmbient.checked });
chkMotion.onchange = () => postApi('/api/config', { motionEnabled: chkMotion.checked });

for (const btn of document.querySelectorAll('[data-ev]')) {
  btn.onclick = () => {
    const kind = btn.dataset.ev;
    const map = {
      greet: { type: 'SessionStart' },
      thinking: { type: 'PreInvocation' },
      tool_cmd: { type: 'PostToolUse', toolName: 'run_command', forceSay: true },
      tool_edit: { type: 'PostToolUse', toolName: 'edit_file', forceSay: true },
      error: { type: 'PostToolUse', toolName: 'run_command', error: 'exit status 1' },
      done: { type: 'Stop', terminationReason: 'NO_TOOL_CALL' },
      sleep: { type: 'sleep' },
      wake: { type: 'wake' },
      idle: { type: 'idle' },
    };
    void postApi('/api/event', map[kind] || { type: kind });
  };
}

async function sendSay() {
  const text = sayInput.value.trim();
  if (!text) return;
  sayInput.value = '';
  await postApi('/api/say', { text, face: 'smug', duration: 5.5 });
}
document.getElementById('btn-say').onclick = sendSay;
sayInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') void sendSay();
});

async function boot() {
  await pet.init();
  await refreshState();
  setTimeout(() => pet.handleAgyEvent({ type: 'greet' }), 350);

  const es = new EventSource('/api/stream');
  es.onmessage = (msg) => {
    try {
      const payload = JSON.parse(msg.data);
      if (payload.kind === 'config') syncConfigUi(payload.data);
      else if (payload.kind === 'quota') renderQuotaPanel(payload.data);
      else if (payload.kind === 'event') {
        pet.handleAgyEvent(payload.data);
        void refreshState();
      }
    } catch {}
  };
  setInterval(refreshState, 4000);
}

boot().catch((err) => console.error('[agy-catgirl-pet] panel boot failed:', err));
