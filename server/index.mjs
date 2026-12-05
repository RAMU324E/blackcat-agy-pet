import { createServer } from 'node:http';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { homedir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const ASSETS_DIR = join(ROOT_DIR, 'assets');
const RENDERER_DIR = join(ROOT_DIR, 'renderer');
const DESKTOP_MAIN = join(ROOT_DIR, 'desktop', 'main.cjs');

const HUB_PORT = Number(process.env.PET_PORT || 17342);
const SIDECAR_PORT = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT
  ? Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT)
  : null;
const SIDECAR_TOKEN = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '';

const DATA_DIR = process.env.PLUGIN_DATA || join(homedir(), '.blackcat-agy-pet');
const CONFIG_PATH = join(DATA_DIR, 'config.json');

const DEFAULT_CONFIG = {
  scale: 1.0,
  anchorMode: 'attach-agy', // 'attach-agy' | 'desktop'
  offsetX: 0,
  offsetY: 0,
  desktopX: null,
  desktopY: null,
  tuckEdge: false,
  sidePose: 'auto', // 'auto' | 'ears' | 'head'
  speechEnabled: true,
  ambientEnabled: true,
  motionEnabled: true,
  idleSleepSec: 90,
  autoLaunchDesktop: true,
  quotaDisplay: 'pill', // 'pill' | 'click' | 'always' | 'off'
  quotaFocus: 'auto', // 'auto' | 'gemini' | 'claude'
  skin: 'custom', // 'custom' | 'classic'
};

function loadConfig() {
  try {
    if (existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));
      return { ...DEFAULT_CONFIG, ...parsed };
    }
  } catch {}
  return { ...DEFAULT_CONFIG };
}

function saveConfig(next) {
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  } catch (err) {
    console.error('[agy-catgirl-pet] Failed to save config:', err.message);
  }
}

let config = loadConfig();
const sseClients = new Set();
const eventLog = [];
let desktopProc = null;
let desktopStatus = 'stopped'; // 'stopped' | 'running' | 'missing-electron' | 'error'
let desktopLastError = '';

const sessionStats = {
  turns: 0,
  tools: 0,
  errors: 0,
  lastEventAt: null,
};

const quotaState = {
  ok: false,
  loading: false,
  error: '',
  updatedAt: null,
  groups: [],
};

let quotaInFlight = null;
let quotaPollTimer = null;
let quotaDebounceTimer = null;

const POWERTOOLS_DATA_DIR = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools');
const QUOTA_SAMPLES_PATH = join(POWERTOOLS_DATA_DIR, 'quota-samples.json');
const ACCOUNT_TIMELINE_PATH = join(POWERTOOLS_DATA_DIR, 'account-timeline.json');

function readActiveAccountEmail() {
  try {
    if (existsSync(ACCOUNT_TIMELINE_PATH)) {
      const tl = JSON.parse(readFileSync(ACCOUNT_TIMELINE_PATH, 'utf8'));
      if (Array.isArray(tl) && tl.length > 0) {
        const last = tl[tl.length - 1];
        if (last?.email) return String(last.email).trim().toLowerCase();
      }
    }
  } catch {}
  return '';
}

function readQuotaFromPowertoolsCache() {
  if (!existsSync(QUOTA_SAMPLES_PATH)) {
    throw new Error('Quota cache not found');
  }
  const raw = JSON.parse(readFileSync(QUOTA_SAMPLES_PATH, 'utf8'));
  if (!Array.isArray(raw)) {
    throw new Error('Invalid quota cache format');
  }

  let activeEmail = readActiveAccountEmail();
  if (!activeEmail) {
    // Fallback: pick email of the most recently updated sample
    let latestTs = -1;
    for (const entry of raw) {
      const ts = Number(entry?.lastAt) || 0;
      if (ts > latestTs && typeof entry?.id === 'string' && entry.id.includes('::')) {
        latestTs = ts;
        activeEmail = entry.id.slice(0, entry.id.indexOf('::')).toLowerCase();
      }
    }
  }

  const now = Date.now();
  const latestByBucket = new Map();
  let newestSampleTs = 0;

  for (const entry of raw) {
    if (!entry || typeof entry.id !== 'string') continue;
    const sep = entry.id.indexOf('::');
    const email = sep >= 0 ? entry.id.slice(0, sep).toLowerCase() : '';
    const bucketId = sep >= 0 ? entry.id.slice(sep + 2) : entry.id;
    if (activeEmail && email && email !== activeEmail) continue;

    const lastAt = Number(entry.lastAt) || 0;
    const prev = latestByBucket.get(bucketId);
    if (!prev || lastAt > prev.lastAt) {
      latestByBucket.set(bucketId, { entry, lastAt });
    }
    if (lastAt > newestSampleTs) newestSampleTs = lastAt;
  }

  function makeBucket(bucketId, winKey) {
    const rec = latestByBucket.get(bucketId);
    if (!rec) {
      return { id: bucketId, window: winKey, pct: 100, fraction: 1, resetTime: null };
    }
    const { entry } = rec;
    const resetMs = Number(entry.resetTimeMs) || 0;
    // If the recorded reset window has already elapsed, quota has refreshed back to 100%
    if (resetMs > 86400000 && resetMs <= now) {
      return { id: bucketId, window: winKey, pct: 100, fraction: 1, resetTime: null };
    }
    const cps = Array.isArray(entry.checkpoints) ? entry.checkpoints : [];
    const lastCp = cps.length > 0 ? cps[cps.length - 1] : null;
    const frac = Number(lastCp?.fraction);
    const safeFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 1;
    return {
      id: bucketId,
      window: winKey,
      pct: Math.round(safeFrac * 100),
      fraction: safeFrac,
      resetTime: resetMs > 86400000 ? new Date(resetMs).toISOString() : null,
    };
  }

  const groups = [
    {
      id: 'gemini',
      name: 'Gemini Models',
      shortLabel: 'Gemini',
      h5: makeBucket('gemini-5h', '5h'),
      weekly: makeBucket('gemini-weekly', 'weekly'),
    },
    {
      id: 'claude',
      name: 'Claude and GPT models',
      shortLabel: 'Claude/GPT',
      h5: makeBucket('3p-5h', '5h'),
      weekly: makeBucket('3p-weekly', 'weekly'),
    },
  ];
  return { groups, updatedAt: newestSampleTs || now };
}

function getQuotaPayload() {
  const focus = config.quotaFocus || 'auto';
  let primary = null;
  if (quotaState.groups.length > 0) {
    if (focus === 'gemini' || focus === 'claude') {
      primary = quotaState.groups.find((g) => g.id === focus) || quotaState.groups[0];
    } else {
      // Auto mode prefers whichever group has active consumption (lowest min remaining), defaulting to Gemini
      primary = [...quotaState.groups].sort((a, b) => {
        const aMin = Math.min(a.h5?.pct ?? 100, a.weekly?.pct ?? 100);
        const bMin = Math.min(b.h5?.pct ?? 100, b.weekly?.pct ?? 100);
        if (aMin !== bMin) return aMin - bMin;
        return a.id === 'gemini' ? -1 : 1;
      })[0];
    }
  }

  const minPct = primary
    ? Math.min(primary.h5?.pct ?? 100, primary.weekly?.pct ?? 100)
    : 100;
  const tier = minPct <= 20 ? 'low' : minPct <= 50 ? 'warn' : 'normal';

  return {
    ok: quotaState.ok,
    loading: quotaState.loading,
    error: quotaState.error,
    updatedAt: quotaState.updatedAt,
    groups: quotaState.groups,
    primary,
    minPct,
    tier,
    session: { ...sessionStats },
  };
}

function broadcastQuota() {
  broadcast({ kind: 'quota', data: getQuotaPayload() });
}

function resolveAgyCliCandidates() {
  const candidates = [];
  if (process.env.AGY_BIN) candidates.push(process.env.AGY_BIN);
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
    candidates.push(join(localAppData, 'agy', 'bin', 'agy.exe'));
    candidates.push('agy.exe');
  }
  candidates.push('agy');
  return candidates;
}

function parseAgyUsageJson(raw) {
  const groups = [];
  const list = Array.isArray(raw?.groups) ? raw.groups : [];
  for (const g of list) {
    const name = String(g?.name || '');
    const lower = name.toLowerCase();
    const id = lower.includes('gemini') ? 'gemini' : lower.includes('claude') || lower.includes('gpt') ? 'claude' : lower || 'other';
    const shortLabel = id === 'gemini' ? 'Gemini' : id === 'claude' ? 'Claude/GPT' : name || 'Model';
    const buckets = Array.isArray(g?.buckets) ? g.buckets : [];
    const pickBucket = (winKey) => {
      const b = buckets.find((x) => String(x?.window || '').toLowerCase() === winKey);
      const frac = Number(b?.remainingFraction);
      const safeFrac = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 1;
      return {
        id: `${id}-${winKey}`,
        window: winKey,
        pct: Math.round(safeFrac * 100),
        fraction: safeFrac,
        resetTime: b?.resetTime || null,
      };
    };
    groups.push({
      id,
      name: name || shortLabel,
      shortLabel,
      h5: pickBucket('5h'),
      weekly: pickBucket('weekly'),
    });
  }
  return groups;
}

function fetchQuotaViaAgyCliOnce() {
  return new Promise((resolveFn, rejectFn) => {
    const candidates = resolveAgyCliCandidates();
    let idx = 0;
    const tryNext = () => {
      if (idx >= candidates.length) {
        rejectFn(new Error('agy CLI not found (install agy-powertools for silent quota sync)'));
        return;
      }
      const bin = candidates[idx++];
      if (bin.includes('\\') || bin.includes('/')) {
        if (!existsSync(bin)) {
          tryNext();
          return;
        }
      }
      execFile(
        bin,
        ['usage', '--json'],
        { timeout: 12000, windowsHide: true, maxBuffer: 1024 * 1024 },
        (err, stdout) => {
          if (err) {
            if (err.code === 'ENOENT') {
              tryNext();
              return;
            }
            rejectFn(new Error(err.message || 'agy usage failed'));
            return;
          }
          try {
            const parsed = JSON.parse(String(stdout || '{}'));
            const groups = parseAgyUsageJson(parsed);
            if (!groups.length) throw new Error('Empty quota payload from agy usage');
            resolveFn({ groups, updatedAt: Date.now() });
          } catch (parseErr) {
            rejectFn(parseErr);
          }
        },
      );
    };
    tryNext();
  });
}

async function refreshQuotaUsage({ force = false } = {}) {
  try {
    const { groups, updatedAt } = readQuotaFromPowertoolsCache();
    const prevKey = JSON.stringify(quotaState.groups);
    const nextKey = JSON.stringify(groups);
    quotaState.groups = groups;
    quotaState.ok = true;
    quotaState.loading = false;
    quotaState.error = '';
    quotaState.updatedAt = updatedAt;
    if (force || prevKey !== nextKey) {
      broadcastQuota();
    }
    return getQuotaPayload();
  } catch (err) {
    // Only fall back to a one-shot `agy usage --json` on explicit manual refresh when powertools cache is absent.
    // Background polling never spawns a subprocess so Windows never flashes a console window.
    if (force && !existsSync(QUOTA_SAMPLES_PATH)) {
      if (quotaInFlight) return quotaInFlight;
      quotaState.loading = true;
      broadcastQuota();
      quotaInFlight = fetchQuotaViaAgyCliOnce()
        .then(({ groups, updatedAt }) => {
          quotaState.groups = groups;
          quotaState.ok = true;
          quotaState.loading = false;
          quotaState.error = '';
          quotaState.updatedAt = updatedAt;
          broadcastQuota();
          return getQuotaPayload();
        })
        .catch((cliErr) => {
          quotaState.loading = false;
          quotaState.error = cliErr.message;
          broadcastQuota();
          return getQuotaPayload();
        })
        .finally(() => {
          quotaInFlight = null;
        });
      return quotaInFlight;
    }
    quotaState.loading = false;
    quotaState.error = err.message;
    if (force) broadcastQuota();
    return getQuotaPayload();
  }
}

function scheduleQuotaRefresh(delayMs = 3500) {
  if (quotaDebounceTimer) clearTimeout(quotaDebounceTimer);
  quotaDebounceTimer = setTimeout(() => {
    quotaDebounceTimer = null;
    void refreshQuotaUsage({ force: false });
  }, delayMs);
}

function pushEventLog(entry) {
  eventLog.unshift({ ts: Date.now(), ...entry });
  if (eventLog.length > 30) eventLog.length = 30;
}

function broadcast(payload) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(line);
    } catch {
      sseClients.delete(res);
    }
  }
}

function findElectronBinary() {
  const candidates = [
    join(ROOT_DIR, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron'),
    join(ROOT_DIR, 'node_modules', '.bin', process.platform === 'win32' ? 'electron.cmd' : 'electron'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function startDesktopOverlay() {
  if (desktopProc && !desktopProc.killed) return { ok: true, status: 'running' };
  const bin = findElectronBinary();
  if (!bin) {
    desktopStatus = 'missing-electron';
    desktopLastError = '未找到 Electron 依赖，请在项目目录执行 npm install';
    return { ok: false, status: desktopStatus, error: desktopLastError };
  }

  // Critical: strip ELECTRON_RUN_AS_NODE inherited from Antigravity host processes!
  const env = { ...process.env, PET_SERVER_URL: `http://127.0.0.1:${HUB_PORT}` };
  delete env.ELECTRON_RUN_AS_NODE;

  try {
    const useShell = bin.endsWith('.cmd');
    desktopProc = spawn(bin, [DESKTOP_MAIN], {
      cwd: ROOT_DIR,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: false,
      shell: useShell,
    });
    desktopStatus = 'running';
    desktopLastError = '';

    desktopProc.stderr?.on('data', (chunk) => {
      const msg = String(chunk).trim();
      if (msg) desktopLastError = msg.slice(0, 300);
    });
    desktopProc.on('exit', (code) => {
      desktopProc = null;
      desktopStatus = code && code !== 0 ? 'error' : 'stopped';
    });
    return { ok: true, status: 'running' };
  } catch (err) {
    desktopStatus = 'error';
    desktopLastError = err.message;
    return { ok: false, status: 'error', error: err.message };
  }
}

function stopDesktopOverlay() {
  const proc = desktopProc;
  desktopProc = null;
  desktopStatus = 'stopped';
  if (!proc || proc.killed) return Promise.resolve({ ok: true, status: 'stopped' });
  return new Promise((resolveStop) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setTimeout(() => resolveStop({ ok: true, status: 'stopped' }), 250);
    };
    proc.once('exit', finish);
    try {
      proc.kill();
    } catch {
      finish();
    }
    setTimeout(finish, 1200);
  });
}

function scanWebmCatalog() {
  const dir = join(ASSETS_DIR, 'webm');
  const map = {};
  if (!existsSync(dir)) return map;
  for (const f of readdirSync(dir)) {
    if (!f.toLowerCase().endsWith('.webm')) continue;
    const key = f.slice(0, -5).toLowerCase();
    map[key] = f;
  }
  return map;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webm': 'video/webm',
};

function sendFile(res, absPath) {
  if (!existsSync(absPath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = extname(absPath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(readFileSync(absPath));
}

function safeJoin(baseDir, relPath) {
  const clean = normalize(decodeURIComponent(relPath)).replace(/^(\.\.(\/|\\|$))+/, '');
  const full = resolve(baseDir, clean);
  if (!full.startsWith(resolve(baseDir))) return null;
  return full;
}

function readJsonBody(req) {
  return new Promise((resolveBody) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      if (raw.length < 256 * 1024) raw += c;
    });
    req.on('end', () => {
      try {
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch {
        resolveBody({});
      }
    });
  });
}

function sendJson(res, obj, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(JSON.stringify(obj));
}

function loadSidecarPreload() {
  const candidates = [
    join(homedir(), '.gemini', 'config', 'node_modules', 'sidecar_sdk', 'preload.js'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  return '// sidecar preload stub\n';
}

function createRequestHandler({ requireSidecarToken = false } = {}) {
  return async (req, res) => {
    const url = new URL(req.url || '/', `http://127.0.0.1:${HUB_PORT}`);
    const pathname = url.pathname;

    // CORS preflight for local tools
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, x-sidecar-token',
      });
      res.end();
      return;
    }

    // Optional Sidecar UI token check on write endpoints when served on ANTIGRAVITY_SIDECAR_WEB_PORT
    if (requireSidecarToken && SIDECAR_TOKEN && req.method !== 'GET' && pathname !== '/preload.js') {
      const provided = req.headers['x-sidecar-token'] || url.searchParams.get('token');
      if (provided !== SIDECAR_TOKEN) {
        sendJson(res, { error: 'unauthorized' }, 401);
        return;
      }
    }

    if (req.method === 'GET') {
      if (pathname === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(loadSidecarPreload());
        return;
      }
      if (pathname === '/health') {
        sendJson(res, { ok: true, desktopStatus, hubPort: HUB_PORT, sidecarPort: SIDECAR_PORT });
        return;
      }
      if (pathname === '/overlay') {
        sendFile(res, join(RENDERER_DIR, 'overlay.html'));
        return;
      }
      if (pathname === '/' || pathname === '/panel') {
        sendFile(res, join(RENDERER_DIR, 'panel.html'));
        return;
      }
      if (pathname === '/api/config') {
        sendJson(res, config);
        return;
      }
      if (pathname === '/api/state') {
        sendJson(res, {
          ok: true,
          config,
          desktopStatus,
          desktopLastError,
          webmCatalog: scanWebmCatalog(),
          events: eventLog,
          quota: getQuotaPayload(),
        });
        return;
      }
      if (pathname === '/api/quota') {
        sendJson(res, getQuotaPayload());
        return;
      }
      if (pathname === '/api/webm-list') {
        sendJson(res, scanWebmCatalog());
        return;
      }
      if (pathname === '/api/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'Access-Control-Allow-Origin': '*',
        });
        res.write(`data: ${JSON.stringify({ kind: 'config', data: config })}\n\n`);
        res.write(`data: ${JSON.stringify({ kind: 'quota', data: getQuotaPayload() })}\n\n`);
        sseClients.add(res);
        const keepAlive = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            clearInterval(keepAlive);
            sseClients.delete(res);
          }
        }, 20000);
        req.on('close', () => {
          clearInterval(keepAlive);
          sseClients.delete(res);
        });
        return;
      }
      if (pathname.startsWith('/assets/')) {
        const target = safeJoin(ASSETS_DIR, pathname.slice('/assets/'.length));
        if (target) sendFile(res, target);
        else {
          res.writeHead(403);
          res.end('Forbidden');
        }
        return;
      }
      if (pathname.startsWith('/renderer/')) {
        const target = safeJoin(RENDERER_DIR, pathname.slice('/renderer/'.length));
        if (target) sendFile(res, target);
        else {
          res.writeHead(403);
          res.end('Forbidden');
        }
        return;
      }
    }

    if (req.method === 'POST') {
      if (pathname === '/api/config') {
        const patch = await readJsonBody(req);
        config = { ...config, ...patch };
        saveConfig(config);
        broadcast({ kind: 'config', data: config });
        if ('quotaFocus' in patch) {
          broadcastQuota();
        }
        sendJson(res, { ok: true, config });
        return;
      }

      if (pathname === '/api/quota/refresh') {
        const data = await refreshQuotaUsage({ force: true });
        sendJson(res, data);
        return;
      }

      if (pathname === '/api/event') {
        const ev = await readJsonBody(req);
        const normalized = {
          type: ev.type || ev.hookEventName || 'say',
          toolName: ev.toolName || ev.toolCall?.name || '',
          error: ev.error || '',
          terminationReason: ev.terminationReason || '',
          text: ev.text || '',
          face: ev.face || '',
          duration: ev.duration || 0,
          value: ev.value,
          forceSay: !!ev.forceSay,
          silent: !!ev.silent,
        };
        pushEventLog({
          type: normalized.type,
          toolName: normalized.toolName,
          error: normalized.error ? String(normalized.error).slice(0, 120) : '',
          terminationReason: normalized.terminationReason,
          text: normalized.text,
        });
        sessionStats.lastEventAt = Date.now();
        if (normalized.type === 'PreInvocation') {
          sessionStats.turns += 1;
          broadcastQuota();
        } else if (normalized.type === 'PostToolUse') {
          sessionStats.tools += 1;
          if (normalized.error) sessionStats.errors += 1;
          broadcastQuota();
        } else if (normalized.type === 'Stop') {
          scheduleQuotaRefresh(3500);
        }
        broadcast({ kind: 'event', data: normalized });
        sendJson(res, { ok: true });
        return;
      }

      if (pathname === '/api/say') {
        const body = await readJsonBody(req);
        const ev = {
          type: 'say',
          text: String(body.text || '').trim(),
          face: body.face || 'smug',
          duration: Number(body.duration) || 5.5,
        };
        if (ev.text) {
          pushEventLog({ type: 'say', text: ev.text });
          broadcast({ kind: 'event', data: ev });
        }
        sendJson(res, { ok: true });
        return;
      }

      if (pathname === '/api/desktop/toggle') {
        const body = await readJsonBody(req);
        const action = body.action || 'toggle';
        let result;
        if (action === 'start') result = startDesktopOverlay();
        else if (action === 'stop') result = await stopDesktopOverlay();
        else if (action === 'restart') {
          await stopDesktopOverlay();
          result = startDesktopOverlay();
        } else {
          result = desktopStatus === 'running' ? await stopDesktopOverlay() : startDesktopOverlay();
        }
        sendJson(res, { ...result, desktopStatus, desktopLastError });
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  };
}

const servers = [];

function startListen(port, opts) {
  return new Promise((resolveSrv) => {
    const srv = createServer(createRequestHandler(opts));
    srv.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`[agy-catgirl-pet] port ${port} already in use; assuming hub is running.`);
        resolveSrv(null);
      } else {
        console.error(`[agy-catgirl-pet] server error on ${port}:`, err.message);
        resolveSrv(null);
      }
    });
    srv.listen(port, '127.0.0.1', () => {
      console.log(`[agy-catgirl-pet] listening on http://127.0.0.1:${port}`);
      servers.push(srv);
      resolveSrv(srv);
    });
  });
}

async function main() {
  await startListen(HUB_PORT, { requireSidecarToken: false });

  // When launched as an AGY Sidecar, also serve the Aux Pane Web UI on ANTIGRAVITY_SIDECAR_WEB_PORT
  if (SIDECAR_PORT && SIDECAR_PORT !== HUB_PORT) {
    await startListen(SIDECAR_PORT, { requireSidecarToken: true });
  }

  const noDesktop = process.env.PET_NO_DESKTOP === '1' || process.argv.includes('--no-desktop');
  if (!noDesktop && config.autoLaunchDesktop !== false) {
    const res = startDesktopOverlay();
    console.log(`[agy-catgirl-pet] desktop overlay launch:`, res.status, res.error || '');
  }

  // Silent file-based quota sync (zero subprocesses, zero console flashes)
  setTimeout(() => void refreshQuotaUsage({ force: true }), 400);
  quotaPollTimer = setInterval(() => void refreshQuotaUsage({ force: false }), 15 * 1000);
}

function shutdown() {
  if (quotaPollTimer) clearInterval(quotaPollTimer);
  if (quotaDebounceTimer) clearTimeout(quotaDebounceTimer);
  stopDesktopOverlay();
  for (const s of servers) {
    try {
      s.close();
    } catch {}
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => stopDesktopOverlay());

void main();
