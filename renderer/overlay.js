import { CatgirlPet } from './pet-engine/pet-controller.js';

const desktop = window.petDesktop || null;
const serverUrl = desktop?.serverUrl || '';

const stageEl = document.getElementById('pet-stage');
const quotaPillEl = document.getElementById('pet-quota-pill');
const qpDotEl = document.getElementById('qp-dot');
const qpTextEl = document.getElementById('qp-text');
const quotaCardEl = document.getElementById('pet-quota-card');
const qcHeadDotEl = document.getElementById('qc-head-dot');
const qcGroupsEl = document.getElementById('qc-groups');
const qcSessionEl = document.getElementById('qc-session');
const qcUpdatedEl = document.getElementById('qc-updated');
const qcRefreshBtn = document.getElementById('qc-refresh');
const qcCloseBtn = document.getElementById('qc-close');

let currentConfig = { quotaDisplay: 'pill', quotaFocus: 'auto' };
let currentQuota = null;
let cardOpen = false;
let autoCloseTimer = null;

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

function formatUpdatedAgo(ts) {
  if (!ts) return '同步中';
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 15) return '刚刚更新';
  if (sec < 60) return `${sec}s 前`;
  const min = Math.floor(sec / 60);
  return `${min}m 前`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function syncQuotaVisibility() {
  const mode = currentConfig.quotaDisplay || 'pill';
  const showPill = mode === 'pill';
  const showCard = mode === 'always' || (mode !== 'off' && cardOpen);

  quotaPillEl.classList.toggle('visible', showPill);
  quotaCardEl.classList.toggle('visible', showCard);
  stageEl.classList.toggle('quota-open', showCard);
  qcCloseBtn.style.display = mode === 'always' ? 'none' : 'inline-flex';
  pet?.setQuotaOpen?.(showCard);
}

function setCardOpen(next, autoCloseMs = 0) {
  if (autoCloseTimer) {
    clearTimeout(autoCloseTimer);
    autoCloseTimer = null;
  }
  cardOpen = !!next;
  syncQuotaVisibility();
  if (cardOpen && autoCloseMs > 0 && currentConfig.quotaDisplay !== 'always') {
    autoCloseTimer = setTimeout(() => {
      cardOpen = false;
      syncQuotaVisibility();
    }, autoCloseMs);
  }
}

function renderQuota(q) {
  if (!q) return;
  currentQuota = q;

  qcRefreshBtn.classList.toggle('spinning', !!q.loading);

  const tier = q.ok ? q.tier || 'normal' : 'muted';
  const dotCls = tier === 'normal' ? '' : tier;
  qpDotEl.className = `q-dot ${dotCls}`.trim();
  qcHeadDotEl.className = `q-dot ${dotCls}`.trim();

  if (q.ok && q.primary) {
    const g = q.primary;
    const h5 = g.h5?.pct;
    const wk = g.weekly?.pct;
    const shortTag = g.id === 'gemini' ? 'G' : g.id === 'claude' ? 'C' : (g.shortLabel || 'M').slice(0, 1).toUpperCase();
    const parts = [`<span class="q-label">${escapeHtml(shortTag)}</span>`];
    if (typeof h5 === 'number' && typeof wk === 'number') {
      parts.push(
        `<span class="q-val ${levelClass(h5)}">${h5}%</span><span class="q-slash">/</span><span class="q-val ${levelClass(wk)}">${wk}%</span>`,
      );
    } else if (typeof h5 === 'number') {
      parts.push(`<span class="q-val ${levelClass(h5)}">${h5}%</span>`);
    } else if (typeof wk === 'number') {
      parts.push(`<span class="q-val ${levelClass(wk)}">${wk}%</span>`);
    }
    qpTextEl.innerHTML = parts.join('');
    quotaPillEl.title = `${g.shortLabel}  5h ${h5 ?? '--'}% / 周 ${wk ?? '--'}%（点击展开详情）`;
  } else if (q.error) {
    qpTextEl.textContent = '额度异常';
    quotaPillEl.title = `额度读取失败: ${q.error}`;
  } else {
    qpTextEl.textContent = '同步中';
    quotaPillEl.title = '额度同步中';
  }

  if (q.ok && Array.isArray(q.groups) && q.groups.length > 0) {
    qcGroupsEl.innerHTML = q.groups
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
        return `<div class="qc-group"><div class="qc-group-name">${escapeHtml(g.shortLabel)}</div>${rows.join('')}</div>`;
      })
      .join('');
  } else if (q.error) {
    qcGroupsEl.innerHTML = `<div class="qc-empty">读取失败: ${escapeHtml(q.error)}</div>`;
  } else {
    qcGroupsEl.innerHTML = `<div class="qc-empty">正在读取 Antigravity 额度...</div>`;
  }

  const sess = q.session || { turns: 0, tools: 0, errors: 0 };
  const errNote = sess.errors > 0 ? `  报错 ${sess.errors}` : '';
  qcSessionEl.textContent = `对话 ${sess.turns}  工具 ${sess.tools}${errNote}`;
  qcUpdatedEl.textContent = q.loading ? '刷新中...' : formatUpdatedAgo(q.updatedAt);

  syncQuotaVisibility();
}

async function triggerQuotaRefresh() {
  qcRefreshBtn.classList.add('spinning');
  try {
    const res = await fetch(`${serverUrl}/api/quota/refresh`, { method: 'POST' });
    if (res.ok) renderQuota(await res.json());
  } catch {
    qcRefreshBtn.classList.remove('spinning');
  }
}

quotaPillEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setCardOpen(!cardOpen);
});

qcRefreshBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  void triggerQuotaRefresh();
});

qcCloseBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setCardOpen(false);
});

const pet = new CatgirlPet({
  root: stageEl,
  glCanvas: document.getElementById('pet-gl'),
  fxCanvas: document.getElementById('pet-fx'),
  bubbleEl: document.getElementById('pet-bubble'),
  bubbleTextEl: document.getElementById('pet-bubble-text'),
  statusBadgeEl: document.getElementById('pet-badge'),
  videoEl: document.getElementById('pet-video'),
  assetBase: `${serverUrl}/assets/pet-custom/`,
  skinBases: {
    custom: `${serverUrl}/assets/pet-custom/`,
    classic: `${serverUrl}/assets/pet/`,
  },
  skin: 'custom',
  webmBase: `${serverUrl}/assets/webm/`,
  mode: desktop ? 'overlay' : 'embedded',
  onHitChange: (hit) => desktop?.setIgnore(!hit),
  onDragWindowStart: () => desktop?.dragStart(),
  onDragWindow: (dx, dy) => desktop?.dragDelta(dx, dy),
  onDragWindowEnd: () => desktop?.dragEnd(),
  onRequestContextMenu: () => desktop?.openContextMenu(),
  onHeadClick: () => {
    if (currentConfig.quotaDisplay === 'click') {
      setCardOpen(!cardOpen);
      return true;
    }
    return false;
  },
});

function applyOverlayConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return;
  currentConfig = { ...currentConfig, ...cfg };
  pet.applyConfig(currentConfig);
  if (currentConfig.quotaDisplay === 'off') {
    cardOpen = false;
  }
  syncQuotaVisibility();
}

async function boot() {
  await pet.init();

  try {
    const [cfgRes, webmRes, quotaRes] = await Promise.all([
      fetch(`${serverUrl}/api/config`),
      fetch(`${serverUrl}/api/webm-list`),
      fetch(`${serverUrl}/api/quota`),
    ]);
    if (cfgRes.ok) applyOverlayConfig(await cfgRes.json());
    if (webmRes.ok) pet.setWebmCatalog(await webmRes.json());
    if (quotaRes.ok) renderQuota(await quotaRes.json());
  } catch {}

  // Greet smoothly on boot
  setTimeout(() => pet.handleAgyEvent({ type: 'greet' }), 450);

  // Keep relative updated time / reset countdown fresh
  setInterval(() => {
    if (currentQuota) renderQuota(currentQuota);
  }, 30000);

  // Connect live SSE event stream from local Pet Hub / AGY Sidecar
  function connectStream() {
    const es = new EventSource(`${serverUrl}/api/stream`);
    es.onmessage = (msg) => {
      try {
        const payload = JSON.parse(msg.data);
        if (payload.kind === 'config') {
          applyOverlayConfig(payload.data);
        } else if (payload.kind === 'quota') {
          renderQuota(payload.data);
        } else if (payload.kind === 'event') {
          pet.handleAgyEvent(payload.data);
        }
      } catch {}
    };
    es.onerror = () => {
      es.close();
      setTimeout(connectStream, 2000);
    };
  }
  connectStream();

  desktop?.onCursorPoint?.((pt) => {
    if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') return;
    pet.updateExternalCursor?.(pt.x, pt.y);
  });

  // Listen to Electron tray / context menu commands
  desktop?.onDesktopCommand((cmd) => {
    if (!cmd) return;
    if (cmd.type === 'poke') pet.handleAgyEvent({ type: 'say', face: 'smug', text: pet.speech.pick('poke'), duration: 4.5 });
    else if (cmd.type === 'toggle-sleep') {
      if (pet.st.asleep) pet.wakeUp(true);
      else pet.enterSleep(true);
    } else if (cmd.type === 'tuck') {
      pet.handleAgyEvent({ type: 'tuck', value: !!cmd.value });
    } else if (cmd.type === 'side-pose') {
      pet.handleAgyEvent({ type: 'side-pose', tuckEdge: cmd.tuckEdge, sidePose: cmd.sidePose });
    } else if (cmd.type === 'reset-hit') {
      pet.resetHitState?.();
    } else if (cmd.type === 'set-visible') {
      const vis = !!cmd.visible;
      stageEl.style.visibility = vis ? 'visible' : 'hidden';
      pet.setRenderPaused?.(!vis);
      pet.resetHitState?.();
    } else if (cmd.type === 'open-quota') {
      setCardOpen(true, 12000);
    }
  });
}

boot().catch((err) => console.error('[agy-catgirl-pet] overlay boot failed:', err));
